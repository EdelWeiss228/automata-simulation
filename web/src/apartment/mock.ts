import { EMOTION_AXES } from '../university/emotions'
import type {
  Apartment,
  Building,
  Complex,
  HouseholdType,
  RelationKind,
  RelationLink,
  Resident,
  ResidentRole,
} from './types'

interface BuildingSpec {
  id: string
  name: string
  short: string
  color: string
  floors: number
  apartmentsPerFloor: number
  year: number
  entrance: string
}

const BUILDING_SPECS: BuildingSpec[] = [
  {
    id: 'A',
    name: 'Корпус А',
    short: 'А',
    color: '#4c8bf5',
    floors: 12,
    apartmentsPerFloor: 6,
    year: 2018,
    entrance: '2 подъезда · лифт · консьерж',
  },
  {
    id: 'B',
    name: 'Корпус Б',
    short: 'Б',
    color: '#22a06b',
    floors: 10,
    apartmentsPerFloor: 6,
    year: 2021,
    entrance: '1 подъезд · два лифта · колясочная',
  },
  {
    id: 'C',
    name: 'Корпус В',
    short: 'В',
    color: '#d29922',
    floors: 8,
    apartmentsPerFloor: 4,
    year: 2024,
    entrance: '1 подъезд · лифт · кладовая',
  },
]

const FIRST_MALE = [
  'Александр',
  'Дмитрий',
  'Максим',
  'Иван',
  'Артём',
  'Михаил',
  'Даниил',
  'Егор',
  'Андрей',
  'Сергей',
  'Никита',
  'Матвей',
  'Роман',
  'Тимофей',
  'Лев',
  'Кирилл',
  'Глеб',
  'Фёдор',
]

const FIRST_FEMALE = [
  'Анна',
  'Мария',
  'София',
  'Елена',
  'Ольга',
  'Наталья',
  'Ирина',
  'Татьяна',
  'Дарья',
  'Полина',
  'Алиса',
  'Ксения',
  'Вера',
  'Екатерина',
  'Светлана',
  'Милана',
  'Арина',
  'Валентина',
]

const LAST_NAMES = [
  'Иванов',
  'Смирнов',
  'Кузнецов',
  'Попов',
  'Васильев',
  'Петров',
  'Соколов',
  'Михайлов',
  'Новиков',
  'Фёдоров',
  'Морозов',
  'Волков',
  'Алексеев',
  'Лебедев',
  'Семёнов',
  'Егоров',
  'Павлов',
  'Козлов',
  'Степанов',
  'Николаев',
  'Орлов',
  'Андреев',
  'Макаров',
  'Никитин',
]

const HOUSEHOLD_LABELS: Record<HouseholdType, string> = {
  family: 'семья с детьми',
  couple: 'пара',
  single: 'один жилец',
  seniors: 'пожилые',
  students: 'студенты',
  empty: 'свободна',
}

export function householdLabel(type: HouseholdType): string {
  return HOUSEHOLD_LABELS[type]
}

export function householdListLabel(type: HouseholdType): string {
  return type === 'empty' ? 'свободные' : HOUSEHOLD_LABELS[type]
}

const ROLE_LABELS: Record<ResidentRole, string> = {
  child: 'ребёнок',
  adult: 'взрослый',
  senior: 'пожилой',
  student: 'студент',
}

export function roleLabel(role: ResidentRole): string {
  return ROLE_LABELS[role]
}

export function peopleLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} жилец`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} жильца`
  }
  return `${count} жильцов`
}

export function apartmentsLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} квартира`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} квартиры`
  }
  return `${count} квартир`
}

export function roomsLabel(count: number): string {
  return `${count} комн.`
}

export function linksLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} связь`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} связи`
  }
  return `${count} связей`
}

export function employmentLabel(resident: Resident): string {
  if (resident.role === 'child') return 'школа / садик'
  if (resident.role === 'student') return 'учёба'
  if (resident.role === 'senior') return 'на пенсии'
  return resident.remote ? 'удалённо' : 'вне дома'
}

function hash32(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function makeRng(seed: string): () => number {
  let state = hash32(seed)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(items: T[], random: () => number): T {
  return items[Math.floor(random() * items.length)]
}

function int(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function weighted<T>(items: [T, number][], random: () => number): T {
  const total = items.reduce((sum, [, weight]) => sum + weight, 0)
  let threshold = random() * total
  for (const [item, weight] of items) {
    threshold -= weight
    if (threshold <= 0) return item
  }
  return items[items.length - 1][0]
}

function personName(
  random: () => number,
  surname: string,
  female?: boolean,
): string {
  const isFemale = female ?? random() < 0.5
  const first = isFemale
    ? pick(FIRST_FEMALE, random)
    : pick(FIRST_MALE, random)
  return `${first} ${surname}`
}

function chooseEmotion(
  random: () => number,
  satisfaction: number,
): { key: string; value: number } {
  const positive = [
    'sadness_joy',
    'fear_calm',
    'alienation_openness',
    'shame_confidence',
  ]
  const negative = [
    'anger_humility',
    'fear_calm',
    'alienation_openness',
    'disgust_acceptance',
  ]
  if (satisfaction >= 62) {
    return {
      key: pick(positive, random),
      value: int(random, 4, 28),
    }
  }
  if (satisfaction <= 40) {
    return {
      key: pick(negative, random),
      value: -int(random, 4, 28),
    }
  }
  return {
    key: pick(
      EMOTION_AXES.map((axis) => axis.key),
      random,
    ),
    value: int(random, -12, 18),
  }
}

function relationPair(left: number, right: number): string {
  return left < right ? `${left}:${right}` : `${right}:${left}`
}

function addResident(
  random: () => number,
  apartment: Apartment,
  role: ResidentRole,
  age: number,
  surname: string,
  id: number,
): Resident {
  const satisfaction = clamp(
    apartment.satisfaction + int(random, -12, 12),
    12,
    99,
  )
  const emotion = chooseEmotion(random, satisfaction)
  return {
    id,
    name: personName(random, surname),
    age,
    role,
    apartmentId: apartment.id,
    floor: apartment.floor,
    emotion: emotion.key,
    emotionValue: emotion.value,
    satisfaction,
    remote: role === 'adult' && random() < 0.28,
    relationCount: 0,
  }
}

function apartmentResidents(
  random: () => number,
  apartment: Apartment,
  household: HouseholdType,
  nextId: () => number,
): Resident[] {
  if (household === 'empty') return []
  const surname = pick(LAST_NAMES, random)
  const residents: Resident[] = []

  if (household === 'family') {
    residents.push(
      addResident(random, apartment, 'adult', int(random, 28, 48), surname, nextId()),
    )
    residents.push(
      addResident(random, apartment, 'adult', int(random, 26, 46), surname, nextId()),
    )
    const children = int(random, 1, 3)
    for (let index = 0; index < children; index += 1) {
      residents.push(
        addResident(random, apartment, 'child', int(random, 2, 17), surname, nextId()),
      )
    }
    return residents
  }

  if (household === 'couple') {
    residents.push(
      addResident(random, apartment, 'adult', int(random, 23, 45), surname, nextId()),
    )
    residents.push(
      addResident(random, apartment, 'adult', int(random, 22, 44), surname, nextId()),
    )
    return residents
  }

  if (household === 'seniors') {
    const count = int(random, 1, 2)
    for (let index = 0; index < count; index += 1) {
      residents.push(
        addResident(random, apartment, 'senior', int(random, 62, 86), surname, nextId()),
      )
    }
    return residents
  }

  if (household === 'students') {
    const count = int(random, 1, 3)
    for (let index = 0; index < count; index += 1) {
      residents.push(
        addResident(random, apartment, 'student', int(random, 18, 24), surname, nextId()),
      )
    }
    return residents
  }

  residents.push(
    addResident(random, apartment, 'adult', int(random, 22, 55), surname, nextId()),
  )
  return residents
}

function buildBuilding(spec: BuildingSpec, nextId: () => number): Building {
  const random = makeRng(`apartment:${spec.id}`)
  const apartments: Apartment[] = []

  for (let floor = 1; floor <= spec.floors; floor += 1) {
    for (let index = 0; index < spec.apartmentsPerFloor; index += 1) {
      const number = (floor - 1) * spec.apartmentsPerFloor + index + 1
      const id = `${spec.id}-${number}`
      const occupied = random() > 0.055
      const household: HouseholdType = occupied
        ? weighted(
            [
              ['family', 0.36],
              ['couple', 0.2],
              ['single', 0.19],
              ['seniors', 0.15],
              ['students', 0.1],
            ],
            random,
          )
        : 'empty'
      const rooms = occupied
        ? weighted(
            [
              [1, 0.18],
              [2, 0.46],
              [3, 0.3],
              [4, 0.06],
            ],
            random,
          )
        : weighted(
            [
              [1, 0.3],
              [2, 0.5],
              [3, 0.2],
            ],
            random,
          )
      const baseArea = { 1: 34, 2: 52, 3: 72, 4: 102 }[rooms] ?? 52
      const area = baseArea + int(random, -3, 8)
      const noise = occupied ? int(random, 8, 88) : 0
      const conflict =
        occupied && (random() < 0.06 || (noise > 76 && random() < 0.32))
      const satisfaction = occupied
        ? clamp(
            52 + random() * 42 - noise * 0.28 - (conflict ? 18 : 0),
            18,
            98,
          )
        : 0

      const apartment: Apartment = {
        id,
        number,
        floor,
        index,
        rooms,
        area,
        household,
        residents: [],
        satisfaction,
        noise,
        conflict,
        since: Math.min(2025, spec.year + int(random, 0, 6)),
      }
      apartment.residents = apartmentResidents(
        random,
        apartment,
        household,
        nextId,
      )
      apartments.push(apartment)
    }
  }

  return {
    id: spec.id,
    name: spec.name,
    short: spec.short,
    color: spec.color,
    floors: spec.floors,
    apartmentsPerFloor: spec.apartmentsPerFloor,
    year: spec.year,
    entrance: spec.entrance,
    apartments,
    residents: apartments.flatMap((apartment) => apartment.residents),
  }
}

function addLink(
  links: Map<string, RelationLink>,
  from: number,
  to: number,
  strength: number,
  kind: RelationKind,
) {
  if (from === to) return
  const key = relationPair(from, to)
  const existing = links.get(key)
  if (existing && Math.abs(existing.strength) >= Math.abs(strength)) return
  links.set(key, { from, to, strength, kind })
}

function buildRelations(buildings: Building[]): RelationLink[] {
  const links = new Map<string, RelationLink>()

  for (const building of buildings) {
    const random = makeRng(`relations:${building.id}`)

    for (const apartment of building.apartments) {
      const residents = apartment.residents
      for (let left = 0; left < residents.length; left += 1) {
        for (let right = left + 1; right < residents.length; right += 1) {
          addLink(
            links,
            residents[left].id,
            residents[right].id,
            int(random, 62, 100),
            'family',
          )
        }
      }
    }

    for (const apartment of building.apartments) {
      if (apartment.household === 'empty') continue
      const neighbor = building.apartments.find(
        (candidate) =>
          candidate.floor === apartment.floor &&
          candidate.index === apartment.index + 1,
      )
      if (!neighbor || neighbor.household === 'empty') continue
      if (random() > 0.38) continue
      const from = pick(apartment.residents, random)
      const to = pick(neighbor.residents, random)
      const strength = int(random, -55, 82)
      addLink(
        links,
        from.id,
        to.id,
        strength,
        strength < 0 ? 'conflict' : 'neighbor',
      )
    }

    const residents = building.residents
    for (const resident of residents) {
      if (random() > 0.55) continue
      const candidates = residents.filter(
        (candidate) =>
          candidate.id !== resident.id &&
          Math.abs(candidate.floor - resident.floor) <= 1,
      )
      if (candidates.length === 0) continue
      const other = pick(candidates, random)
      addLink(links, resident.id, other.id, int(random, 12, 88), 'friend')
    }

    for (const apartment of building.apartments) {
      if (!apartment.conflict) continue
      const neighbor = building.apartments.find(
        (candidate) =>
          candidate.floor === apartment.floor &&
          Math.abs(candidate.index - apartment.index) === 1 &&
          candidate.household !== 'empty',
      )
      if (!neighbor) continue
      const from = pick(apartment.residents, random)
      const to = pick(neighbor.residents, random)
      addLink(links, from.id, to.id, -int(random, 35, 88), 'conflict')
    }
  }

  const relations = [...links.values()]
  const byResident = new Map<number, RelationLink[]>()
  for (const relation of relations) {
    const from = byResident.get(relation.from) ?? []
    from.push(relation)
    byResident.set(relation.from, from)
    const to = byResident.get(relation.to) ?? []
    to.push(relation)
    byResident.set(relation.to, to)
  }
  for (const building of buildings) {
    for (const resident of building.residents) {
      const own = byResident.get(resident.id) ?? []
      resident.relationCount = own.length
    }
  }

  return relations
}

let cached: Complex | null = null

export function getComplex(): Complex {
  if (cached) return cached
  let nextResidentId = 1
  const nextId = () => {
    const id = nextResidentId
    nextResidentId += 1
    return id
  }
  const buildings = BUILDING_SPECS.map((spec) => buildBuilding(spec, nextId))
  cached = {
    name: 'ЖК «Северный парк»',
    address: 'ул. Лесная, 14 · 3 корпуса · закрытый двор',
    buildings,
    relations: buildRelations(buildings),
  }
  return cached
}
