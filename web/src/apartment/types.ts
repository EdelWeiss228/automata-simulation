export type DayPhase = 'morning' | 'day' | 'evening' | 'night'

export type HouseholdType =
  | 'family'
  | 'couple'
  | 'single'
  | 'seniors'
  | 'students'
  | 'empty'

export type ResidentRole = 'child' | 'adult' | 'senior' | 'student'

export type ResidentZone =
  | 'home'
  | 'yard'
  | 'elevator'
  | 'stairs'
  | 'corridor'
  | 'away'

export type RelationKind = 'family' | 'neighbor' | 'friend' | 'conflict'

export interface Resident {
  id: number
  name: string
  age: number
  role: ResidentRole
  apartmentId: string
  floor: number
  emotion: string
  emotionValue: number
  satisfaction: number
  remote: boolean
  relationCount: number
}

export interface Apartment {
  id: string
  number: number
  floor: number
  index: number
  rooms: number
  area: number
  household: HouseholdType
  residents: Resident[]
  satisfaction: number
  noise: number
  conflict: boolean
  since: number
}

export interface Building {
  id: string
  name: string
  short: string
  color: string
  floors: number
  apartmentsPerFloor: number
  year: number
  entrance: string
  apartments: Apartment[]
  residents: Resident[]
}

export interface RelationLink {
  from: number
  to: number
  strength: number
  kind: RelationKind
}

export interface Complex {
  name: string
  address: string
  buildings: Building[]
  relations: RelationLink[]
}
