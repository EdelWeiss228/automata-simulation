import type { TraceRoom, ViewerAgent, ViewerRoom } from './types'

const FACULTIES = ['П', 'Ф', 'Р', 'М', 'Эк']

const PAD = 24
const LEFT_W = 58
const HEADER_H = 58
const CELL_W = 340
const CELL_H = 268
const CELL_GAP_X = 18
const CELL_GAP_Y = 14
const LECTURE_H = 148
const INNER_GAP = 8
const SEMINAR_H = CELL_H - LECTURE_H - INNER_GAP
const SEMINAR_W = (CELL_W - INNER_GAP * 2) / 3
const COMMON_H = 176
const COMMON_GAP = 14

const NODE_RADIUS = 6
const ROOM_COLS = 6
const GYM_COLS = 42
const GYM_SECTIONS = 3
const GYM_SECTION_COLS = GYM_COLS / GYM_SECTIONS

export interface SeatPoint {
  x: number
  y: number
}

export interface DeskRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RoomBox {
  room: ViewerRoom
  x: number
  y: number
  width: number
  height: number
  number: number | null
  label: string
  subtitle: string
  seats: SeatPoint[]
  desks: DeskRect[]
  faculty: string
  streamIndex: number
  streamSuffix: number
  group: number | null
  shortLabel: string
}

export interface StreamInfo {
  index: number
  suffix: number
  enrollmentYear: number
}

export interface Cohort {
  key: string
  label: string
  shortLabel: string
  degree: 'Bachelor' | 'Master'
  year: number
}

export const COHORTS: Cohort[] = [
  {
    key: 'b1',
    label: '1 курс',
    shortLabel: '1 курс',
    degree: 'Bachelor',
    year: 1,
  },
  {
    key: 'b2',
    label: '2 курс',
    shortLabel: '2 курс',
    degree: 'Bachelor',
    year: 2,
  },
  {
    key: 'b3',
    label: '3 курс',
    shortLabel: '3 курс',
    degree: 'Bachelor',
    year: 3,
  },
  {
    key: 'b4',
    label: '4 курс',
    shortLabel: '4 курс',
    degree: 'Bachelor',
    year: 4,
  },
  {
    key: 'm1',
    label: '1 курс магистратуры',
    shortLabel: '1 курс',
    degree: 'Master',
    year: 1,
  },
  {
    key: 'm2',
    label: '2 курс магистратуры',
    shortLabel: '2 курс',
    degree: 'Master',
    year: 2,
  },
]

export function cohortKey(agent: ViewerAgent): string {
  return `${agent.degree === 'Master' ? 'm' : 'b'}${agent.course_year}`
}

export interface CampusLayout {
  boxes: RoomBox[]
  byId: Map<string, RoomBox>
  width: number
  height: number
  faculties: string[]
  streams: StreamInfo[]
  corridorBox: RoomBox | null
  gymBox: RoomBox | null
  gymSections: SeatPoint[][]
  commonBlock: { x: number; y: number; width: number; height: number }
}

interface RoomIdentity {
  faculty: string
  suffix: number
  group: number | null
}

function parseRoom(id: string): RoomIdentity | null {
  const lecture = /^Aud_(.+)_(\d{2})_L$/.exec(id)
  if (lecture) {
    return {
      faculty: lecture[1],
      suffix: Number(lecture[2]),
      group: null,
    }
  }
  const seminar = /^Aud_(.+)_(\d{2})_(\d)_S$/.exec(id)
  if (seminar) {
    return {
      faculty: seminar[1],
      suffix: Number(seminar[2]),
      group: Number(seminar[3]),
    }
  }
  return null
}

/** Distance in years from the current academic year, tolerating 99→00. */
function suffixOffset(suffix: number, startYear: number | undefined): number {
  if (startYear === undefined) return 0
  const currentSuffix = ((startYear % 100) + 100) % 100
  return (currentSuffix - suffix + 100) % 100
}

/** v2 display numbering: 101+ for lectures, 201+ for seminars. */
export function roomNumber(id: string, startYear?: number): number | null {
  if (id === 'CORRIDOR' || id === 'GYM') return null
  const identity = parseRoom(id)
  if (!identity) return null
  const facultyIndex = FACULTIES.indexOf(identity.faculty)
  if (facultyIndex < 0) return null
  const offset = suffixOffset(identity.suffix, startYear ?? 2024)
  if (id.endsWith('_L')) {
    return 101 + facultyIndex * 5 + offset
  }
  const group = identity.group ?? 1
  return 201 + facultyIndex * 15 + offset * 3 + (group - 1)
}

export function roomLabel(id: string, startYear?: number): string {
  if (id === 'CORRIDOR') return 'ХОЛЛ · коридор'
  if (id === 'GYM') return 'СПОРТЗАЛ'
  const number = roomNumber(id, startYear)
  if (number === null) return id
  return id.endsWith('_L') ? `№${number} (Л)` : `№${number}`
}

export function roomSubtitle(room: ViewerRoom, startYear?: number): string {
  const identity = parseRoom(room.id)
  if (room.kind === 'Lecture') {
    if (!identity) return 'лекционный поток'
    const year =
      startYear === undefined
        ? 2000 + identity.suffix
        : startYear - suffixOffset(identity.suffix, startYear)
    return `${identity.faculty} · набор ${year} · поток`
  }
  if (room.kind === 'Seminar') {
    if (!identity) return 'академическая группа'
    return `${identity.faculty}-${identity.suffix}-${identity.group} · группа`
  }
  if (room.kind === 'Corridor') return 'перемены'
  return 'три спортивные секции'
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

function sectionOfSeat(seat: number): number {
  const column = seat % GYM_COLS
  return Math.min(
    GYM_SECTIONS - 1,
    Math.floor((column * GYM_SECTIONS) / GYM_COLS),
  )
}

/** Mirrors core/university_manager.py::get_seat_coordinates. */
function makeSeats(
  roomId: string,
  kind: ViewerRoom['kind'],
  capacity: number,
  x: number,
  y: number,
  width: number,
  height: number,
): SeatPoint[] {
  const wide = kind === 'Corridor' || kind === 'Gym'
  const cols = wide ? GYM_COLS : ROOM_COLS
  const rows = Math.max(1, Math.ceil(capacity / cols))
  const marginX = wide ? 24 : 26
  const marginY = wide ? 32 : 36
  const stepX = cols > 1 ? (width - 2 * marginX) / (cols - 1) : 0
  const stepY = rows > 1 ? (height - 2 * marginY) / (rows - 1) : 0
  const seats: SeatPoint[] = []
  for (let index = 0; index < capacity; index += 1) {
    let seatX = x + marginX + (index % cols) * stepX
    let seatY = y + marginY + Math.floor(index / cols) * stepY
    if (wide) {
      const jitterX = stepX / 3
      const jitterY = stepY / 3
      seatX += (unit(`${roomId}:${index}:x`) * 2 - 1) * jitterX
      seatY += (unit(`${roomId}:${index}:y`) * 2 - 1) * jitterY
    }
    seats.push({ x: seatX, y: seatY })
  }
  return seats
}

/** Mirrors get_desk_geometry: one long desk per two neighbouring seats. */
function makeDesks(
  room: ViewerRoom,
  seats: SeatPoint[],
  width: number,
): DeskRect[] {
  if (room.kind !== 'Lecture' && room.kind !== 'Seminar') return []
  const stepX = (width - 70) / 5
  const desks: DeskRect[] = []
  for (let index = 0; index < seats.length; index += 2) {
    const seat = seats[index]
    desks.push({
      x: seat.x - 6,
      y: seat.y - 15,
      width: stepX + 12,
      height: 8,
    })
  }
  return desks
}

function makeBox(
  room: ViewerRoom,
  x: number,
  y: number,
  width: number,
  height: number,
  identity: RoomIdentity | null,
  streamIndex: number,
  streamSuffix: number,
  startYear?: number,
): RoomBox {
  const seats = makeSeats(room.id, room.kind, room.capacity, x, y, width, height)
  const faculty = identity?.faculty ?? ''
  const group = identity?.group ?? null
  const number = roomNumber(room.id, startYear)
  return {
    room,
    x,
    y,
    width,
    height,
    number,
    label: roomLabel(room.id, startYear),
    subtitle: roomSubtitle(room, startYear),
    seats,
    desks: makeDesks(room, seats, width),
    faculty,
    streamIndex,
    streamSuffix,
    group,
    shortLabel:
      number !== null
        ? `№${number}`
        : room.kind === 'Gym'
          ? 'СПОРТЗАЛ'
          : room.kind === 'Lecture'
            ? 'ЛЕКЦИЯ'
            : room.kind === 'Seminar'
              ? 'СЕМИНАР'
              : 'ХОЛЛ',
  }
}

export function buildLayout(rooms: ViewerRoom[], startYear?: number): CampusLayout {
  const lectures = rooms.filter((room) => room.kind === 'Lecture')
  const seminars = rooms.filter((room) => room.kind === 'Seminar')
  const corridor = rooms.find((room) => room.kind === 'Corridor') ?? null
  const gym = rooms.find((room) => room.kind === 'Gym') ?? null

  const faculties = FACULTIES.filter((faculty) =>
    [...lectures, ...seminars].some(
      (room) => parseRoom(room.id)?.faculty === faculty,
    ),
  )
  const suffixes = [
    ...new Set(
      [...lectures, ...seminars]
        .map((room) => parseRoom(room.id)?.suffix)
        .filter((suffix): suffix is number => suffix !== undefined),
    ),
  ].sort((left, right) => {
    if (startYear === undefined) return right - left
    return suffixOffset(left, startYear) - suffixOffset(right, startYear)
  })
  const streams: StreamInfo[] = suffixes.map((suffix, index) => {
    const offset = suffixOffset(suffix, startYear)
    return {
      index: index + 1,
      suffix,
      enrollmentYear:
        startYear === undefined ? 2000 + suffix : startYear - offset,
    }
  })

  const gridX = PAD + LEFT_W
  const gridY = PAD + HEADER_H
  const boxes: RoomBox[] = []

  faculties.forEach((faculty, facultyIndex) => {
    suffixes.forEach((suffix, streamIndex) => {
      const cellX = gridX + facultyIndex * (CELL_W + CELL_GAP_X)
      const cellY = gridY + streamIndex * (CELL_H + CELL_GAP_Y)

      const lecture = lectures.find((room) => {
        const identity = parseRoom(room.id)
        return identity?.faculty === faculty && identity.suffix === suffix
      })
      if (lecture) {
        boxes.push(
          makeBox(
            lecture,
            cellX,
            cellY,
            CELL_W,
            LECTURE_H,
            parseRoom(lecture.id),
            streamIndex + 1,
            suffix,
            startYear,
          ),
        )
      }

      const cellSeminars = seminars
        .filter((room) => {
          const identity = parseRoom(room.id)
          return identity?.faculty === faculty && identity.suffix === suffix
        })
        .sort((left, right) => {
          const a = parseRoom(left.id)?.group ?? 0
          const b = parseRoom(right.id)?.group ?? 0
          return a - b
        })
      cellSeminars.forEach((room, index) => {
        boxes.push(
          makeBox(
            room,
            cellX + index * (SEMINAR_W + INNER_GAP),
            cellY + LECTURE_H + INNER_GAP,
            SEMINAR_W,
            SEMINAR_H,
            parseRoom(room.id),
            streamIndex + 1,
            suffix,
            startYear,
          ),
        )
      })
    })
  })

  const gridWidth =
    faculties.length * CELL_W + Math.max(0, faculties.length - 1) * CELL_GAP_X
  const gridHeight =
    suffixes.length * CELL_H + Math.max(0, suffixes.length - 1) * CELL_GAP_Y
  const commonY = gridY + gridHeight + 16
  const commonWidth = gridWidth

  let corridorBox: RoomBox | null = null
  if (corridor) {
    const width = commonWidth * 0.58
    corridorBox = makeBox(
      corridor,
      gridX,
      commonY,
      width,
      COMMON_H,
      null,
      0,
      0,
      startYear,
    )
    boxes.push(corridorBox)
  }

  let gymBox: RoomBox | null = null
  if (gym) {
    const width = commonWidth * 0.42 - COMMON_GAP
    gymBox = makeBox(
      gym,
      gridX + commonWidth * 0.58 + COMMON_GAP,
      commonY,
      width,
      COMMON_H,
      null,
      0,
      0,
      startYear,
    )
    boxes.push(gymBox)
  }

  const gymSections: SeatPoint[][] = [[], [], []]
  if (gymBox) {
    gymBox.seats.forEach((seat, index) => {
      gymSections[sectionOfSeat(index)].push(seat)
    })
  }

  const width = gridX + gridWidth + PAD
  const height = commonY + COMMON_H + PAD

  return {
    boxes,
    byId: new Map(boxes.map((box) => [box.room.id, box])),
    width,
    height,
    faculties,
    streams,
    corridorBox,
    gymBox,
    gymSections,
    commonBlock: {
      x: gridX,
      y: commonY,
      width: commonWidth,
      height: COMMON_H,
    },
  }
}

export interface PlacedAgent {
  agent: ViewerAgent
  x: number
  y: number
  radius: number
  roomId: string
  section: number
  seatIndex: number
  cols: number
}

function seatAgents(
  agents: ViewerAgent[],
  seats: SeatPoint[],
  roomId: string,
  section: number,
  cols: number,
): PlacedAgent[] {
  return agents.slice(0, seats.length).map((agent, index) => ({
    agent,
    x: seats[index].x,
    y: seats[index].y,
    radius: NODE_RADIUS,
    roomId,
    section,
    seatIndex: index,
    cols,
  }))
}

function attendsGym(agent: ViewerAgent): boolean {
  return unit(`gym:${agent.stable_id}`) < Math.min(0.95, agent.sportiness)
}

function placeGym(
  agents: ViewerAgent[],
  layout: CampusLayout,
): PlacedAgent[] {
  if (!layout.gymBox) return []
  const buckets: ViewerAgent[][] = [[], [], []]
  for (const agent of agents) {
    buckets[agent.stable_id % GYM_SECTIONS].push(agent)
  }
  return buckets.flatMap((bucket, section) =>
    seatAgents(
      bucket,
      layout.gymSections[section] ?? [],
      layout.gymBox!.room.id,
      section,
      GYM_SECTION_COLS,
    ),
  )
}

export type Slot =
  | { kind: 'pair'; pair: number }
  | { kind: 'break' }
  | { kind: 'gym' }
  | { kind: 'cleanup' }

export function placeAgents(
  layout: CampusLayout,
  groups: Map<string, ViewerAgent[]>,
  schedules: Record<string, (string | null)[][]>,
  weekday: number,
  slot: Slot,
  sunday: boolean,
): PlacedAgent[] {
  if (sunday || slot.kind === 'cleanup') return []

  const all = [...groups.values()].flat()

  if (slot.kind === 'break') {
    const box = layout.corridorBox
    if (!box) return []
    return seatAgents(all, box.seats, box.room.id, 0, GYM_COLS)
  }

  if (slot.kind === 'gym') {
    return placeGym(all.filter(attendsGym), layout)
  }

  const byRoom = new Map<string, ViewerAgent[]>()
  for (const [group, agents] of groups) {
    const room = schedules[group]?.[weekday]?.[slot.pair] ?? null
    if (!room) continue
    const list = byRoom.get(room) ?? []
    list.push(...agents)
    byRoom.set(room, list)
  }

  const placed: PlacedAgent[] = []
  const gymAgents: ViewerAgent[] = []
  for (const [roomId, agents] of byRoom) {
    if (roomId === 'GYM') {
      gymAgents.push(...agents)
      continue
    }
    const box = layout.byId.get(roomId)
    if (!box) continue
    placed.push(...seatAgents(agents, box.seats, roomId, 0, ROOM_COLS))
  }

  if (gymAgents.length > 0) {
    placed.push(...placeGym(gymAgents, layout))
  }

  return placed
}

/// Exact placement from the simulation's seat maps.  Unlike `placeAgents`,
/// this never invents a room from the schedule: only agents recorded by the
/// seating algorithm are shown, at their real seat indices.
export function placeTraceAgents(
  layout: CampusLayout,
  agents: ViewerAgent[],
  rooms: TraceRoom[],
): PlacedAgent[] {
  if (rooms.length === 0) return []
  const byStable = new Map(agents.map((agent) => [agent.stable_id, agent]))
  const placed: PlacedAgent[] = []
  for (const room of rooms) {
    const box = layout.byId.get(room.room)
    if (!box) continue
    const wide = box.room.kind === 'Corridor' || box.room.kind === 'Gym'
    for (const [seat, stableId] of room.seats) {
      const agent = byStable.get(stableId)
      const point = box.seats[seat]
      if (!agent || !point) continue
      placed.push({
        agent,
        x: point.x,
        y: point.y,
        radius: NODE_RADIUS,
        roomId: room.room,
        section: box.room.kind === 'Gym' ? sectionOfSeat(seat) : 0,
        seatIndex: seat,
        cols: wide ? GYM_COLS : ROOM_COLS,
      })
    }
  }
  return placed
}

export const SLOT_SEQUENCE: Slot[] = [
  { kind: 'pair', pair: 0 },
  { kind: 'break' },
  { kind: 'pair', pair: 1 },
  { kind: 'break' },
  { kind: 'pair', pair: 2 },
  { kind: 'break' },
  { kind: 'pair', pair: 3 },
  { kind: 'gym' },
  { kind: 'cleanup' },
]

export function slotKey(slot: Slot): string {
  if (slot.kind === 'pair') return `pair:${slot.pair}`
  return slot.kind
}

export function slotLabel(slot: Slot): string {
  if (slot.kind === 'pair') return `ПАРА ${slot.pair + 1}`
  if (slot.kind === 'break') return 'ПЕРЕМЕНА'
  if (slot.kind === 'gym') return 'СПОРТЗАЛ'
  return 'КОНЕЦ ДНЯ'
}
