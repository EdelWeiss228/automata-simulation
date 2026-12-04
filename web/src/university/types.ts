export interface ViewerDate {
  year: number
  month: number
  day: number
}

export interface ViewerAgent {
  index: number
  stable_id: number
  string_id: string
  name: string
  group: string
  faculty: string
  direction: string | null
  course_year: number
  degree: 'Bachelor' | 'Master'
  archetype: string
  archetype_localized: string
  sensitivity: number
  sportiness: number
  skip_tendency: number
  status: string
  emotions: number[]
  primary_emotion: string
  primary_localized: string
  primary_value: number
  relations_out: number
}

export interface ViewerRoom {
  id: string
  kind: 'Lecture' | 'Seminar' | 'Corridor' | 'Gym'
  capacity: number
}

export interface ViewerGroup {
  name: string
  faculty: string
  degree: 'Bachelor' | 'Master'
  size: number
}

export interface ViewerArchetype {
  name: string
  localized: string
  count: number
}

export interface ViewerCalendarDay {
  day: number
  year: number
  month: number
  day_of_month: number
  weekday_index: number
}

export interface ViewerState {
  format: string
  run_number: number | null
  scenario_name: string
  days_completed: number
  is_finished: boolean
  date: ViewerDate | null
  weekday: string | null
  weekday_index: number | null
  semester_index: number | null
  is_sunday: boolean
  seed: number
  start_year: number
  master_chance: number
  init_mode: string
  agents_total: number
  bachelors: number
  masters: number
  relation_edges: number
  bachelor_archetypes: ViewerArchetype[]
  master_archetypes: ViewerArchetype[]
  groups: ViewerGroup[]
  rooms: ViewerRoom[]
  schedules: Record<string, (string | null)[][]>
  calendar: ViewerCalendarDay[]
  source: 'run' | 'demo' | 'history'
  demo: boolean
  days_total: number
  agents: ViewerAgent[]
}

export interface SessionInfo {
  id: string
  kind: 'demo' | 'history'
  label: string
  run_number: number | null
  scenario_name: string
  day: number
  days_total: number
  demo: boolean
  date: ViewerDate | null
  agents_total: number
  created_unix: number
  history: boolean
}

export interface DemoSummary {
  seed: number
  start_year: number
  days: number
  days_total: number
  master_chance: number
  bachelor_total: number
  master_total: number
  bachelors: number
  masters: number
  agents_total: number
  bachelor_group_size: number
  master_group_size: number
  relation_mode: string
  emotion_init: string
  estimated_relation_bytes: number
  label: string | null
  warnings: string[]
  bachelor_counts: { name: string; count: number }[] | null
  master_counts: { name: string; count: number }[] | null
  demo: boolean
}

export interface TraceRoom {
  room: string
  /** `[seat index, stable agent id]` pairs recorded by the simulation. */
  seats: [number, number][]
}

export interface TraceContact {
  from: number
  to: number
  outcome: 'success' | 'refusal' | 'failure'
}

export interface TraceSlot {
  slot_id: number
  rooms: TraceRoom[]
  contacts: TraceContact[]
}

export interface DayTrace {
  day: number
  slots: TraceSlot[]
}

export interface TraceResponse {
  trace: DayTrace
}

export interface SessionResponse {
  session: SessionInfo
  request?: DemoSummary
  viewer: ViewerState
}

export interface ViewerResponse {
  viewer: ViewerState
}

export interface RelationEntry {
  stable_id: number
  string_id: string
  name: string
  group: string
  trust: number
  affinity: number
  utility: number
  archetype: string
  archetype_localized: string
}

export interface RelationsResponse {
  from: {
    stable_id: number
    string_id: string
    name: string
    group: string
  }
  relations: RelationEntry[]
}

export interface RelationEdge {
  from: number
  to: number
  trust: number
  affinity: number
  utility: number
}

export interface RelationGraphResponse {
  edges: RelationEdge[]
}

export interface ScenarioArchetype {
  name: string
  localized: string
}

export interface ScenarioEntry {
  number: number
  run_name: string
  scenario_name: string
  base_name: string
  mode: 'EMPTY' | 'MIXED' | 'RANDOM'
  bachelor_weights: number[]
  master_weights: number[]
  description: string
}

export interface ScenarioMatrix {
  archetypes: ScenarioArchetype[]
  scenarios: ScenarioEntry[]
  bachelor_total: number
  master_total: number
  default_start_year: number
  default_master_chance: number
  default_days: number
  default_checkpoint_every: number
}
