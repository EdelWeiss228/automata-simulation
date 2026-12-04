import type { PlacedAgent } from './layout'
import type { RelationEdge, TraceContact } from './types'

export type InteractionOutcome = 'success' | 'refusal' | 'failure'

export interface InteractionLine {
  key: string
  from: number
  to: number
  x1: number
  y1: number
  x2: number
  y2: number
  outcome: InteractionOutcome
  color: string
  width: number
  opacity: number
}

const OUTCOME_COLORS: Record<InteractionOutcome, string> = {
  success: '#d4a017',
  refusal: '#95a5a6',
  failure: '#ff4500',
}

/// v2 keeps the archetype temperature in the simulation config; the viewer
/// payload only carries the archetype name, so the same constants are mirrored
/// here.  Temperature controls how wide a contact group grows.
const TEMPERATURES: Record<string, number> = {
  Erudition: 0.1,
  Enigmata: 1.5,
  Harmony: 0.3,
  Hunt: 0.1,
  Elation: 3.0,
  Preservation: 0.2,
  Nihility: 1.0,
  Trailblaze: 1.2,
  Remembrance: 1.0,
}

/// Base refusal chance from the v3 archetype config.  The target of a contact
/// may refuse it; positive relations make a refusal less likely.
const REFUSAL_CHANCES: Record<string, number> = {
  Erudition: 0.2,
  Enigmata: 0.4,
  Harmony: 0.05,
  Hunt: 0.2,
  Elation: 0.5,
  Preservation: 0.1,
  Nihility: 0.8,
  Trailblaze: 0.2,
  Remembrance: 0.2,
}

const STOP = -1
const DEFAULT_TEMPERATURE = 1.0
const DEFAULT_REFUSAL = 0.3

function hash32(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle(values: number[], random: () => number): void {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    const current = values[index]
    values[index] = values[other]
    values[other] = current
  }
}

function weightedPick(
  items: number[],
  weights: number[],
  random: () => number,
): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (!Number.isFinite(total) || total <= 0) {
    return items[0] ?? STOP
  }
  let threshold = random() * total
  for (let index = 0; index < items.length; index += 1) {
    threshold -= weights[index]
    if (threshold < 0) return items[index]
  }
  return items[items.length - 1] ?? STOP
}

function pairKey(left: number, right: number): string {
  return left < right ? `${left}:${right}` : `${right}:${left}`
}

/// Mirrors `InteractionStrategy.priority_score` with the default linear
/// transforms: metrics are in [-100, 100] and each axis contributes value/10.
function priorityScore(edge: RelationEdge | undefined): number {
  if (!edge) return 0.5
  return (edge.trust + edge.affinity + edge.utility) / 10
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/// The snapshot stores the relation after all contacts, not the individual
/// outcomes.  This mirrors v2 `_interact_pair`: the target may refuse, and an
/// accepted contact is equally likely to succeed or fail.  Positive relations
/// lower the refusal chance, so the resulting colours still follow the state.
function outcomeFor(
  edge: RelationEdge | undefined,
  targetArchetype: string,
  seedKey: string,
  first: number,
  second: number,
): InteractionOutcome {
  const mean = edge ? (edge.trust + edge.affinity + edge.utility) / 3 : 0
  const base = REFUSAL_CHANCES[targetArchetype] ?? DEFAULT_REFUSAL
  const relationFactor = 2 / (1 + Math.exp(mean / 25))
  const refusalChance = clamp(base * relationFactor, 0.02, 0.95)
  const key = pairKey(first, second)
  const refusalDraw = mulberry32(hash32(`${seedKey}|refusal|${key}`))()
  if (refusalDraw < refusalChance) return 'refusal'
  const resultDraw = mulberry32(hash32(`${seedKey}|result|${key}`))()
  return resultDraw < 0.5 ? 'success' : 'failure'
}

/// Converts the contacts recorded by the simulation into map lines.  This is
/// the exact path: both endpoints and the outcome come from the replayed day,
/// not from a reconstruction over the visual seating.
export function traceInteractionLines(
  placed: PlacedAgent[],
  contacts: TraceContact[],
): InteractionLine[] {
  if (placed.length < 2 || contacts.length === 0) return []
  const byStable = new Map(placed.map((item) => [item.agent.stable_id, item]))
  const seen = new Set<string>()
  const lines: InteractionLine[] = []
  for (const contact of contacts) {
    const first = byStable.get(contact.from)
    const second = byStable.get(contact.to)
    if (!first || !second) continue
    const key = pairKey(contact.from, contact.to)
    if (seen.has(key)) continue
    seen.add(key)
    lines.push({
      key: `${contact.from}-${contact.to}`,
      from: contact.from,
      to: contact.to,
      x1: first.x,
      y1: first.y,
      x2: second.x,
      y2: second.y,
      outcome: contact.outcome,
      color: OUTCOME_COLORS[contact.outcome],
      width: 1.3,
      opacity: 0.85,
    })
  }
  return lines
}

/// Reconstructs one slot of contacts from the current seating.
///
/// This follows v2 `_interact_in_room`: occupied seats are shuffled, a seed
/// seat collects its four-way neighbours, and a temperature-softmax picks a
/// group until STOP.  Every pair in the group is a contact, so the drawn edges
/// are local by construction and no edge crosses the auditorium.  Used only
/// for snapshots without exact trace history.
export function buildInteractions(
  placed: PlacedAgent[],
  graphEdges: RelationEdge[] | null,
  seedKey: string,
): InteractionLine[] {
  if (!graphEdges || placed.length < 2) return []

  const relations = new Map<string, RelationEdge>()
  for (const edge of graphEdges) {
    relations.set(pairKey(edge.from, edge.to), edge)
  }

  const byRoom = new Map<string, PlacedAgent[]>()
  for (const item of placed) {
    const key = `${item.roomId}|${item.section}`
    const list = byRoom.get(key)
    if (list) {
      list.push(item)
    } else {
      byRoom.set(key, [item])
    }
  }

  const lines: InteractionLine[] = []
  for (const [roomKey, agents] of byRoom) {
    if (agents.length < 2) continue
    const cols = Math.max(1, agents[0].cols)
    const lastSeat = agents.reduce(
      (maximum, item) => Math.max(maximum, item.seatIndex),
      0,
    )
    const seats: (PlacedAgent | null)[] = new Array(lastSeat + 1).fill(null)
    for (const item of agents) {
      seats[item.seatIndex] = item
    }

    const random = mulberry32(hash32(`${seedKey}|${roomKey}`))
    const active = agents.map((item) => item.seatIndex)
    shuffle(active, random)

    const interacted = new Set<number>()
    const neighbours: number[] = []
    const scores: number[] = []
    const weights: number[] = []
    const group: number[] = []

    for (const seat of active) {
      if (interacted.has(seat)) continue
      const seed = seats[seat]
      if (!seed) continue

      neighbours.length = 0
      scores.length = 0
      weights.length = 0

      if (seat % cols > 0) neighbours.push(seat - 1)
      if (seat % cols < cols - 1 && seat + 1 < seats.length) {
        neighbours.push(seat + 1)
      }
      if (seat >= cols) neighbours.push(seat - cols)
      if (seat + cols < seats.length) neighbours.push(seat + cols)

      const valid: number[] = []
      for (const neighbour of neighbours) {
        const other = seats[neighbour]
        if (!other || interacted.has(neighbour)) continue
        valid.push(neighbour)
      }
      if (valid.length === 0) continue

      const temperature = Math.max(
        0.01,
        TEMPERATURES[seed.agent.archetype] ?? DEFAULT_TEMPERATURE,
      )
      let maxScore = Number.NEGATIVE_INFINITY
      for (const neighbour of valid) {
        const other = seats[neighbour]
        const score = priorityScore(
          other
            ? relations.get(pairKey(seed.agent.stable_id, other.agent.stable_id))
            : undefined,
        )
        scores.push(score)
        maxScore = Math.max(maxScore, score)
      }
      let sum = 0
      for (const score of scores) {
        const weight = Math.exp((score - maxScore) / temperature)
        weights.push(weight)
        sum += weight
      }
      // STOP with the mean weight: the natural group-size barrier from v2.
      valid.push(STOP)
      weights.push(weights.length > 0 ? sum / (weights.length) : 1)

      group.length = 0
      group.push(seat)
      while (true) {
        const chosen = weightedPick(valid, weights, random)
        if (chosen === STOP || group.includes(chosen)) break
        group.push(chosen)
      }

      for (let left = 0; left < group.length; left += 1) {
        for (let right = left + 1; right < group.length; right += 1) {
          const first = seats[group[left]]
          const second = seats[group[right]]
          if (!first || !second) continue
          const edge = relations.get(
            pairKey(first.agent.stable_id, second.agent.stable_id),
          )
          const outcome = outcomeFor(
            edge,
            second.agent.archetype,
            seedKey,
            first.agent.stable_id,
            second.agent.stable_id,
          )
          lines.push({
            key: `${first.agent.stable_id}-${second.agent.stable_id}`,
            from: first.agent.stable_id,
            to: second.agent.stable_id,
            x1: first.x,
            y1: first.y,
            x2: second.x,
            y2: second.y,
            outcome,
            color: OUTCOME_COLORS[outcome],
            width: 1.3,
            opacity: 0.85,
          })
        }
      }

      for (const member of group) interacted.add(member)
    }
  }

  return lines
}
