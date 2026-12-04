import type { PlacedAgent, RoomBox, SeatPoint } from './layout'
import { roomLabel } from './layout'
import type { ViewerRoom } from './types'

/// Room focus uses its own virtual canvas instead of the tiny campus cell
/// coordinates.  That keeps labels, desks and agents readable at any zoom.
export const FOCUS_VIEW = { width: 1000, height: 640 }
const MAX_RENDERED_AGENTS = 3000
const HEADER_TOP = 190

export interface FocusDesk {
  x: number
  y: number
  width: number
  height: number
}

export interface FocusBoard {
  x: number
  y: number
  width: number
  height: number
}

export interface FocusSection {
  x: number
  label: string
}

export interface FocusScene {
  width: number
  height: number
  roomId: string
  kind: ViewerRoom['kind']
  kindLabel: string
  label: string
  subtitle: string
  capacity: number
  seats: SeatPoint[]
  desks: FocusDesk[]
  board: FocusBoard | null
  lectern: FocusDesk | null
  sections: FocusSection[]
  contentTop: number
  cols: number
  radius: number
  dense: boolean
  rendered: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

const KIND_LABELS: Record<ViewerRoom['kind'], string> = {
  Lecture: 'Лекционная аудитория',
  Seminar: 'Семинарская аудитория',
  Corridor: 'Коридор · общий холл',
  Gym: 'Спортивный зал',
}

function deskScene(box: RoomBox): FocusScene {
  const capacity = Math.max(1, box.room.capacity)
  const seatCount = Math.min(capacity, MAX_RENDERED_AGENTS)
  // v2 `get_room_cols` uses six seats per row in lecture halls and seminars.
  // A desk covers two neighbouring seats, so each row has three desks.
  const seatsPerRow = 6
  const desksPerRow = seatsPerRow / 2
  const rowCount = Math.ceil(seatCount / seatsPerRow)
  const top = HEADER_TOP
  const bottom = 42
  const width = FOCUS_VIEW.width
  const height = FOCUS_VIEW.height
  const availH = height - top - bottom
  const marginX = 35
  const marginY = 30
  const rowH = (availH - marginY * 2) / Math.max(1, rowCount)
  // Keep the grid narrow enough that a desk still reads as a desk: the
  // 17-row lecture hall would otherwise become a stack of full-width bars.
  const seatStep = clamp(rowH * 3.2, 40, 96)
  const deskW = seatStep + 12
  const gridW = (seatsPerRow - 1) * seatStep + 12
  const planW = gridW + marginX * 2
  const planX = (width - planW) / 2
  const firstSeatX = planX + marginX + 6
  const firstDeskY = top + marginY
  const deskH = clamp(rowH * 0.35, 8, 24)
  const chairGap = clamp(rowH * 0.18, 6, 14)
  const desks: FocusDesk[] = []
  const seats: SeatPoint[] = []

  for (let row = 0; row < rowCount; row += 1) {
    const deskY = firstDeskY + row * rowH
    for (let col = 0; col < seatsPerRow; col += 1) {
      const index = row * seatsPerRow + col
      if (index >= seatCount) break
      seats.push({
        x: firstSeatX + col * seatStep,
        y: deskY + deskH + chairGap,
      })
    }
    for (let desk = 0; desk < desksPerRow; desk += 1) {
      const firstSeat = row * seatsPerRow + desk * 2
      if (firstSeat >= seatCount) break
      desks.push({
        x: firstSeatX + desk * 2 * seatStep - 6,
        y: deskY,
        width: deskW,
        height: deskH,
      })
    }
  }

  const boardWidth = planW * 0.55
  const lecternWidth = planW * 0.18
  return {
    width,
    height,
    roomId: box.room.id,
    kind: box.room.kind,
    kindLabel: KIND_LABELS[box.room.kind],
    label: roomLabel(box.room.id),
    subtitle: box.subtitle,
    capacity,
    seats,
    desks,
    board: {
      x: (width - boardWidth) / 2,
      y: 112,
      width: boardWidth,
      height: 22,
    },
    lectern: {
      x: (width - lecternWidth) / 2,
      y: 148,
      width: lecternWidth,
      height: 20,
    },
    sections: [],
    contentTop: top,
    cols: seatsPerRow,
    radius: clamp(seatStep * 0.09, 4, 9),
    dense: false,
    rendered: seatCount,
  }
}

function denseScene(box: RoomBox, agentCount: number): FocusScene {
  const capacity = Math.max(1, box.room.capacity)
  const count = Math.min(Math.max(agentCount, 1), MAX_RENDERED_AGENTS)
  const width = FOCUS_VIEW.width
  const height = FOCUS_VIEW.height
  const marginX = 44
  const top = 132
  const bottom = 36
  const availW = width - marginX * 2
  const availH = height - top - bottom
  const cols = clamp(
    Math.ceil(Math.sqrt((count * availW) / Math.max(1, availH))),
    8,
    92,
  )
  const rows = Math.ceil(count / cols)
  const usedCols = Math.min(cols, count)
  const stepX = availW / cols
  const stepY = availH / Math.max(1, rows)
  const offsetX = (availW - usedCols * stepX) / 2
  const offsetY = (availH - rows * stepY) / 2
  const radius = clamp(Math.min(stepX, stepY) * 0.3, 2.2, 8)
  const seats: SeatPoint[] = []

  for (let index = 0; index < count; index += 1) {
    const column = index % cols
    const row = Math.floor(index / cols)
    seats.push({
      x: marginX + offsetX + (column + 0.5) * stepX,
      y: top + offsetY + (row + 0.5) * stepY,
    })
  }

  const sections: FocusSection[] =
    box.room.kind === 'Gym'
      ? [
          { x: marginX + availW / 6, label: 'СЕКЦИЯ 1' },
          { x: marginX + availW / 2, label: 'СЕКЦИЯ 2' },
          { x: marginX + (availW * 5) / 6, label: 'СЕКЦИЯ 3' },
        ]
      : []

  return {
    width,
    height,
    roomId: box.room.id,
    kind: box.room.kind,
    kindLabel: KIND_LABELS[box.room.kind],
    label: roomLabel(box.room.id),
    subtitle: box.subtitle,
    capacity,
    seats,
    desks: [],
    board: null,
    lectern: null,
    sections,
    contentTop: top,
    cols,
    radius,
    dense: true,
    rendered: count,
  }
}

export function buildFocusScene(
  box: RoomBox,
  agentCount = box.room.capacity,
): FocusScene {
  if (
    (box.room.kind === 'Lecture' || box.room.kind === 'Seminar') &&
    box.room.capacity <= 180
  ) {
    return deskScene(box)
  }
  return denseScene(box, agentCount)
}

export function placeFocusAgents(
  scene: FocusScene,
  agents: PlacedAgent[],
): PlacedAgent[] {
  const sorted = [...agents].sort(
    (left, right) => left.seatIndex - right.seatIndex,
  )
  if (!scene.dense) {
    // The desk scene builds one chair per capacity slot, so the simulation's
    // seat index points at the real chair.
    return sorted.flatMap((item) => {
      const seat = scene.seats[item.seatIndex]
      if (!seat) return []
      return [
        {
          ...item,
          x: seat.x,
          y: seat.y,
          radius: scene.radius,
          roomId: scene.roomId,
          section: 0,
          seatIndex: item.seatIndex,
          cols: scene.cols,
        },
      ]
    })
  }
  // Large halls and the gym use a compact display grid.  The set of agents is
  // still exact; only their visual coordinates are compressed.
  return sorted.slice(0, scene.seats.length).map((item, index) => ({
    ...item,
    x: scene.seats[index].x,
    y: scene.seats[index].y,
    radius: scene.radius,
    roomId: scene.roomId,
    section: 0,
    seatIndex: index,
    cols: scene.cols,
  }))
}
