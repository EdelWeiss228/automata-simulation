//! Exact per-day history for completed university runs.
//!
//! The frozen run directories only keep the final snapshot, so the calendar
//! cannot reconstruct an arbitrary day from them.  A history file replays the
//! deterministic run once, stores a university snapshot every N days and
//! records the final state hash.  Reading a day restores the nearest earlier
//! checkpoint and steps forward, which is exact and needs no ClickHouse.
//!
//! Format (`history.bin`, little-endian):
//!
//! ```text
//! magic            8 bytes  "AUTOV3H1"
//! version          u32
//! checkpoint_every u32
//! days_total       u32
//! final_hash       u64
//! checkpoint_count u32
//! reserved         u32
//! entries          [day u32, snapshot_len u32, snapshot bytes]...
//! ```

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

use automata_university::{University, UniversityConfig};

use crate::manifest::Manifest;
use crate::run_id::Scenario;

pub const HISTORY_MAGIC: [u8; 8] = *b"AUTOV3H1";
pub const HISTORY_VERSION: u32 = 1;
pub const HISTORY_FILE: &str = "history.bin";
pub const HISTORY_META_FILE: &str = "history.json";
const HEADER_BYTES: u64 = 8 + 4 + 4 + 4 + 8 + 4 + 4;

#[derive(Debug)]
pub enum HistoryError {
    Io(io::Error),
    InvalidFormat(String),
    MissingRun(String),
    Manifest(String),
    Snapshot(String),
    HashMismatch { expected: u64, actual: u64 },
    AlreadyExists(PathBuf),
}

impl std::fmt::Display for HistoryError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(error) => write!(formatter, "history I/O error: {error}"),
            Self::InvalidFormat(message) => write!(formatter, "invalid history file: {message}"),
            Self::MissingRun(message) => write!(formatter, "{message}"),
            Self::Manifest(message) => write!(formatter, "manifest: {message}"),
            Self::Snapshot(message) => write!(formatter, "snapshot: {message}"),
            Self::HashMismatch { expected, actual } => write!(
                formatter,
                "history replay ended with 0x{actual:016x}, manifest has 0x{expected:016x}"
            ),
            Self::AlreadyExists(path) => {
                write!(formatter, "history already exists: {}", path.display())
            }
        }
    }
}

impl std::error::Error for HistoryError {}

impl From<io::Error> for HistoryError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HistoryEntry {
    pub day: u32,
    pub offset: u64,
    pub length: u32,
}

#[derive(Clone, Debug)]
pub struct HistoryMeta {
    pub run_name: String,
    pub scenario_name: String,
    pub run_number: u16,
    pub days_total: u32,
    pub checkpoint_every: u32,
    pub final_hash: u64,
    pub bytes: u64,
    pub entries: Vec<HistoryEntry>,
}

impl HistoryMeta {
    pub fn checkpoint_days(&self) -> Vec<u32> {
        self.entries.iter().map(|entry| entry.day).collect()
    }

    pub fn to_json(&self) -> String {
        let days: Vec<String> = self
            .entries
            .iter()
            .map(|entry| entry.day.to_string())
            .collect();
        format!(
            "{{{},{},{},{},{},{},{},{},{},{},{}}}",
            json_string("format", "automata-history/1"),
            json_string("run_name", &self.run_name),
            json_string("scenario_name", &self.scenario_name),
            json_number("run_number", u64::from(self.run_number)),
            json_number("days_total", u64::from(self.days_total)),
            json_number("checkpoint_every", u64::from(self.checkpoint_every)),
            json_string("final_hash", &format!("0x{:016x}", self.final_hash)),
            json_number("snapshot_bytes", self.bytes),
            json_number("checkpoints", self.entries.len() as u64),
            json_field("checkpoint_days", &format!("[{}]", days.join(","))),
            json_bool("available", true)
        )
    }
}

/// Builds `history.bin` and `history.json` for one completed run directory.
pub fn build_history(
    run_directory: &Path,
    history_directory: &Path,
    checkpoint_every: u32,
) -> Result<HistoryMeta, HistoryError> {
    if checkpoint_every == 0 {
        return Err(HistoryError::InvalidFormat(
            "checkpoint_every must be positive".to_string(),
        ));
    }
    let manifest_path = run_directory.join("manifest.txt");
    let manifest = Manifest::load(&manifest_path)
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let run_number = manifest
        .run_number()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let seed = manifest
        .seed()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let scenario = Scenario::from_number(run_number, seed)
        .ok_or_else(|| HistoryError::MissingRun(format!("run {run_number} is outside 55..108")))?;
    let days_total = manifest
        .days_total()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let start_year = manifest
        .i32_field("start_year")
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let master_chance = manifest
        .f32_field("master_chance")
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let parallelism = manifest
        .u64_field("parallelism")
        .map_err(|error| HistoryError::Manifest(error.to_string()))?
        .max(1) as usize;
    let relation_mode = manifest
        .relation_mode()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;
    let expected_hash = manifest
        .state_hash()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?;

    let run_name = manifest
        .run_name()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?
        .to_string();
    let scenario_name = manifest
        .scenario_name()
        .map_err(|error| HistoryError::Manifest(error.to_string()))?
        .to_string();

    fs::create_dir_all(history_directory)?;
    let output = history_directory.join(HISTORY_FILE);
    if output.exists() {
        return Err(HistoryError::AlreadyExists(output));
    }
    let temporary = history_directory.join(format!("{HISTORY_FILE}.tmp-{}", std::process::id()));
    let meta_path = history_directory.join(HISTORY_META_FILE);

    let mut university = University::new(UniversityConfig {
        seed,
        start_year,
        parallelism,
        init_mode: relation_mode.init_mode(),
        master_chance,
        bachelor_weights: scenario.bachelor_weights(),
        master_weights: scenario.master_weights(),
    });

    let started = Instant::now();
    let mut file = File::create(&temporary)?;
    file.write_all(&[0_u8; HEADER_BYTES as usize])?;
    let mut entries = Vec::with_capacity((days_total / checkpoint_every + 2) as usize);
    let mut bytes_written = HEADER_BYTES;

    write_entry(&mut file, &university, &mut entries, &mut bytes_written)?;
    while university.days_completed() < days_total {
        let Some(_) = university.step_day() else {
            break;
        };
        let day = university.days_completed();
        if day.is_multiple_of(checkpoint_every) || day == days_total {
            write_entry(&mut file, &university, &mut entries, &mut bytes_written)?;
        }
    }

    let actual_hash = university.state_hash();
    if actual_hash != expected_hash {
        drop(file);
        let _ = fs::remove_file(&temporary);
        return Err(HistoryError::HashMismatch {
            expected: expected_hash,
            actual: actual_hash,
        });
    }

    file.seek(SeekFrom::Start(0))?;
    file.write_all(&HISTORY_MAGIC)?;
    file.write_all(&HISTORY_VERSION.to_le_bytes())?;
    file.write_all(&checkpoint_every.to_le_bytes())?;
    file.write_all(&days_total.to_le_bytes())?;
    file.write_all(&expected_hash.to_le_bytes())?;
    file.write_all(&(entries.len() as u32).to_le_bytes())?;
    file.write_all(&0_u32.to_le_bytes())?;
    file.flush()?;
    drop(file);
    fs::rename(&temporary, &output)?;

    let meta = HistoryMeta {
        run_name,
        scenario_name,
        run_number,
        days_total,
        checkpoint_every,
        final_hash: expected_hash,
        bytes: bytes_written,
        entries,
    };
    fs::write(&meta_path, format!("{}\n", meta.to_json()))?;
    eprintln!(
        "history {}: {} checkpoints, {:.1} MB, {:.1}s",
        meta.run_name,
        meta.entries.len(),
        bytes_written as f64 / (1024.0 * 1024.0),
        started.elapsed().as_secs_f64()
    );
    Ok(meta)
}

fn write_entry(
    file: &mut File,
    university: &University,
    entries: &mut Vec<HistoryEntry>,
    bytes_written: &mut u64,
) -> Result<(), HistoryError> {
    let bytes = university.to_snapshot();
    let day = university.days_completed();
    let offset = *bytes_written + 8;
    file.write_all(&day.to_le_bytes())?;
    file.write_all(&(bytes.len() as u32).to_le_bytes())?;
    file.write_all(&bytes)?;
    entries.push(HistoryEntry {
        day,
        offset,
        length: bytes.len() as u32,
    });
    *bytes_written += 8 + bytes.len() as u64;
    Ok(())
}

/// Index of a `history.bin` file.  The snapshots themselves are read lazily.
#[derive(Clone, Debug)]
pub struct HistoryIndex {
    path: PathBuf,
    pub meta: HistoryMeta,
}

impl HistoryIndex {
    pub fn open(path: &Path) -> Result<Self, HistoryError> {
        let mut file = File::open(path)?;
        let file_len = file.metadata()?.len();
        let mut header = [0_u8; HEADER_BYTES as usize];
        file.read_exact(&mut header)?;
        if header[..8] != HISTORY_MAGIC {
            return Err(HistoryError::InvalidFormat("wrong magic".to_string()));
        }
        let version = read_u32(&header[8..12]);
        if version != HISTORY_VERSION {
            return Err(HistoryError::InvalidFormat(format!(
                "unsupported version {version}"
            )));
        }
        let checkpoint_every = read_u32(&header[12..16]);
        let days_total = read_u32(&header[16..20]);
        let final_hash = read_u64(&header[20..28]);
        let count = read_u32(&header[28..32]) as usize;
        let mut entries = Vec::with_capacity(count);
        let mut previous_day = None;
        for _ in 0..count {
            let mut entry = [0_u8; 8];
            file.read_exact(&mut entry)?;
            let day = read_u32(&entry[..4]);
            let length = read_u32(&entry[4..8]);
            let offset = file.stream_position()?;
            if length == 0 {
                return Err(HistoryError::InvalidFormat(format!(
                    "checkpoint day {day} is empty"
                )));
            }
            if previous_day.is_some_and(|previous| day <= previous) {
                return Err(HistoryError::InvalidFormat(
                    "checkpoint days are not strictly increasing".to_string(),
                ));
            }
            if offset.saturating_add(u64::from(length)) > file_len {
                return Err(HistoryError::InvalidFormat(format!(
                    "checkpoint day {day} points past the end of the file"
                )));
            }
            previous_day = Some(day);
            entries.push(HistoryEntry {
                day,
                offset,
                length,
            });
            file.seek(SeekFrom::Start(offset + u64::from(length)))?;
        }
        if entries.first().is_none_or(|entry| entry.day != 0) {
            return Err(HistoryError::InvalidFormat(
                "history does not contain day 0".to_string(),
            ));
        }
        if entries.last().is_none_or(|entry| entry.day != days_total) {
            return Err(HistoryError::InvalidFormat(
                "history does not contain the final day".to_string(),
            ));
        }
        let name = path
            .parent()
            .and_then(Path::file_name)
            .and_then(|name| name.to_str())
            .unwrap_or("run")
            .to_string();
        let meta = HistoryMeta {
            run_name: name.clone(),
            scenario_name: name,
            run_number: 0,
            days_total,
            checkpoint_every,
            final_hash,
            bytes: file_len,
            entries,
        };
        Ok(Self {
            path: path.to_path_buf(),
            meta,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn checkpoint_for(&self, day: u32) -> HistoryEntry {
        let index = self
            .meta
            .entries
            .partition_point(|entry| entry.day <= day)
            .saturating_sub(1);
        self.meta.entries[index]
    }

    /// Restores the nearest checkpoint at or before `day` and steps forward.
    pub fn load(&self, day: u32) -> Result<University, HistoryError> {
        if day > self.meta.days_total {
            return Err(HistoryError::InvalidFormat(format!(
                "day {day} is outside 0..{}",
                self.meta.days_total
            )));
        }
        let entry = self.checkpoint_for(day);
        let mut file = File::open(&self.path)?;
        file.seek(SeekFrom::Start(entry.offset))?;
        let mut bytes = vec![0_u8; entry.length as usize];
        file.read_exact(&mut bytes)?;
        let mut university = University::from_snapshot(&bytes)
            .map_err(|error| HistoryError::Snapshot(error.to_string()))?;
        while university.days_completed() < day {
            if university.step_day().is_none() {
                return Err(HistoryError::InvalidFormat(format!(
                    "calendar ended before day {day}"
                )));
            }
        }
        Ok(university)
    }
}

fn read_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes(bytes[..4].try_into().expect("four bytes"))
}

fn read_u64(bytes: &[u8]) -> u64 {
    u64::from_le_bytes(bytes[..8].try_into().expect("eight bytes"))
}

fn json_string(key: &str, value: &str) -> String {
    format!(
        "\"{}\":\"{}\"",
        key,
        value.replace('\\', "\\\\").replace('"', "\\\"")
    )
}

fn json_number(key: &str, value: u64) -> String {
    format!("\"{key}\":{value}")
}

fn json_field(key: &str, value: &str) -> String {
    format!("\"{key}\":{value}")
}

fn json_bool(key: &str, value: bool) -> String {
    format!("\"{key}\":{value}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::RunStatus;

    fn fixture(label: &str) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "automata-history-{}-{}-{label}",
            std::process::id(),
            crate::time::now_unix()
        ));
        let run = root.join("run");
        let history = root.join("history");
        fs::create_dir_all(&run).unwrap();
        let scenario = Scenario::from_number(55, 7).unwrap();
        let mut university = University::new(UniversityConfig {
            seed: 7,
            parallelism: 1,
            init_mode: crate::RelationMode::Empty.init_mode(),
            bachelor_weights: scenario.bachelor_weights(),
            master_weights: scenario.master_weights(),
            ..UniversityConfig::default()
        });
        for _ in 0..4 {
            university.step_day().unwrap();
        }
        let mut manifest = Manifest::new(&scenario, 2024, 1, 0.3, 4);
        manifest.set_status(RunStatus::Completed);
        manifest.set_state_hash(university.state_hash());
        manifest.save(&run.join("manifest.txt")).unwrap();
        fs::write(run.join("snapshot.bin"), university.to_snapshot()).unwrap();
        (run, history)
    }

    #[test]
    fn builds_and_reads_exact_days() {
        let (run, history) = fixture("exact");
        let meta = build_history(&run, &history, 2).unwrap();
        assert_eq!(meta.entries.len(), 3);
        assert_eq!(meta.entries[0].day, 0);
        assert_eq!(meta.entries[2].day, 4);
        let index = HistoryIndex::open(&history.join(HISTORY_FILE)).unwrap();
        let final_day = index.load(4).unwrap();
        assert_eq!(final_day.days_completed(), 4);
        assert_eq!(final_day.state_hash(), meta.final_hash);
        let middle = index.load(3).unwrap();
        assert_eq!(middle.days_completed(), 3);
        assert_ne!(middle.state_hash(), final_day.state_hash());
        fs::remove_dir_all(run.parent().unwrap()).unwrap();
    }

    #[test]
    fn rejects_a_hash_mismatch() {
        let (run, history) = fixture("mismatch");
        let manifest_path = run.join("manifest.txt");
        let mut manifest = Manifest::load(&manifest_path).unwrap();
        manifest.set_state_hash(0x1234);
        manifest.save(&manifest_path).unwrap();
        let error = build_history(&run, &history, 2).unwrap_err();
        assert!(matches!(error, HistoryError::HashMismatch { .. }));
        assert!(!history.join(HISTORY_FILE).exists());
        fs::remove_dir_all(run.parent().unwrap()).unwrap();
    }
}
