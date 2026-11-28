-- Read-only cohort views.
--
-- v2 (scenarios 1--54) and v3 (scenarios 55--108) share the same physical
-- tables.  Analytics connects to one of these databases, so a query can never
-- mix the two experiments even when it scans a whole table.
--
-- The seven legacy `default` runs are prototypes and are deliberately not
-- part of either cohort.  The batch runner always writes to `default`; these
-- databases contain only views and are safe to recreate.

CREATE DATABASE IF NOT EXISTS automata_v2;
CREATE DATABASE IF NOT EXISTS automata_v3;

CREATE OR REPLACE VIEW automata_v2.simulation_runs AS
SELECT *
FROM default.simulation_runs
WHERE toUInt32OrZero(extract(scenario_name, '^Run([0-9]+)')) BETWEEN 1 AND 54;

CREATE OR REPLACE VIEW automata_v2.interactions AS
SELECT * FROM default.interactions
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v2.agent_states AS
SELECT * FROM default.agent_states
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v2.agent_relations AS
SELECT * FROM default.agent_relations
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v2.agent_registry AS
SELECT * FROM default.agent_registry
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v2.run_timings AS
SELECT * FROM default.run_timings
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v2.simulation_days AS
SELECT * FROM default.simulation_days
WHERE run_id IN (SELECT run_id FROM automata_v2.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.simulation_runs AS
SELECT *
FROM default.simulation_runs
WHERE toUInt32OrZero(extract(scenario_name, '^Run([0-9]+)')) BETWEEN 55 AND 108;

CREATE OR REPLACE VIEW automata_v3.interactions AS
SELECT * FROM default.interactions
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.agent_states AS
SELECT * FROM default.agent_states
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.agent_relations AS
SELECT * FROM default.agent_relations
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.agent_registry AS
SELECT * FROM default.agent_registry
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.run_timings AS
SELECT * FROM default.run_timings
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);

CREATE OR REPLACE VIEW automata_v3.simulation_days AS
SELECT * FROM default.simulation_days
WHERE run_id IN (SELECT run_id FROM automata_v3.simulation_runs);
