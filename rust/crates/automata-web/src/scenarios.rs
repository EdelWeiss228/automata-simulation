//! The fixed v3 scenario matrix, exposed so the web run builder can show the
//! archetype composition without duplicating it in TypeScript.

use crate::json;
use automata_io::Scenario;

/// Localized archetype names in the canonical `ArchetypeKind::ALL` order.
const ARCHETYPES: [(&str, &str); 9] = [
    ("Erudition", "Аналитик"),
    ("Enigmata", "Нонконформист"),
    ("Harmony", "Медиатор"),
    ("Hunt", "Конкурент"),
    ("Elation", "Оппортунист"),
    ("Preservation", "Протектор"),
    ("Nihility", "Деструктор"),
    ("Trailblaze", "Инноватор"),
    ("Remembrance", "Рефлектор"),
];

fn weights_json(values: &[u32; 9]) -> String {
    let items: Vec<String> = values.iter().map(u32::to_string).collect();
    format!("[{}]", items.join(","))
}

/// JSON for `GET /api/scenarios`.
///
/// The seed does not affect the matrix, so a placeholder is used when building
/// the scenario descriptors.
pub fn scenarios_json() -> String {
    let archetypes: Vec<String> = ARCHETYPES
        .iter()
        .map(|(name, localized)| {
            format!(
                "{{{},{}}}",
                json::field("name", &json::string(name)),
                json::field("localized", &json::string(localized))
            )
        })
        .collect();

    let scenarios: Vec<String> = Scenario::all(0)
        .into_iter()
        .map(|scenario| {
            format!(
                "{{{},{},{},{},{},{},{},{}}}",
                json::field("number", &scenario.number().to_string()),
                json::field("run_name", &json::string(&scenario.run_name())),
                json::field("scenario_name", &json::string(&scenario.scenario_name())),
                json::field("base_name", &json::string(scenario.base_name())),
                json::field("mode", &json::string(scenario.mode().key())),
                json::field(
                    "bachelor_weights",
                    &weights_json(&scenario.bachelor_weights())
                ),
                json::field(
                    "master_weights",
                    &weights_json(&scenario.master_weights())
                ),
                json::field(
                    "description",
                    &json::string(&scenario.description())
                )
            )
        })
        .collect();

    format!(
        "{{{},{},{},{},{},{},{},{}}}",
        json::field("archetypes", &format!("[{}]", archetypes.join(","))),
        json::field("scenarios", &format!("[{}]", scenarios.join(","))),
        json::field("bachelor_total", "1500"),
        json::field("master_total", "120"),
        json::field("default_start_year", "2024"),
        json::field("default_master_chance", "0.3"),
        json::field("default_days", "1213"),
        json::field("default_checkpoint_every", "30")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matrix_has_all_scenarios_and_fixed_weights() {
        let body = scenarios_json();
        assert!(body.contains("\"scenario_name\":\"Run55_Erudition_EMPTY\""));
        assert!(body.contains("\"scenario_name\":\"Run108_Weighted_Random_RANDOM\""));
        assert!(body.contains("\"bachelor_total\":1500"));
        assert!(body.contains("\"master_total\":120"));
        assert!(body.contains("\"localized\":\"Аналитик\""));
        assert_eq!(body.matches("\"number\":").count(), 54);
    }
}
