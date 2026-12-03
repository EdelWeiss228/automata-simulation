import type { Apartment, Building } from './types'

export const SECTION_WIDTH = 1180
export const SECTION_TOP = 64
export const SECTION_BOTTOM = 38
export const FLOOR_HEIGHT = 62
export const SHAFT_X = 38
export const SHAFT_WIDTH = 86
export const APARTMENTS_X = 136
export const APARTMENTS_RIGHT = 1164
export const APARTMENTS_WIDTH = APARTMENTS_RIGHT - APARTMENTS_X

export interface ApartmentCell {
  apartment: Apartment
  x: number
  y: number
  width: number
  height: number
}

export interface FloorBand {
  floor: number
  top: number
  height: number
  apartments: ApartmentCell[]
  corridorY: number
}

export interface SectionLayout {
  width: number
  height: number
  floors: FloorBand[]
  byApartment: Map<string, ApartmentCell>
}

export function sectionHeight(floors: number): number {
  return SECTION_TOP + floors * FLOOR_HEIGHT + SECTION_BOTTOM
}

export function floorTop(floors: number, floor: number): number {
  return SECTION_TOP + (floors - floor) * FLOOR_HEIGHT
}

export function buildSectionLayout(building: Building): SectionLayout {
  const cellWidth = APARTMENTS_WIDTH / building.apartmentsPerFloor
  const bands: FloorBand[] = []
  const byApartment = new Map<string, ApartmentCell>()

  for (let floor = building.floors; floor >= 1; floor -= 1) {
    const top = floorTop(building.floors, floor)
    const apartments = building.apartments
      .filter((apartment) => apartment.floor === floor)
      .sort((left, right) => left.index - right.index)
      .map((apartment) => {
        const cell: ApartmentCell = {
          apartment,
          x: APARTMENTS_X + apartment.index * cellWidth + 3,
          y: top + 7,
          width: cellWidth - 6,
          height: FLOOR_HEIGHT - 20,
        }
        byApartment.set(apartment.id, cell)
        return cell
      })
    bands.push({
      floor,
      top,
      height: FLOOR_HEIGHT,
      apartments,
      corridorY: top + FLOOR_HEIGHT - 9,
    })
  }

  return {
    width: SECTION_WIDTH,
    height: sectionHeight(building.floors),
    floors: bands,
    byApartment,
  }
}
