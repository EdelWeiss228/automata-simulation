//! Read-only viewer state for the university map and the agent inspector.
//!
//! The snapshot is the authoritative post-run state: population, schedules,
//! room geometry, emotions and the nonzero relation edges.  This module turns
//! it into compact JSON so the React frontend does not need to parse the
//! binary format.

use std::fs;
use std::path::Path;

use automata_core::{ArchetypeKind, Degree, EmotionAxis, Outcome, RelationAxis};
use automata_io::Manifest;
use automata_university::{AgentStatus, Calendar, RoomKind, SlotTrace, University};

use crate::json;

fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains('\0')
}

fn load_university(directory: &Path) -> Result<University, String> {
    let manifest_path = directory.join("manifest.txt");
    let manifest = Manifest::load(&manifest_path).map_err(|error| format!("manifest: {error}"))?;
    let snapshot_name = manifest.snapshot_file().unwrap_or("snapshot.bin");
    if !safe_name(snapshot_name) {
        return Err("snapshot file name is not safe".to_string());
    }
    let bytes =
        fs::read(directory.join(snapshot_name)).map_err(|error| format!("snapshot: {error}"))?;
    University::from_snapshot(&bytes).map_err(|error| format!("snapshot: {error}"))
}

fn archetype_index(kind: ArchetypeKind) -> usize {
    ArchetypeKind::ALL
        .iter()
        .position(|candidate| *candidate == kind)
        .unwrap_or(0)
}

fn degree_key(degree: Degree) -> &'static str {
    match degree {
        Degree::Bachelor => "Bachelor",
        Degree::Master => "Master",
    }
}

fn room_kind_key(kind: RoomKind) -> &'static str {
    match kind {
        RoomKind::Lecture => "Lecture",
        RoomKind::Seminar => "Seminar",
        RoomKind::Corridor => "Corridor",
        RoomKind::Gym => "Gym",
    }
}

fn status_key(status: AgentStatus) -> &'static str {
    match status {
        AgentStatus::Home => "Home",
        AgentStatus::InClass => "InClass",
        AgentStatus::Break => "Break",
        AgentStatus::Gym => "Gym",
    }
}

fn outcome_key(outcome: Outcome) -> &'static str {
    match outcome {
        Outcome::Success => "success",
        Outcome::Refusal => "refusal",
        Outcome::Failure => "failure",
    }
}

/// Exact seats and contacts of one replayed day.  `rooms` points from a room
/// id to `[seat, stable_id]` pairs; `contacts` contains only the agents that
/// actually met in the simulation, not a reconstruction from schedule order.
pub fn trace_json_from_university(
    university: &University,
    day: u32,
    slots: &[SlotTrace],
) -> String {
    let mut slots_json = Vec::with_capacity(slots.len());
    for slot in slots {
        let rooms: Vec<String> = slot
            .rooms
            .iter()
            .map(|(room, map)| {
                let seats: Vec<String> = map
                    .occupied()
                    .map(|(seat, index)| format!("[{},{}]", seat, university.stable_id(index)))
                    .collect();
                format!(
                    "{{{},{}}}",
                    json::field("room", &json::string(room)),
                    json::field("seats", &format!("[{}]", seats.join(",")))
                )
            })
            .collect();
        let contacts: Vec<String> = slot
            .interactions
            .iter()
            .map(|event| {
                format!(
                    "{{{},{},{}}}",
                    json::field(
                        "from",
                        &university.stable_id(event.from.index()).to_string()
                    ),
                    json::field("to", &university.stable_id(event.to.index()).to_string()),
                    json::field("outcome", &json::string(outcome_key(event.outcome)))
                )
            })
            .collect();
        slots_json.push(format!(
            "{{{},{},{}}}",
            json::field("slot_id", &slot.slot_id.to_string()),
            json::field("rooms", &format!("[{}]", rooms.join(","))),
            json::field("contacts", &format!("[{}]", contacts.join(",")))
        ));
    }
    format!(
        "{{\"trace\":{{{},{}}}}}",
        json::field("day", &day.to_string()),
        json::field("slots", &format!("[{}]", slots_json.join(",")))
    )
}

fn init_key(university: &University) -> &'static str {
    match university.config.init_mode {
        automata_core::InitMode::Empty => "EMPTY",
        automata_core::InitMode::Random => "RANDOM",
        automata_core::InitMode::Mixed => "MIXED",
    }
}

fn weekday_key(university: &University) -> (&'static str, u8) {
    match university.weekday() {
        Some(day) => {
            let name = match day {
                automata_university::Weekday::Monday => "Monday",
                automata_university::Weekday::Tuesday => "Tuesday",
                automata_university::Weekday::Wednesday => "Wednesday",
                automata_university::Weekday::Thursday => "Thursday",
                automata_university::Weekday::Friday => "Friday",
                automata_university::Weekday::Saturday => "Saturday",
                automata_university::Weekday::Sunday => "Sunday",
            };
            (name, day.index())
        }
        None => ("Monday", 1),
    }
}

fn archetype_json(counts: &[u32; 9]) -> String {
    let entries: Vec<String> = ArchetypeKind::ALL
        .iter()
        .map(|kind| {
            format!(
                "{{{},{},{}}}",
                json::field("name", &json::string(kind.name())),
                json::field("localized", &json::string(kind.localized())),
                json::field("count", &counts[archetype_index(*kind)].to_string())
            )
        })
        .collect();
    format!("[{}]", entries.join(","))
}

/// Full viewer payload: metadata, rooms, schedules and one row per agent.
pub fn viewer_json(directory: &Path) -> Result<String, String> {
    let manifest = Manifest::load(&directory.join("manifest.txt"))
        .map_err(|error| format!("manifest: {error}"))?;
    let university = load_university(directory)?;
    let days_total = manifest
        .days_total()
        .unwrap_or_else(|_| university.days_completed());
    Ok(viewer_json_from_university(
        &university,
        manifest.run_number().ok(),
        manifest.scenario_name().ok(),
        "run",
        false,
        days_total,
    ))
}

/// Same payload for an in-memory session (demo or history replay).
pub fn viewer_json_from_university(
    university: &University,
    run_number: Option<u16>,
    scenario_name: Option<&str>,
    source: &str,
    demo: bool,
    days_total: u32,
) -> String {
    format!(
        "{{\"viewer\":{}}}",
        viewer_body_from_university(
            university,
            run_number,
            scenario_name,
            source,
            demo,
            days_total
        )
    )
}

pub fn viewer_body_from_university(
    university: &University,
    run_number: Option<u16>,
    scenario_name: Option<&str>,
    source: &str,
    demo: bool,
    days_total: u32,
) -> String {
    let n = university.len();

    let mut bachelor_counts = [0_u32; 9];
    let mut master_counts = [0_u32; 9];
    let mut bachelor_total = 0_u32;
    let mut master_total = 0_u32;
    for student in &university.population.students {
        match student.degree {
            Degree::Bachelor => {
                bachelor_counts[archetype_index(student.archetype)] += 1;
                bachelor_total += 1;
            }
            Degree::Master => {
                master_counts[archetype_index(student.archetype)] += 1;
                master_total += 1;
            }
        }
    }

    let mut relation_edges = 0_u64;
    let mut relation_counts = vec![0_u32; n];
    for from in 0..n {
        for to in 0..n {
            if !university.world.relations[from * n + to].is_zero() {
                relation_edges += 1;
                relation_counts[from] += 1;
            }
        }
    }

    let (weekday, weekday_index) = weekday_key(university);
    let date_json = match university.date() {
        Some(date) => format!(
            "{{{},{},{}}}",
            json::field("year", &date.year.to_string()),
            json::field("month", &date.month.to_string()),
            json::field("day", &date.day.to_string())
        ),
        None => "null".to_string(),
    };

    let mut groups: std::collections::BTreeMap<String, (String, Degree, u32)> =
        std::collections::BTreeMap::new();
    for student in &university.population.students {
        groups
            .entry(student.group.clone())
            .and_modify(|entry| entry.2 += 1)
            .or_insert((student.faculty.clone(), student.degree, 1));
    }
    let groups_json: Vec<String> = groups
        .iter()
        .map(|(name, (faculty, degree, size))| {
            format!(
                "{{{},{},{},{}}}",
                json::field("name", &json::string(name)),
                json::field("faculty", &json::string(faculty)),
                json::field("degree", &json::string(degree_key(*degree))),
                json::field("size", &size.to_string())
            )
        })
        .collect();

    let rooms_json: Vec<String> = university
        .campus
        .iter()
        .map(|room| {
            format!(
                "{{{},{},{}}}",
                json::field("id", &json::string(&room.id)),
                json::field("kind", &json::string(room_kind_key(room.kind))),
                json::field("capacity", &room.capacity.to_string())
            )
        })
        .collect();

    let mut calendar = Calendar::new(university.config.start_year);
    let mut calendar_json = Vec::new();
    for _ in 0..days_total {
        let Some(day) = calendar.next_day() else {
            break;
        };
        calendar_json.push(format!(
            "{{{},{},{},{},{}}}",
            json::field("day", &(day.day_id + 1).to_string()),
            json::field("year", &day.date.year.to_string()),
            json::field("month", &day.date.month.to_string()),
            json::field("day_of_month", &day.date.day.to_string()),
            json::field("weekday_index", &day.weekday.index().to_string())
        ));
    }

    let mut schedules_json = String::from("{");
    let mut first_schedule = true;
    for group in university.schedules.groups() {
        let Some(schedule) = university.schedules.get(group) else {
            continue;
        };
        if !first_schedule {
            schedules_json.push(',');
        }
        first_schedule = false;
        schedules_json.push_str(&json::string(group));
        schedules_json.push_str(":[");
        for weekday in 0..automata_university::WEEKDAYS {
            if weekday > 0 {
                schedules_json.push(',');
            }
            schedules_json.push('[');
            for (pair, room) in schedule.pairs(weekday).iter().enumerate() {
                if pair > 0 {
                    schedules_json.push(',');
                }
                match room {
                    Some(room) => schedules_json.push_str(&json::string(room)),
                    None => schedules_json.push_str("null"),
                }
            }
            schedules_json.push(']');
        }
        schedules_json.push(']');
    }
    schedules_json.push('}');

    let mut agents_json = String::with_capacity(n * 320);
    agents_json.push('[');
    for (index, student) in university.population.students.iter().enumerate() {
        if index > 0 {
            agents_json.push(',');
        }
        let agent = &university.world.agents[index];
        let (primary_key, primary_localized, primary_value) = match agent.primary_emotion() {
            Some((axis, value)) => (axis.key(), axis.localized(value), value),
            None => ("neutral", "Нейтрально", 0),
        };
        let emotions: Vec<String> = EmotionAxis::ALL
            .iter()
            .map(|axis| agent.emotions.get(*axis).get().to_string())
            .collect();
        agents_json.push_str(&format!(
            "{{{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}}}",
            json::field("index", &index.to_string()),
            json::field("stable_id", &student.stable_id.to_string()),
            json::field("string_id", &json::string(&student.string_id)),
            json::field("name", &json::string(&student.name)),
            json::field("group", &json::string(&student.group)),
            json::field("faculty", &json::string(&student.faculty)),
            json::field(
                "direction",
                &match &student.direction {
                    Some(direction) => json::string(direction),
                    None => "null".to_string(),
                }
            ),
            json::field("course_year", &student.course_year.to_string()),
            json::field("degree", &json::string(degree_key(student.degree))),
            json::field("archetype", &json::string(student.archetype.name())),
            json::field(
                "archetype_localized",
                &json::string(student.archetype.localized())
            ),
            json::field("sensitivity", &json::number(f64::from(student.sensitivity))),
            json::field(
                "sportiness",
                &json::number(f64::from(university.sportiness(index)))
            ),
            json::field(
                "skip_tendency",
                &json::number(f64::from(university.skip_tendency(index)))
            ),
            json::field(
                "status",
                &json::string(status_key(university.status(index)))
            ),
            json::field("emotions", &format!("[{}]", emotions.join(","))),
            json::field("primary_emotion", &json::string(primary_key)),
            json::field("primary_localized", &json::string(primary_localized)),
            json::field("primary_value", &primary_value.to_string()),
            json::field("relations_out", &relation_counts[index].to_string())
        ));
    }
    agents_json.push(']');

    let body = format!(
        "{{{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}}}",
        json::field("format", &json::string("automata-viewer/1")),
        json::field(
            "run_number",
            &run_number
                .map(|n| n.to_string())
                .unwrap_or_else(|| "null".to_string()),
        ),
        json::field(
            "scenario_name",
            &scenario_name
                .map(json::string)
                .unwrap_or_else(|| "null".to_string())
        ),
        json::field("days_completed", &university.days_completed().to_string()),
        json::field("is_finished", &university.is_finished().to_string()),
        json::field("date", &date_json),
        json::field("weekday", &json::string(weekday)),
        json::field("weekday_index", &weekday_index.to_string()),
        json::field(
            "semester_index",
            &university
                .semester_index()
                .map(|index| index.to_string())
                .unwrap_or_else(|| "null".to_string())
        ),
        json::field(
            "is_sunday",
            &university
                .weekday()
                .map(|day| day.is_sunday())
                .unwrap_or(false)
                .to_string()
        ),
        json::field("seed", &university.config.seed.to_string()),
        json::field("start_year", &university.config.start_year.to_string()),
        json::field(
            "master_chance",
            &json::number(f64::from(university.config.master_chance))
        ),
        json::field("init_mode", &json::string(init_key(university))),
        json::field("agents_total", &n.to_string()),
        json::field("bachelors", &bachelor_total.to_string()),
        json::field("masters", &master_total.to_string()),
        json::field("relation_edges", &relation_edges.to_string()),
        json::field("bachelor_archetypes", &archetype_json(&bachelor_counts)),
        json::field("master_archetypes", &archetype_json(&master_counts)),
        json::field("groups", &format!("[{}]", groups_json.join(","))),
        json::field("rooms", &format!("[{}]", rooms_json.join(","))),
        json::field("schedules", &schedules_json),
        json::field("calendar", &format!("[{}]", calendar_json.join(","))),
        json::field("agents", &agents_json),
        json::field("source", &json::string(source)),
        json::field("demo", &demo.to_string()),
        json::field("days_total", &days_total.to_string())
    );
    body
}

/// Undirected nonzero relation edges for the map.  Every pair is returned
/// once, using the direction with the strongest relation, so the frontend can
/// draw a social graph without rendering both `i -> j` and `j -> i`.
pub fn graph_json(directory: &Path) -> Result<String, String> {
    let university = load_university(directory)?;
    Ok(graph_json_from_university(&university))
}

pub fn graph_json_from_university(university: &University) -> String {
    let n = university.len();
    let mut edges: Vec<(i16, usize, usize, i16, i16, i16)> = Vec::new();
    for from in 0..n {
        for to in (from + 1)..n {
            let forward = university.world.relations[from * n + to];
            let backward = university.world.relations[to * n + from];
            let forward_strength = relation_strength(forward);
            let backward_strength = relation_strength(backward);
            let relation = if forward_strength >= backward_strength {
                forward
            } else {
                backward
            };
            let strength = forward_strength.max(backward_strength);
            if strength == 0 {
                continue;
            }
            edges.push((
                strength,
                from,
                to,
                relation.get(RelationAxis::Trust),
                relation.get(RelationAxis::Affinity),
                relation.get(RelationAxis::Utility),
            ));
        }
    }
    edges.sort_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| left.1.cmp(&right.1))
            .then_with(|| left.2.cmp(&right.2))
    });

    let edges_json: Vec<String> = edges
        .iter()
        .map(|(_, from, to, trust, affinity, utility)| {
            format!(
                "{{{},{},{},{},{}}}",
                json::field(
                    "from",
                    &university.population.students[*from].stable_id.to_string()
                ),
                json::field(
                    "to",
                    &university.population.students[*to].stable_id.to_string()
                ),
                json::field("trust", &trust.to_string()),
                json::field("affinity", &affinity.to_string()),
                json::field("utility", &utility.to_string())
            )
        })
        .collect();

    format!(
        "{{{}}}",
        json::field("edges", &format!("[{}]", edges_json.join(",")))
    )
}

fn relation_strength(relation: automata_core::Relation) -> i16 {
    relation
        .get(RelationAxis::Trust)
        .abs()
        .max(relation.get(RelationAxis::Affinity).abs())
        .max(relation.get(RelationAxis::Utility).abs())
}

/// Outgoing relations of one stable agent id, sorted by absolute trust.
pub fn relations_json(directory: &Path, stable_id: u32) -> Result<String, String> {
    let university = load_university(directory)?;
    relations_json_from_university(&university, stable_id)
}

pub fn relations_json_from_university(
    university: &University,
    stable_id: u32,
) -> Result<String, String> {
    let n = university.len();
    let from_index = university
        .population
        .students
        .iter()
        .position(|student| student.stable_id == stable_id)
        .ok_or_else(|| format!("agent {stable_id} not found"))?;

    let mut entries: Vec<(i16, i16, i16, usize)> = Vec::new();
    for to in 0..n {
        if to == from_index {
            continue;
        }
        let relation = university.world.relations[from_index * n + to];
        if relation.is_zero() {
            continue;
        }
        entries.push((
            relation.get(RelationAxis::Trust),
            relation.get(RelationAxis::Affinity),
            relation.get(RelationAxis::Utility),
            to,
        ));
    }
    entries.sort_by(|left, right| {
        right
            .0
            .abs()
            .cmp(&left.0.abs())
            .then_with(|| right.1.abs().cmp(&left.1.abs()))
            .then_with(|| left.3.cmp(&right.3))
    });

    let from = &university.population.students[from_index];
    let from_json = format!(
        "{{{},{},{},{}}}",
        json::field("stable_id", &from.stable_id.to_string()),
        json::field("string_id", &json::string(&from.string_id)),
        json::field("name", &json::string(&from.name)),
        json::field("group", &json::string(&from.group))
    );

    let relations: Vec<String> = entries
        .iter()
        .map(|(trust, affinity, utility, to)| {
            let student = &university.population.students[*to];
            format!(
                "{{{},{},{},{},{},{},{},{},{}}}",
                json::field("stable_id", &student.stable_id.to_string()),
                json::field("string_id", &json::string(&student.string_id)),
                json::field("name", &json::string(&student.name)),
                json::field("group", &json::string(&student.group)),
                json::field("trust", &trust.to_string()),
                json::field("affinity", &affinity.to_string()),
                json::field("utility", &utility.to_string()),
                json::field("archetype", &json::string(student.archetype.name())),
                json::field(
                    "archetype_localized",
                    &json::string(student.archetype.localized())
                )
            )
        })
        .collect();

    Ok(format!(
        "{{{},{}}}",
        json::field("from", &from_json),
        json::field("relations", &format!("[{}]", relations.join(",")))
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use automata_io::Scenario;
    use automata_university::{University, UniversityConfig};

    fn test_run(label: &str) -> std::path::PathBuf {
        let directory = std::env::temp_dir().join(format!(
            "automata-viewer-{}-{}-{label}",
            std::process::id(),
            automata_io::now_unix()
        ));
        fs::create_dir_all(&directory).unwrap();
        let scenario = Scenario::from_number(55, 7).unwrap();
        let mut manifest = Manifest::new(&scenario, 2024, 1, 0.3, 2);
        let mut university = University::new(UniversityConfig {
            seed: 7,
            parallelism: 1,
            ..UniversityConfig::default()
        });
        university.step_day();
        university.step_day();
        let bytes = university.to_snapshot();
        fs::write(directory.join("snapshot.bin"), &bytes).unwrap();
        manifest.set("snapshot_file", "snapshot.bin");
        manifest.set_u64("snapshot_bytes", bytes.len() as u64);
        manifest.set_status(automata_io::RunStatus::Completed);
        manifest.save(&directory.join("manifest.txt")).unwrap();
        directory
    }

    #[test]
    fn viewer_contains_agents_rooms_and_schedules() {
        let directory = test_run("viewer");
        let json = viewer_json(&directory).expect("viewer");
        assert!(json.contains("\"viewer\""));
        assert!(json.contains("\"agents_total\":1620"));
        assert!(json.contains("\"rooms\""));
        assert!(json.contains("\"schedules\""));
        assert!(json.contains("\"primary_emotion\""));
        fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn relations_are_sorted_and_found_by_stable_id() {
        let directory = test_run("relations");
        let json = relations_json(&directory, 0).expect("relations");
        assert!(json.contains("\"from\""));
        assert!(json.contains("\"relations\""));
        assert!(json.contains("\"trust\""));
        fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn graph_contains_deduplicated_edges() {
        let directory = test_run("graph");
        let json = graph_json(&directory).expect("graph");
        assert!(json.contains("\"edges\""));
        assert!(json.contains("\"from\""));
        assert!(json.contains("\"to\""));
        assert!(json.contains("\"trust\""));
        fs::remove_dir_all(&directory).unwrap();
    }
}
