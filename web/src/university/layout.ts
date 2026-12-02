import type { ViewerAgent, ViewerRoom } from './types'

const FACULTIES = ['П', 'Ф', 'Р', 'М', 'Эк']

const PAD = 40
const LECTURE_W = 240
const LECTURE_H = 480
const LECTURE_COLS = 4
const LECTURE_STEP = 280
const LECTURE_Y = 40
const CORRIDOR = { x: PAD, y: 3800, width: 1150, height: 600 }
const SEMINAR_W = 240
const SEMINAR_H = 240
const SEMINAR_COLS = 5
const SEMINAR_STEP = 280
const SEMINAR_Y = 4500
const GYM = { x: PAD, y: 9000, width: 1260, height: 600 }
const CAMPUS_WIDTH = 1440
const CAMPUS_HEIGHT = 9640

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
  label: string
  subtitle: string
  seats: SeatPoint[]
  desks: DeskRect[]
}

export interface CampusLayout {
  boxes: RoomBox[]
  byId: Map<string, RoomBox>
  width: number
  height: number
  lectureBlock: { x: number; y: number; width: number; height: number }
  seminarBlock: { x: number; y: number; width: number; height: number }
  corridorBox: RoomBox | null
  gymBox: RoomBox | null
  gymSections: SeatPoint[][]
}

function roomOrder(room: ViewerRoom): number[] {
  const lecture = /^Aud_(.+)_(\d{2})_L$/.exec(room.id)
  if (lecture) {
    const faculty = FACULTIES.indexOf(lecture[1])
    return [faculty < 0 ? 98 : faculty, -Number(lecture[2]), 0]
  }
  const seminar = /^Aud_(.+)_(\d{2})_(\d)_S$/.exec(room.id)
  if (seminar) {
    const faculty = FACULTIES.indexOf(seminar[1])
    return [faculty < 0 ? 98 : faculty, -Number(seminar[2]), Number(seminar[3])]
  }
  return [99, 99, 99]
}

function compareRooms(left: ViewerRoom, right: ViewerRoom): number {
  const a = roomOrder(left)
  const b = roomOrder(right)
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return left.id.localeCompare(right.id)
}

export function roomLabel(id: string): string {
  if (id === 'CORRIDOR') return 'ХОЛЛ · коридор'
  if (id === 'GYM') return 'СПОРТЗАЛ'
  const lecture = /^Aud_(.+)_(\d{2})_L$/.exec(id)
  if (lecture) return `${lecture[1]}-${lecture[2]} · лекция`
  const seminar = /^Aud_(.+)_(\d{2})_(\d)_S$/.exec(id)
  if (seminar) return `${seminar[1]}-${seminar[2]}-${seminar[3]} · семинар`
  return id
}

export function roomSubtitle(room: ViewerRoom): string {
  if (room.kind === 'Lecture') return 'лекционный поток'
  if (room.kind === 'Seminar') return 'академическая группа'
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
  const cols = wide ? GYM_COLS : 6
  const rows = Math.max(1, Math.ceil(capacity / cols))
  const marginX = 35
  const marginY = 45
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
      // The desk sits between the student and the front of the room, so the
      // dot is drawn just below it instead of hovering in front of the desk.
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
): RoomBox {
  const seats = makeSeats(room.id, room.kind, room.capacity, x, y, width, height)
  return {
    room,
    x,
    y,
    width,
    height,
    label: roomLabel(room.id),
    subtitle: roomSubtitle(room),
    seats,
    desks: makeDesks(room, seats, width),
  }
}

export function buildLayout(rooms: ViewerRoom[]): CampusLayout {
  const lectures = rooms.filter((room) => room.kind === 'Lecture').sort(compareRooms)
  const seminars = rooms.filter((room) => room.kind === 'Seminar').sort(compareRooms)
  const corridor = rooms.find((room) => room.kind === 'Corridor') ?? null
  const gym = rooms.find((room) => room.kind === 'Gym') ?? null

  const boxes: RoomBox[] = []
  lectures.forEach((room, index) => {
    boxes.push(
      makeBox(
        room,
        PAD + (index % LECTURE_COLS) * LECTURE_STEP,
        LECTURE_Y + Math.floor(index / LECTURE_COLS) * (LECTURE_H + PAD),
        LECTURE_W,
        LECTURE_H,
      ),
    )
  })

  let corridorBox: RoomBox | null = null
  if (corridor) {
    corridorBox = makeBox(
      corridor,
      CORRIDOR.x,
      CORRIDOR.y,
      CORRIDOR.width,
      CORRIDOR.height,
    )
    boxes.push(corridorBox)
  }

  seminars.forEach((room, index) => {
    boxes.push(
      makeBox(
        room,
        PAD + (index % SEMINAR_COLS) * SEMINAR_STEP,
        SEMINAR_Y + Math.floor(index / SEMINAR_COLS) * (SEMINAR_H + PAD),
        SEMINAR_W,
        SEMINAR_H,
      ),
    )
  })

  let gymBox: RoomBox | null = null
  if (gym) {
    gymBox = makeBox(gym, GYM.x, GYM.y, GYM.width, GYM.height)
    boxes.push(gymBox)
  }

  const gymSections: SeatPoint[][] = [[], [], []]
  if (gymBox) {
    gymBox.seats.forEach((seat, index) => {
      gymSections[sectionOfSeat(index)].push(seat)
    })
  }

  const lectureRows = Math.ceil(lectures.length / LECTURE_COLS)
  const seminarRows = Math.ceil(seminars.length / SEMINAR_COLS)
  const lectureBlockHeight =
    lectureRows * LECTURE_H + Math.max(0, lectureRows - 1) * PAD
  const seminarBlockHeight =
    seminarRows * SEMINAR_H + Math.max(0, seminarRows - 1) * PAD

  return {
    boxes,
    byId: new Map(boxes.map((box) => [box.room.id, box])),
    width: CAMPUS_WIDTH,
    height: CAMPUS_HEIGHT,
    lectureBlock: {
      x: PAD,
      y: LECTURE_Y,
      width: LECTURE_COLS * LECTURE_STEP - PAD,
      height: lectureBlockHeight,
    },
    seminarBlock: {
      x: PAD,
      y: SEMINAR_Y,
      width: SEMINAR_COLS * SEMINAR_STEP - PAD,
      height: seminarBlockHeight,
    },
    corridorBox,
    gymBox,
    gymSections,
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
