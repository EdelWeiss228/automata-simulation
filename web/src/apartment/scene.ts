import { EMOTION_AXES } from '../university/emotions'
import type {
  Apartment,
  Building,
  Complex,
  DayPhase,
  HouseholdType,
  RelationKind,
  Resident,
  ResidentRole,
  ResidentZone,
} from './types'

export interface PhaseInfo {
  key: DayPhase
  label: string
  time: string
  hint: string
}

export const PHASES: PhaseInfo[] = [
  {
    key: 'morning',
    label: 'Утро',
    time: '08:00',
    hint: 'Жильцы собираются на работу и в школу, лифт работает вниз.',
  },
  {
    key: 'day',
    label: 'День',
    time: '13:00',
    hint: 'Дом почти опустел: во дворе дети и старшие, у подъездов тихо.',
  },
  {
    key: 'evening',
    label: 'Вечер',
    time: '19:00',
    hint: 'Возвращение домой: двор, лестницы и лифт оживают.',
  },
  {
    key: 'night',
    label: 'Ночь',
    time: '23:30',
    hint: 'Почти все дома, общие зоны пусты, двор спит.',
  },
]

const ZONE_WEIGHTS: Record<
  DayPhase,
  Record<ResidentRole, [ResidentZone, number][]>
> = {
  morning: {
    child: [
      ['home', 58],
      ['yard', 16],
      ['corridor', 12],
      ['stairs', 6],
      ['away', 8],
    ],
    adult: [
      ['away', 52],
      ['home', 30],
      ['elevator', 8],
      ['stairs', 6],
      ['corridor', 4],
    ],
    senior: [
      ['home', 50],
      ['yard', 26],
      ['corridor', 12],
      ['stairs', 12],
    ],
    student: [
      ['away', 55],
      ['home', 25],
      ['stairs', 10],
      ['yard', 10],
    ],
  },
  day: {
    child: [
      ['away', 40],
      ['yard', 36],
      ['home', 12],
      ['corridor', 6],
      ['stairs', 6],
    ],
    adult: [
      ['away', 72],
      ['home', 14],
      ['yard', 6],
      ['corridor', 4],
      ['stairs', 4],
    ],
    senior: [
      ['yard', 46],
      ['home', 32],
      ['corridor', 10],
      ['stairs', 6],
      ['elevator', 6],
    ],
    student: [
      ['away', 44],
      ['home', 24],
      ['yard', 18],
      ['stairs', 8],
      ['corridor', 6],
    ],
  },
  evening: {
    child: [
      ['home', 52],
      ['yard', 28],
      ['corridor', 14],
      ['stairs', 6],
    ],
    adult: [
      ['home', 46],
      ['yard', 18],
      ['corridor', 12],
      ['elevator', 12],
      ['stairs', 7],
      ['away', 5],
    ],
    senior: [
      ['home', 50],
      ['yard', 24],
      ['corridor', 10],
      ['stairs', 8],
      ['elevator', 8],
    ],
    student: [
      ['home', 36],
      ['yard', 26],
      ['corridor', 14],
      ['elevator', 10],
      ['stairs', 9],
      ['away', 5],
    ],
  },
  night: {
    child: [
      ['home', 94],
      ['corridor', 4],
      ['stairs', 2],
    ],
    adult: [
      ['home', 93],
      ['corridor', 4],
      ['stairs', 2],
      ['elevator', 1],
    ],
    senior: [
      ['home', 96],
      ['corridor', 2],
      ['stairs', 2],
    ],
    student: [
      ['home', 91],
      ['corridor', 5],
      ['stairs', 2],
      ['elevator', 2],
    ],
  },
}

function hash32(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function unit(seed: string): number {
  return hash32(seed) / 4294967296
}

function weightedZone(
  weights: [ResidentZone, number][],
  random: number,
): ResidentZone {
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
  let threshold = random * total
  for (const [zone, weight] of weights) {
    threshold -= weight
    if (threshold <= 0) return zone
  }
  return weights[weights.length - 1][0]
}

function weightsFor(
  role: ResidentRole,
  phase: DayPhase,
  remote: boolean,
): [ResidentZone, number][] {
  const base = ZONE_WEIGHTS[phase][role]
  if (!remote) return base
  // Remote workers stay at home much more often during the day.
  return base.map(([zone, weight]) => {
    if (zone === 'away' && (phase === 'day' || phase === 'morning')) {
      return [zone, weight * 0.28]
    }
    if (zone === 'home' && (phase === 'day' || phase === 'morning')) {
      return [zone, weight * 2.7]
    }
    return [zone, weight]
  })
}

export function residentZone(resident: Resident, phase: DayPhase): ResidentZone {
  const random = unit(`zone:${resident.id}:${phase}`)
  return weightedZone(weightsFor(resident.role, phase, resident.remote), random)
}

export function buildZones(
  building: Building,
  phase: DayPhase,
): Map<number, ResidentZone> {
  const zones = new Map<number, ResidentZone>()
  for (const resident of building.residents) {
    zones.set(resident.id, residentZone(resident, phase))
  }
  return zones
}

export interface ZoneSummary {
  home: number
  common: number
  yard: number
  away: number
  inBuilding: number
}

export function summarizeZones(
  building: Building,
  zones: Map<number, ResidentZone>,
): ZoneSummary {
  const summary: ZoneSummary = {
    home: 0,
    common: 0,
    yard: 0,
    away: 0,
    inBuilding: 0,
  }
  for (const resident of building.residents) {
    const zone = zones.get(resident.id) ?? 'home'
    if (zone === 'home') {
      summary.home += 1
      summary.inBuilding += 1
    } else if (zone === 'yard') {
      summary.yard += 1
    } else if (zone === 'away') {
      summary.away += 1
    } else {
      summary.common += 1
      summary.inBuilding += 1
    }
  }
  return summary
}

export function elevatorFloor(building: Building, phase: DayPhase): number {
  if (phase === 'day') return Math.max(1, Math.round(building.floors * 0.6))
  if (phase === 'night') return Math.max(1, Math.round(building.floors * 0.4))
  return 1
}

export interface BuildingStats {
  apartments: number
  occupied: number
  empty: number
  residents: number
  home: number
  common: number
  yard: number
  away: number
  inBuilding: number
  avgSatisfaction: number
  avgNoise: number
  conflicts: number
  occupancy: number
}

export function statsFor(building: Building, phase: DayPhase): BuildingStats {
  const zones = buildZones(building, phase)
  const summary = summarizeZones(building, zones)
  const occupied = building.apartments.filter(
    (apartment) => apartment.household !== 'empty',
  )
  const satisfaction = occupied.reduce(
    (sum, apartment) => sum + apartment.satisfaction,
    0,
  )
  const noise = occupied.reduce((sum, apartment) => sum + apartment.noise, 0)
  return {
    apartments: building.apartments.length,
    occupied: occupied.length,
    empty: building.apartments.length - occupied.length,
    residents: building.residents.length,
    ...summary,
    avgSatisfaction: occupied.length ? satisfaction / occupied.length : 0,
    avgNoise: occupied.length ? noise / occupied.length : 0,
    conflicts: building.apartments.filter((apartment) => apartment.conflict)
      .length,
    occupancy: building.apartments.length
      ? occupied.length / building.apartments.length
      : 0,
  }
}

export interface ComplexStats {
  buildings: number
  apartments: number
  occupied: number
  empty: number
  residents: number
  home: number
  common: number
  yard: number
  away: number
  inBuilding: number
  avgSatisfaction: number
  avgNoise: number
  conflicts: number
  occupancy: number
}

export function complexStats(complex: Complex, phase: DayPhase): ComplexStats {
  const totals: ComplexStats = {
    buildings: complex.buildings.length,
    apartments: 0,
    occupied: 0,
    empty: 0,
    residents: 0,
    home: 0,
    common: 0,
    yard: 0,
    away: 0,
    inBuilding: 0,
    avgSatisfaction: 0,
    avgNoise: 0,
    conflicts: 0,
    occupancy: 0,
  }
  let satisfaction = 0
  let noise = 0
  for (const building of complex.buildings) {
    const stats = statsFor(building, phase)
    totals.apartments += stats.apartments
    totals.occupied += stats.occupied
    totals.empty += stats.empty
    totals.residents += stats.residents
    totals.home += stats.home
    totals.common += stats.common
    totals.yard += stats.yard
    totals.away += stats.away
    totals.inBuilding += stats.inBuilding
    totals.conflicts += stats.conflicts
    satisfaction += stats.avgSatisfaction * stats.occupied
    noise += stats.avgNoise * stats.occupied
  }
  totals.avgSatisfaction = totals.occupied ? satisfaction / totals.occupied : 0
  totals.avgNoise = totals.occupied ? noise / totals.occupied : 0
  totals.occupancy = totals.apartments
    ? totals.occupied / totals.apartments
    : 0
  return totals
}

export function householdCounts(
  building: Building,
): { type: HouseholdType; count: number }[] {
  const order: HouseholdType[] = [
    'family',
    'couple',
    'single',
    'seniors',
    'students',
    'empty',
  ]
  const counts = new Map<HouseholdType, number>()
  for (const apartment of building.apartments) {
    counts.set(apartment.household, (counts.get(apartment.household) ?? 0) + 1)
  }
  return order.map((type) => ({ type, count: counts.get(type) ?? 0 }))
}

export function ageBuckets(building: Building): { label: string; count: number }[] {
  const buckets = [
    { label: '0–17', count: 0, min: 0, max: 17 },
    { label: '18–24', count: 0, min: 18, max: 24 },
    { label: '25–44', count: 0, min: 25, max: 44 },
    { label: '45–59', count: 0, min: 45, max: 59 },
    { label: '60+', count: 0, min: 60, max: 200 },
  ]
  for (const resident of building.residents) {
    const bucket = buckets.find(
      (item) => resident.age >= item.min && resident.age <= item.max,
    )
    if (bucket) bucket.count += 1
  }
  return buckets.map(({ label, count }) => ({ label, count }))
}

export function emotionCounts(
  building: Building,
): { key: string; negative: string; positive: string; count: number; positiveCount: number }[] {
  return EMOTION_AXES.map((axis) => {
    const residents = building.residents.filter(
      (resident) => resident.emotion === axis.key,
    )
    return {
      key: axis.key,
      negative: axis.negative,
      positive: axis.positive,
      count: residents.length,
      positiveCount: residents.filter((resident) => resident.emotionValue >= 0)
        .length,
    }
  })
}

export interface FloorStat {
  floor: number
  apartments: number
  occupied: number
  residents: number
  home: number
  satisfaction: number
  noise: number
  conflicts: number
}

export function floorStats(
  building: Building,
  phase: DayPhase,
): FloorStat[] {
  const zones = buildZones(building, phase)
  const rows: FloorStat[] = []
  for (let floor = building.floors; floor >= 1; floor -= 1) {
    const apartments = building.apartments.filter(
      (apartment) => apartment.floor === floor,
    )
    const occupied = apartments.filter(
      (apartment) => apartment.household !== 'empty',
    )
    const residents = apartments.flatMap((apartment) => apartment.residents)
    const satisfaction = occupied.reduce(
      (sum, apartment) => sum + apartment.satisfaction,
      0,
    )
    const noise = occupied.reduce((sum, apartment) => sum + apartment.noise, 0)
    rows.push({
      floor,
      apartments: apartments.length,
      occupied: occupied.length,
      residents: residents.length,
      home: residents.filter((resident) => zones.get(resident.id) === 'home')
        .length,
      satisfaction: occupied.length ? satisfaction / occupied.length : 0,
      noise: occupied.length ? noise / occupied.length : 0,
      conflicts: apartments.filter((apartment) => apartment.conflict).length,
    })
  }
  return rows
}

export function topConflicts(
  complex: Complex,
  limit: number,
): { apartment: Apartment; building: Building }[] {
  const rows: { apartment: Apartment; building: Building }[] = []
  for (const building of complex.buildings) {
    for (const apartment of building.apartments) {
      if (!apartment.conflict) continue
      rows.push({ apartment, building })
    }
  }
  return rows
    .sort((left, right) => right.apartment.noise - left.apartment.noise)
    .slice(0, limit)
}

export function relationCounts(
  complex: Complex,
  building: Building,
): Record<RelationKind, number> {
  const counts: Record<RelationKind, number> = {
    family: 0,
    neighbor: 0,
    friend: 0,
    conflict: 0,
  }
  const ids = new Set(building.residents.map((resident) => resident.id))
  for (const relation of complex.relations) {
    if (!ids.has(relation.from) || !ids.has(relation.to)) continue
    counts[relation.kind] += 1
  }
  return counts
}

export function satisfactionColor(value: number): string {
  const clamped = Math.min(100, Math.max(0, value))
  if (clamped >= 50) {
    const t = (clamped - 50) / 50
    const red = Math.round(210 + (63 - 210) * t)
    const green = Math.round(153 + (185 - 153) * t)
    const blue = Math.round(34 + (80 - 34) * t)
    return `rgb(${red} ${green} ${blue})`
  }
  const t = clamped / 50
  const red = Math.round(248 + (210 - 248) * t)
  const green = Math.round(81 + (153 - 81) * t)
  const blue = Math.round(73 + (34 - 73) * t)
  return `rgb(${red} ${green} ${blue})`
}

export function satisfactionFill(value: number): string {
  const clamped = Math.min(100, Math.max(0, value))
  if (clamped >= 62) return '#16351f'
  if (clamped >= 46) return '#2c2b18'
  return '#361b1b'
}

export const RELATION_META: Record<
  RelationKind,
  { label: string; color: string; dash: string }
> = {
  family: { label: 'Семья', color: '#58a6ff', dash: '' },
  neighbor: { label: 'Соседи', color: '#3fb950', dash: '5 3' },
  friend: { label: 'Дружба', color: '#d29922', dash: '2 3' },
  conflict: { label: 'Конфликт', color: '#f85149', dash: '7 4' },
}

export const ZONE_LABELS: Record<ResidentZone, string> = {
  home: 'в квартире',
  yard: 'во дворе',
  corridor: 'в коридоре',
  elevator: 'в лифте',
  stairs: 'на лестнице',
  away: 'вне ЖК',
}
