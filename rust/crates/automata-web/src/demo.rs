//! In-memory demo runs.
//!
//! A demo request is deliberately separate from the logged v3 matrix: it is
//! built from an explicit population spec, lives only in RAM and never touches
//! ClickHouse, CSV files, manifests or `data/v3`.

use automata_core::ArchetypeKind;
use automata_io::RelationMode;
use automata_university::{EmotionInit, PopulationSpec, TOTAL_DAYS, University, UniversityConfig};

use crate::json::Value;

pub const DEFAULT_BACHELORS: u32 = 1_500;
pub const DEFAULT_MASTERS: u32 = 120;
pub const DEFAULT_DAYS: u32 = TOTAL_DAYS;
/// Technical fuse, not a product limit.  It protects the server from an
/// accidental OOM; raise `AUTOMATA_DEMO_MAX_AGENTS` when testing larger runs.
pub const DEFAULT_MAX_AGENTS: u32 = 20_000;

#[derive(Clone, Debug)]
pub struct DemoRequest {
    pub seed: u64,
    pub start_year: i32,
    pub days: u32,
    pub master_chance: f32,
    pub bachelor_total: u32,
    pub master_total: u32,
    pub bachelor_counts: Option<[u32; 9]>,
    pub master_counts: Option<[u32; 9]>,
    pub emotion_init: EmotionInit,
    pub relation_mode: RelationMode,
    pub label: Option<String>,
    pub warnings: Vec<String>,
}

impl DemoRequest {
    pub fn population_spec(&self) -> PopulationSpec {
        PopulationSpec {
            bachelor_total: self.bachelor_total,
            master_total: self.master_total,
            bachelor_counts: self.bachelor_counts,
            master_counts: self.master_counts,
            emotion_init: self.emotion_init,
        }
    }

    pub fn university_config(&self) -> UniversityConfig {
        let parallelism = std::thread::available_parallelism()
            .map(|value| value.get())
            .unwrap_or(1)
            .min(8);
        UniversityConfig {
            seed: self.seed,
            start_year: self.start_year,
            parallelism,
            init_mode: self.relation_mode.init_mode(),
            master_chance: self.master_chance,
            bachelor_weights: self.bachelor_counts.unwrap_or([1; 9]),
            master_weights: self.master_counts.unwrap_or([1; 9]),
        }
    }

    pub fn build(&self) -> Result<University, String> {
        Ok(University::with_population_spec(
            self.university_config(),
            self.population_spec(),
        ))
    }

    pub fn effective_bachelors(&self) -> u32 {
        self.population_spec().effective_bachelors()
    }

    pub fn effective_masters(&self) -> u32 {
        self.population_spec().effective_masters()
    }

    pub fn effective_total(&self) -> u32 {
        self.effective_bachelors() + self.effective_masters()
    }

    pub fn estimated_relation_bytes(&self) -> u64 {
        let n = u64::from(self.effective_total());
        n.saturating_mul(n).saturating_mul(6)
    }

    pub fn summary_json(&self) -> String {
        let spec = self.population_spec();
        let warnings: Vec<String> = self
            .warnings
            .iter()
            .map(|warning| crate::json::string(warning))
            .collect();
        format!(
            "{{{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}}}",
            crate::json::field("seed", &self.seed.to_string()),
            crate::json::field("start_year", &self.start_year.to_string()),
            crate::json::field("days", &self.days.to_string()),
            crate::json::field("days_total", &TOTAL_DAYS.to_string()),
            crate::json::field(
                "master_chance",
                &crate::json::number(f64::from(self.master_chance))
            ),
            crate::json::field("bachelor_total", &self.bachelor_total.to_string()),
            crate::json::field("master_total", &self.master_total.to_string()),
            crate::json::field("bachelors", &self.effective_bachelors().to_string()),
            crate::json::field("masters", &self.effective_masters().to_string()),
            crate::json::field("agents_total", &self.effective_total().to_string()),
            crate::json::field(
                "bachelor_group_size",
                &spec.bachelor_group_size().to_string()
            ),
            crate::json::field("master_group_size", &spec.master_group_size().to_string()),
            crate::json::field(
                "relation_mode",
                &crate::json::string(self.relation_mode.key())
            ),
            crate::json::field(
                "emotion_init",
                &crate::json::string(emotion_key(self.emotion_init))
            ),
            crate::json::field(
                "estimated_relation_bytes",
                &self.estimated_relation_bytes().to_string()
            ),
            crate::json::field(
                "label",
                &self
                    .label
                    .as_deref()
                    .map(crate::json::string)
                    .unwrap_or_else(|| "null".to_string())
            ),
            crate::json::field("warnings", &format!("[{}]", warnings.join(","))),
            crate::json::field("bachelor_counts", &counts_json(self.bachelor_counts)),
            crate::json::field("master_counts", &counts_json(self.master_counts)),
            crate::json::field("demo", "true")
        )
    }
}

fn emotion_key(init: EmotionInit) -> &'static str {
    match init {
        EmotionInit::Legacy => "Legacy",
        EmotionInit::Uniform { .. } => "Uniform",
        EmotionInit::Normal { .. } => "Normal",
    }
}

fn counts_json(counts: Option<[u32; 9]>) -> String {
    match counts {
        Some(counts) => {
            let entries: Vec<String> = ArchetypeKind::ALL
                .iter()
                .enumerate()
                .map(|(index, kind)| {
                    format!(
                        "{{{},{}}}",
                        crate::json::field("name", &crate::json::string(kind.name())),
                        crate::json::field("count", &counts[index].to_string())
                    )
                })
                .collect();
            format!("[{}]", entries.join(","))
        }
        None => "null".to_string(),
    }
}

pub fn parse_request(body: &[u8]) -> Result<DemoRequest, String> {
    let text = std::str::from_utf8(body).map_err(|_| "request body is not UTF-8".to_string())?;
    let value = Value::parse(text)?;
    if !matches!(value, Value::Object(_)) {
        return Err("demo request must be a JSON object".to_string());
    }
    let mut warnings = Vec::new();

    let seed = number(&value, &["seed"])?.unwrap_or(42.0) as u64;
    let start_year = number(&value, &["start_year", "year"])?.unwrap_or(2024.0) as i32;
    if !(1900..=2100).contains(&start_year) {
        return Err("start_year must be between 1900 and 2100".to_string());
    }

    let bachelor_counts = parse_counts(&value, &["bachelor_counts", "agent_counts"])?;
    let master_counts = parse_counts(&value, &["master_counts"])?;

    let bachelor_total = match number(
        &value,
        &[
            "total_bac",
            "bachelor_total",
            "total_bachelors",
            "bachelors",
        ],
    )? {
        Some(total) => total as u32,
        None => bachelor_counts
            .map(|counts| counts.iter().sum())
            .unwrap_or(DEFAULT_BACHELORS),
    };
    let master_total = match number(
        &value,
        &["total_mag", "master_total", "total_masters", "masters"],
    )? {
        Some(total) => total as u32,
        None => master_counts
            .map(|counts| counts.iter().sum())
            .unwrap_or(DEFAULT_MASTERS),
    };
    if let Some(counts) = bachelor_counts {
        let sum: u32 = counts.iter().sum();
        if sum != bachelor_total {
            return Err(format!(
                "bachelor_counts sum to {sum}, but total_bac is {bachelor_total}"
            ));
        }
    }
    if let Some(counts) = master_counts {
        let sum: u32 = counts.iter().sum();
        if sum != master_total {
            return Err(format!(
                "master_counts sum to {sum}, but total_mag is {master_total}"
            ));
        }
    }

    let days = match number(&value, &["days", "days_total"])? {
        Some(days) => days as u32,
        None => match number(&value, &["semesters"])? {
            Some(semesters) => {
                warnings
                    .push("semesters converted to days with 1213/8 days per semester".to_string());
                (semesters * (f64::from(TOTAL_DAYS) / 8.0)).round() as u32
            }
            None => DEFAULT_DAYS,
        },
    };
    if days == 0 {
        return Err("days must be positive".to_string());
    }
    if days > TOTAL_DAYS {
        return Err(format!(
            "days must not exceed the {TOTAL_DAYS}-day academic calendar"
        ));
    }

    let master_chance = number(&value, &["master_chance"])?.unwrap_or(0.3) as f32;
    if !(0.0..=1.0).contains(&master_chance) {
        return Err("master_chance must be in [0, 1]".to_string());
    }

    let relation_mode = match string(
        &value,
        &["initial_relations_mode", "relation_mode", "init_mode"],
    )? {
        Some(mode) => RelationMode::from_key(mode)
            .ok_or_else(|| format!("unknown relation mode `{mode}`; use EMPTY, MIXED or RANDOM"))?,
        None => RelationMode::Mixed,
    };

    let emotion_init = parse_emotion(&value, &mut warnings)?;

    let label = string(&value, &["label", "name"])?.map(str::to_string);

    let mut request = DemoRequest {
        seed,
        start_year,
        days,
        master_chance,
        bachelor_total,
        master_total,
        bachelor_counts,
        master_counts,
        emotion_init,
        relation_mode,
        label,
        warnings,
    };

    let max_agents = std::env::var("AUTOMATA_DEMO_MAX_AGENTS")
        .ok()
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(DEFAULT_MAX_AGENTS);
    if request.effective_total() > max_agents {
        return Err(format!(
            "demo would create {} agents ({} bachelors + {} masters), above the {} technical limit; raise AUTOMATA_DEMO_MAX_AGENTS to test more",
            request.effective_total(),
            request.effective_bachelors(),
            request.effective_masters(),
            max_agents
        ));
    }
    let relation_bytes = request.estimated_relation_bytes();
    if relation_bytes > 1_500 * 1024 * 1024 {
        request.warnings.push(format!(
            "{} агентов требуют примерно {:.1} ГБ под матрицу отношений; сервер может не справиться",
            request.effective_total(),
            relation_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
        ));
    } else if request.effective_total() > 3_000 {
        request.warnings.push(format!(
            "{} агентов: карта и JSON будут заметно тяжелее, первый кадр может занять несколько секунд",
            request.effective_total()
        ));
    }

    Ok(request)
}

fn parse_counts(value: &Value, keys: &[&str]) -> Result<Option<[u32; 9]>, String> {
    let Some(counts) = field(value, keys) else {
        return Ok(None);
    };
    let Value::Object(entries) = counts else {
        return Err(format!("{} must be an object", keys[0]));
    };
    let mut result = [0_u32; 9];
    for (name, count) in entries {
        let kind = archetype_from_key(name)
            .ok_or_else(|| format!("unknown archetype `{name}` in {}", keys[0]))?;
        let Some(count) = count.as_u64() else {
            return Err(format!(
                "archetype count `{name}` must be a non-negative integer"
            ));
        };
        let index = ArchetypeKind::ALL
            .iter()
            .position(|candidate| *candidate == kind)
            .expect("archetype is in ALL");
        result[index] = result[index]
            .checked_add(count as u32)
            .ok_or_else(|| "archetype count overflow".to_string())?;
    }
    Ok(Some(result))
}

fn parse_emotion(value: &Value, warnings: &mut Vec<String>) -> Result<EmotionInit, String> {
    let distribution = string(value, &["emotion_dist", "emotion_distribution"])?
        .unwrap_or("Legacy")
        .to_ascii_lowercase();
    if distribution == "legacy" || distribution == "default" {
        return Ok(EmotionInit::Legacy);
    }

    let params =
        field(value, &["emotion_params"]).filter(|value| matches!(value, Value::Object(_)));
    let multiplier = number(value, &["emotion_multiplier", "emotion_scale"])?.unwrap_or(1.0);
    let read = |names: &[&str]| -> Result<Option<f64>, String> {
        let mut found = number(value, names)?;
        if found.is_none()
            && let Some(params) = params
        {
            found = number(params, names)?;
        }
        Ok(found)
    };

    let min = read(&["min", "emotion_min"])?;
    let max = read(&["max", "emotion_max"])?;
    let mean = read(&["mean", "mu"])?;
    let std = read(&["std", "sigma"])?;

    if multiplier == 1.0
        && [min, max, mean]
            .into_iter()
            .flatten()
            .any(|value| value != 0.0 && value.abs() <= 3.0)
    {
        warnings.push(
            "emotion values look like the old -3..3 scale; set emotion_multiplier=10 to convert"
                .to_string(),
        );
    }

    let scale = |value: f64| -> i16 { (value * multiplier).round().clamp(-30.0, 30.0) as i16 };

    match distribution.as_str() {
        "uniform" | "random" => Ok(EmotionInit::Uniform {
            min: scale(min.unwrap_or(-15.0)),
            max: scale(max.unwrap_or(15.0)),
        }),
        "normal" | "gaussian" => Ok(EmotionInit::Normal {
            mean: (mean.unwrap_or(0.0) * multiplier) as f32,
            std: (std.unwrap_or(5.0) * multiplier.abs()) as f32,
            min: scale(min.unwrap_or(-30.0)),
            max: scale(max.unwrap_or(30.0)),
        }),
        other => Err(format!(
            "unknown emotion_dist `{other}`; use Legacy, Uniform or Normal"
        )),
    }
}

fn archetype_from_key(key: &str) -> Option<ArchetypeKind> {
    if let Some(kind) = ArchetypeKind::from_name(key) {
        return Some(kind);
    }
    let canonical = match key.trim().to_ascii_uppercase().as_str() {
        "ANALYST" => "Erudition",
        "INNOVATOR" => "Trailblaze",
        "MEDIATOR" => "Harmony",
        "DESTRUCTOR" => "Nihility",
        "PROTECTOR" => "Preservation",
        "OPPORTUNIST" => "Elation",
        "COMPETITOR" => "Hunt",
        "NONCONFORMIST" => "Enigmata",
        "REFLECTOR" => "Remembrance",
        _ => return None,
    };
    ArchetypeKind::from_name(canonical)
}

fn field<'a>(value: &'a Value, names: &[&str]) -> Option<&'a Value> {
    names.iter().find_map(|name| value.get(name))
}

fn number(value: &Value, names: &[&str]) -> Result<Option<f64>, String> {
    let Some(field) = field(value, names) else {
        return Ok(None);
    };
    field
        .as_f64()
        .map(Some)
        .ok_or_else(|| format!("{} must be a number", names[0]))
}

fn string<'a>(value: &'a Value, names: &[&str]) -> Result<Option<&'a str>, String> {
    let Some(field) = field(value, names) else {
        return Ok(None);
    };
    field
        .as_str()
        .map(Some)
        .ok_or_else(|| format!("{} must be a string", names[0]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_old_scenario_shape_and_aliases() {
        let request = parse_request(
            br#"{
                "seed": 7,
                "start_year": 2024,
                "total_bac": 100,
                "total_mag": 20,
                "bachelor_counts": {"ANALYST": 60, "MEDIATOR": 40},
                "master_counts": {"Erudition": 20},
                "emotion_dist": "Uniform",
                "emotion_params": {"min": -3, "max": 3},
                "initial_relations_mode": "EMPTY",
                "days": 30
            }"#,
        )
        .expect("demo request");
        assert_eq!(request.seed, 7);
        assert_eq!(request.bachelor_total, 100);
        assert_eq!(request.master_total, 20);
        assert_eq!(request.bachelor_counts.unwrap()[0], 60);
        assert_eq!(request.bachelor_counts.unwrap()[2], 40);
        assert_eq!(request.relation_mode, RelationMode::Empty);
        assert!(matches!(
            request.emotion_init,
            EmotionInit::Uniform { min: -3, max: 3 }
        ));
        assert!(!request.warnings.is_empty());
    }

    #[test]
    fn full_scale_emotion_bounds_do_not_warn() {
        let request = parse_request(
            br#"{
                "emotion_dist": "Normal",
                "emotion_params": {"mean": 0, "std": 5, "min": -15, "max": 15}
            }"#,
        )
        .expect("demo request");
        assert!(request.warnings.is_empty(), "{:?}", request.warnings);
    }

    #[test]
    fn rejects_inconsistent_counts() {
        let error = parse_request(br#"{"total_bac": 100, "bachelor_counts": {"Erudition": 10}}"#)
            .unwrap_err();
        assert!(error.contains("bachelor_counts sum"));
    }

    #[test]
    fn defaults_match_the_legacy_roster() {
        let request = parse_request(br#"{}"#).expect("defaults");
        assert_eq!(request.bachelor_total, 1_500);
        assert_eq!(request.master_total, 120);
        assert_eq!(request.effective_total(), 1_620);
        assert_eq!(request.days, TOTAL_DAYS);
    }
}
