-- Per-contact emotional state (v3 Rust).
--
-- The v3 runner records both participants' seven-axis emotional vectors
-- immediately after each contact's reaction.  The columns are appended to the
-- existing `interactions` table: the table's sorting key stays
-- `(run_id, day_id, slot_id, from_id)`, so no data has to be moved.
--
-- Existing v2 rows keep the default zero values.  The v3 cohort views select
-- `*`, so no view has to be recreated.

ALTER TABLE default.interactions
    ADD COLUMN IF NOT EXISTS from_sadness_joy Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_fear_calm Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_anger_humility Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_disgust_acceptance Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_habit_surprise Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_shame_confidence Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS from_alienation_openness Int8 CODEC(ZSTD(1)),

    ADD COLUMN IF NOT EXISTS to_sadness_joy Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_fear_calm Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_anger_humility Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_disgust_acceptance Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_habit_surprise Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_shame_confidence Int8 CODEC(ZSTD(1)),
    ADD COLUMN IF NOT EXISTS to_alienation_openness Int8 CODEC(ZSTD(1));
