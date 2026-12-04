//! In-memory viewing sessions for demo runs and exact history replays.
//!
//! Demo sessions keep their checkpoints in RAM.  History sessions read the
//! precomputed `history.bin` index and restore the nearest checkpoint, so an
//! arbitrary day of a completed run is exact without touching ClickHouse.

use std::collections::{BTreeMap, VecDeque};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use automata_io::{HistoryIndex, Manifest};
use automata_university::University;

use crate::demo::DemoRequest;
use crate::viewer;

const MAX_SESSIONS: usize = 6;
const MAX_CHECKPOINT_BYTES: usize = 256 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SessionKind {
    Demo,
    History,
}

impl SessionKind {
    pub const fn key(self) -> &'static str {
        match self {
            Self::Demo => "demo",
            Self::History => "history",
        }
    }
}

#[derive(Debug)]
pub struct Session {
    pub id: String,
    pub kind: SessionKind,
    pub label: String,
    pub run_number: Option<u16>,
    pub scenario_name: String,
    pub university: University,
    pub days_total: u32,
    pub demo: Option<DemoRequest>,
    pub history: Option<HistoryIndex>,
    checkpoints: Vec<(u32, Vec<u8>)>,
    checkpoint_stride: u32,
    checkpoint_bytes: usize,
    created_unix: u64,
}

impl Session {
    pub fn day(&self) -> u32 {
        self.university.days_completed()
    }

    pub fn is_demo(&self) -> bool {
        self.kind == SessionKind::Demo
    }

    pub fn to_json(&self) -> String {
        format!(
            "{{{},{},{},{},{},{},{},{},{},{},{},{}}}",
            crate::json::field("id", &crate::json::string(&self.id)),
            crate::json::field("kind", &crate::json::string(self.kind.key())),
            crate::json::field("label", &crate::json::string(&self.label)),
            crate::json::field(
                "run_number",
                &self
                    .run_number
                    .map(|number| number.to_string())
                    .unwrap_or_else(|| "null".to_string())
            ),
            crate::json::field("scenario_name", &crate::json::string(&self.scenario_name)),
            crate::json::field("day", &self.day().to_string()),
            crate::json::field("days_total", &self.days_total.to_string()),
            crate::json::field("demo", &self.is_demo().to_string()),
            crate::json::field(
                "date",
                &match self.university.date() {
                    Some(date) => format!(
                        "{{{},{},{}}}",
                        crate::json::field("year", &date.year.to_string()),
                        crate::json::field("month", &date.month.to_string()),
                        crate::json::field("day", &date.day.to_string())
                    ),
                    None => "null".to_string(),
                }
            ),
            crate::json::field("agents_total", &self.university.len().to_string()),
            crate::json::field("created_unix", &self.created_unix.to_string()),
            crate::json::field("history", &self.history.is_some().to_string())
        )
    }

    pub fn viewer_json(&self) -> String {
        viewer::viewer_json_from_university(
            &self.university,
            self.run_number,
            Some(&self.scenario_name),
            if self.is_demo() { "demo" } else { "history" },
            self.is_demo(),
            self.days_total,
        )
    }

    pub fn viewer_body(&self) -> String {
        viewer::viewer_body_from_university(
            &self.university,
            self.run_number,
            Some(&self.scenario_name),
            if self.is_demo() { "demo" } else { "history" },
            self.is_demo(),
            self.days_total,
        )
    }

    pub fn graph_json(&self) -> String {
        viewer::graph_json_from_university(&self.university)
    }

    pub fn relations_json(&self, stable_id: u32) -> Result<String, String> {
        viewer::relations_json_from_university(&self.university, stable_id)
    }

    /// Exact seats and contacts for one day.  The day is replayed from the
    /// previous checkpoint, so the result is read-only and independent of the
    /// session's current position.  No history files are rewritten.
    pub fn trace_json(&self, day: u32) -> Result<String, String> {
        let day = day.min(self.days_total);
        if day == 0 {
            return Ok(viewer::trace_json_from_university(&self.university, 0, &[]));
        }
        let mut university = self.university_at(day - 1)?;
        let Some((_, trace)) = university.step_day_traced() else {
            return Err("the academic calendar ended before the requested day".to_string());
        };
        Ok(viewer::trace_json_from_university(&university, day, &trace))
    }

    fn university_at(&self, target: u32) -> Result<University, String> {
        if let Some(history) = &self.history {
            return history.load(target).map_err(|error| error.to_string());
        }
        let checkpoint = self
            .checkpoints
            .iter()
            .filter(|(day, _)| *day <= target)
            .max_by_key(|(day, _)| *day)
            .map(|(_, bytes)| bytes.clone())
            .ok_or_else(|| "demo has no checkpoint at or before this day".to_string())?;
        let mut university =
            University::from_snapshot(&checkpoint).map_err(|error| format!("snapshot: {error}"))?;
        while university.days_completed() < target {
            if university.step_day().is_none() {
                return Err("the academic calendar ended before the requested day".to_string());
            }
        }
        Ok(university)
    }

    /// Moves the session to `target` and returns the reached day.
    pub fn seek(&mut self, target: u32) -> Result<u32, String> {
        let target = target.min(self.days_total);
        if target == self.day() {
            return Ok(target);
        }
        if let Some(history) = &self.history {
            let university = history.load(target).map_err(|error| error.to_string())?;
            self.university = university;
            return Ok(self.day());
        }
        if target < self.day() {
            self.restore_demo_checkpoint(target)?;
        }
        self.advance_demo_to(target)?;
        Ok(self.day())
    }

    fn restore_demo_checkpoint(&mut self, target: u32) -> Result<(), String> {
        let checkpoint = self
            .checkpoints
            .iter()
            .filter(|(day, _)| *day <= target)
            .max_by_key(|(day, _)| *day)
            .map(|(_, bytes)| bytes.clone());
        let Some(bytes) = checkpoint else {
            return Err("demo has no checkpoint at or before this day".to_string());
        };
        self.university =
            University::from_snapshot(&bytes).map_err(|error| format!("snapshot: {error}"))?;
        Ok(())
    }

    fn advance_demo_to(&mut self, target: u32) -> Result<(), String> {
        while self.day() < target {
            if self.university.step_day().is_none() {
                return Err("the academic calendar ended before the requested day".to_string());
            }
            self.maybe_checkpoint();
        }
        Ok(())
    }

    fn maybe_checkpoint(&mut self) {
        let day = self.day();
        if self.checkpoint_stride == 0 {
            return;
        }
        if !day.is_multiple_of(self.checkpoint_stride) && day != self.days_total {
            return;
        }
        if self
            .checkpoints
            .last()
            .is_some_and(|(checkpoint_day, _)| *checkpoint_day == day)
        {
            return;
        }
        let bytes = self.university.to_snapshot();
        self.checkpoint_bytes += bytes.len();
        self.checkpoints.push((day, bytes));
        while self.checkpoint_bytes > MAX_CHECKPOINT_BYTES && self.checkpoints.len() > 2 {
            // Keep day 0 and the newest checkpoint; drop the second oldest.
            let (_, removed) = self.checkpoints.remove(1);
            self.checkpoint_bytes = self.checkpoint_bytes.saturating_sub(removed.len());
        }
    }
}

#[derive(Debug, Default)]
pub struct SessionStore {
    sessions: BTreeMap<String, Session>,
    order: VecDeque<String>,
    next_id: u64,
}

impl SessionStore {
    pub fn create_demo(&mut self, request: &DemoRequest) -> Result<String, String> {
        let university = request.build()?;
        let id = self.next_id();
        let mut session = Session {
            id: id.clone(),
            kind: SessionKind::Demo,
            label: request
                .label
                .clone()
                .unwrap_or_else(|| format!("Демо · seed {}", request.seed)),
            run_number: None,
            scenario_name: format!("Demo_seed{}", request.seed),
            university,
            days_total: request.days,
            demo: Some(request.clone()),
            history: None,
            checkpoints: Vec::new(),
            checkpoint_stride: checkpoint_stride(request.days),
            checkpoint_bytes: 0,
            created_unix: now_unix(),
        };
        let bytes = session.university.to_snapshot();
        session.checkpoint_bytes = bytes.len();
        session.checkpoints.push((0, bytes));
        self.insert(session);
        Ok(id)
    }

    pub fn create_history(
        &mut self,
        run_directory: &Path,
        history_directory: &Path,
        day: Option<u32>,
    ) -> Result<String, String> {
        let manifest = Manifest::load(&run_directory.join("manifest.txt"))
            .map_err(|error| format!("manifest: {error}"))?;
        let history = HistoryIndex::open(&history_directory.join(automata_io::HISTORY_FILE))
            .map_err(|error| format!("history: {error}"))?;
        let days_total = history.meta.days_total;
        let target = day.unwrap_or(days_total).min(days_total);
        let university = history
            .load(target)
            .map_err(|error| format!("history: {error}"))?;
        let id = self.next_id();
        let label = run_directory
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("history")
            .to_string();
        let session = Session {
            id: id.clone(),
            kind: SessionKind::History,
            label,
            run_number: manifest.run_number().ok(),
            scenario_name: manifest
                .scenario_name()
                .map(str::to_string)
                .unwrap_or_else(|_| "history".to_string()),
            university,
            days_total,
            demo: None,
            history: Some(history),
            checkpoints: Vec::new(),
            checkpoint_stride: 0,
            checkpoint_bytes: 0,
            created_unix: now_unix(),
        };
        self.insert(session);
        Ok(id)
    }

    pub fn get(&self, id: &str) -> Option<&Session> {
        self.sessions.get(id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Session> {
        self.sessions.get_mut(id)
    }

    pub fn remove(&mut self, id: &str) -> bool {
        self.order.retain(|candidate| candidate != id);
        self.sessions.remove(id).is_some()
    }

    pub fn list_json(&self) -> String {
        let sessions: Vec<String> = self
            .order
            .iter()
            .filter_map(|id| self.sessions.get(id))
            .map(Session::to_json)
            .collect();
        format!("{{\"sessions\":[{}]}}", sessions.join(","))
    }

    fn insert(&mut self, session: Session) {
        if self.sessions.len() >= MAX_SESSIONS
            && let Some(oldest) = self.order.pop_front()
        {
            self.sessions.remove(&oldest);
        }
        self.order.push_back(session.id.clone());
        self.sessions.insert(session.id.clone(), session);
    }

    fn next_id(&mut self) -> String {
        self.next_id += 1;
        format!("ses{}-{}", now_unix(), self.next_id)
    }
}

fn checkpoint_stride(days_total: u32) -> u32 {
    match days_total {
        0..=60 => 1,
        61..=240 => 5,
        241..=600 => 10,
        _ => 20,
    }
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}
