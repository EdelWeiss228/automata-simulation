import { useMemo, useState } from 'react'
import { emotionColor, emotionLabel } from '../university/emotions'
import {
  apartmentsLabel,
  householdLabel,
  peopleLabel,
  roleLabel,
  roomsLabel,
} from './mock'
import {
  RELATION_META,
  ZONE_LABELS,
  elevatorFloor,
  satisfactionColor,
  satisfactionFill,
  summarizeZones,
} from './scene'
import {
  APARTMENTS_WIDTH,
  APARTMENTS_X,
  FLOOR_HEIGHT,
  SHAFT_WIDTH,
  SHAFT_X,
  buildSectionLayout,
} from './sectionLayout'
import { usePanZoom } from './usePanZoom'
import type {
  Apartment,
  Building,
  DayPhase,
  RelationLink,
  Resident,
  ResidentZone,
} from './types'

interface BuildingSectionProps {
  building: Building
  phase: DayPhase
  zones: Map<number, ResidentZone>
  relations: RelationLink[]
  showRelations: boolean
  selectedResidentId: number | null
  selectedApartmentId: string | null
  highlightFloor: number | null
  onToggleRelations: () => void
  onSelectResident: (resident: Resident | null) => void
  onSelectApartment: (apartment: Apartment | null) => void
  onOpenResident: (resident: Resident) => void
  onOpenApartment: (apartment: Apartment) => void
}

interface HoverState {
  x: number
  y: number
  resident?: Resident
  apartment?: Apartment
}

interface ResidentNode {
  resident: Resident
  x: number
  y: number
}

export default function BuildingSection({
  building,
  phase,
  zones,
  relations,
  showRelations,
  selectedResidentId,
  selectedApartmentId,
  highlightFloor,
  onToggleRelations,
  onSelectResident,
  onSelectApartment,
  onOpenResident,
  onOpenApartment,
}: BuildingSectionProps) {
  const layout = useMemo(() => buildSectionLayout(building), [building])
  const { stageRef, svgRef, viewBox, zoomPercent, zoomBy, reset, movedRef, onPointerDown, onPointerMove, onPointerUp } =
    usePanZoom(layout.width, layout.height, building.id)
  const [hover, setHover] = useState<HoverState | null>(null)

  const liftFloor = elevatorFloor(building, phase)
  const summary = useMemo(
    () => summarizeZones(building, zones),
    [building, zones],
  )

  const nodes = useMemo(() => {
    const result: ResidentNode[] = []
    const byFloor = new Map<number, Resident[]>()
    for (const resident of building.residents) {
      const list = byFloor.get(resident.floor) ?? []
      list.push(resident)
      byFloor.set(resident.floor, list)
    }

    for (const band of layout.floors) {
      for (const apartmentCell of band.apartments) {
        const home = apartmentCell.apartment.residents.filter(
          (resident) => zones.get(resident.id) === 'home',
        )
        const shown = home.slice(0, 5)
        shown.forEach((resident, index) => {
          const step = apartmentCell.width / (shown.length + 1)
          result.push({
            resident,
            x: apartmentCell.x + step * (index + 1),
            y: apartmentCell.y + apartmentCell.height - 8,
          })
        })
      }

      const corridor = (byFloor.get(band.floor) ?? []).filter(
        (resident) => zones.get(resident.id) === 'corridor',
      )
      corridor.forEach((resident, index) => {
        const step = (APARTMENTS_WIDTH - 44) / (corridor.length + 1)
        result.push({
          resident,
          x: APARTMENTS_X + 22 + step * (index + 1),
          y: band.corridorY + 4.5,
        })
      })

      const stairs = (byFloor.get(band.floor) ?? []).filter(
        (resident) => zones.get(resident.id) === 'stairs',
      )
      stairs.forEach((resident, index) => {
        result.push({
          resident,
          x: SHAFT_X + 66 + (index % 2) * 12,
          y: band.top + 18 + Math.floor(index / 2) * 12,
        })
      })
    }

    const elevatorResidents = building.residents.filter(
      (resident) => zones.get(resident.id) === 'elevator',
    )
    const liftTop = layout.floors.find((band) => band.floor === liftFloor)
    if (liftTop) {
      elevatorResidents.slice(0, 6).forEach((resident, index) => {
        result.push({
          resident,
          x: SHAFT_X + 18 + (index % 2) * 20,
          y: liftTop.top + 27 + Math.floor(index / 2) * 12,
        })
      })
    }

    return result
  }, [building, layout, liftFloor, zones])

  const positions = useMemo(() => {
    const map = new Map<number, ResidentNode>()
    for (const node of nodes) map.set(node.resident.id, node)
    return map
  }, [nodes])

  const relationLines = useMemo(() => {
    if (!showRelations) return []
    const lines: {
      key: string
      from: number
      to: number
      fromFloor: number
      toFloor: number
      x1: number
      y1: number
      x2: number
      y2: number
      color: string
      dash: string
      strength: number
    }[] = []
    const ids = new Set(building.residents.map((resident) => resident.id))
    for (const relation of relations) {
      if (!ids.has(relation.from) || !ids.has(relation.to)) continue
      const from = positions.get(relation.from)
      const to = positions.get(relation.to)
      if (!from || !to) continue
      const meta = RELATION_META[relation.kind]
      lines.push({
        key: `${relation.from}-${relation.to}`,
        from: relation.from,
        to: relation.to,
        fromFloor: from.resident.floor,
        toFloor: to.resident.floor,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        color: meta.color,
        dash: meta.dash,
        strength: relation.strength,
      })
    }
    return lines
  }, [building.residents, positions, relations, showRelations])

  const activeApartmentId =
    selectedApartmentId ??
    (selectedResidentId
      ? nodes.find((node) => node.resident.id === selectedResidentId)?.resident
          .apartmentId ?? null
      : null)

  const hoverResident = (event: React.MouseEvent, resident: Resident) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      resident,
    })
  }

  const hoverApartment = (event: React.MouseEvent, apartment: Apartment) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      apartment,
    })
  }

  const dimFloor = (floor: number) =>
    highlightFloor !== null && highlightFloor !== floor

  return (
    <div className="uni-map-pane apt-map-pane">
      <div className="uni-map-toolbar">
        <div className="uni-map-title">
          <strong>Разрез · {building.name}</strong>
          <span>
            дома: {summary.home} · общие зоны: {summary.common} · двор:{' '}
            {summary.yard} · масштаб {zoomPercent}%
          </span>
        </div>
        <div className="uni-map-tools">
          <button
            className={showRelations ? 'active' : ''}
            onClick={onToggleRelations}
            title="Показать или скрыть связи между жильцами"
          >
            Связи
          </button>
          <button onClick={() => zoomBy(0.8)} title="Приблизить">
            +
          </button>
          <button onClick={() => zoomBy(1.25)} title="Отдалить">
            −
          </button>
          <button onClick={reset} title="Вернуть масштаб 100%">
            Сброс
          </button>
        </div>
      </div>

      <div className="uni-map-stage apt-map-stage" ref={stageRef}>
        <svg
          ref={svgRef}
          className="uni-map-svg apt-section-svg"
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            onPointerUp()
            setHover(null)
          }}
          onClick={() => {
            if (movedRef.current) {
              movedRef.current = false
              return
            }
            onSelectApartment(null)
            onSelectResident(null)
          }}
          data-building={building.id}
          data-phase={phase}
        >
          <rect
            x={0}
            y={0}
            width={layout.width}
            height={layout.height}
            className="apt-paper"
          />

          <text x={APARTMENTS_X} y={28} className="apt-section-title">
            {building.name.toUpperCase()}
          </text>
          <text
            x={layout.width - 16}
            y={28}
            textAnchor="end"
            className="apt-section-meta"
          >
            {building.floors} этажей ·{' '}
            {apartmentsLabel(building.apartments.length)} ·{' '}
            {building.year} · {building.entrance}
          </text>

          <rect
            x={SHAFT_X}
            y={layout.floors[0]?.top ?? 64}
            width={SHAFT_WIDTH}
            height={building.floors * FLOOR_HEIGHT}
            rx={6}
            className="apt-shaft"
          />
          <text
            x={SHAFT_X + SHAFT_WIDTH / 2}
            y={(layout.floors[0]?.top ?? 64) - 8}
            textAnchor="middle"
            className="apt-shaft-label"
          >
            ЛИФТ / ЛЕСТНИЦА
          </text>

          {layout.floors.map((band) => (
            <g key={`shaft-${band.floor}`} className="apt-shaft-detail">
              <line
                x1={SHAFT_X + 54}
                y1={band.top}
                x2={SHAFT_X + 54}
                y2={band.top + FLOOR_HEIGHT}
                className="apt-shaft-divider"
              />
              <path
                d={`M ${SHAFT_X + 62} ${band.top + 11} L ${
                  SHAFT_X + 80
                } ${band.top + 22} L ${SHAFT_X + 62} ${
                  band.top + 33
                } L ${SHAFT_X + 80} ${band.top + 44}`}
                className="apt-stairs-line"
              />
            </g>
          ))}

          {layout.floors
            .filter((band) => band.floor === liftFloor)
            .map((band) => (
              <g key={`elevator-${band.floor}`}>
                <rect
                  x={SHAFT_X + 7}
                  y={band.top + 9}
                  width={40}
                  height={FLOOR_HEIGHT - 20}
                  rx={3}
                  className="apt-elevator"
                />
                <line
                  x1={SHAFT_X + 27}
                  y1={band.top + 12}
                  x2={SHAFT_X + 27}
                  y2={band.top + FLOOR_HEIGHT - 14}
                  className="apt-elevator-door"
                />
              </g>
            ))}

          {layout.floors.map((band) => {
            const dim = dimFloor(band.floor)
            return (
              <g key={band.floor} opacity={dim ? 0.38 : 1}>
                <rect
                  x={0}
                  y={band.top}
                  width={layout.width}
                  height={1.5}
                  className="apt-slab"
                />
                <text
                  x={13}
                  y={band.top + 27}
                  className="apt-floor-number"
                >
                  {band.floor}
                </text>
                <text
                  x={13}
                  y={band.top + 40}
                  className="apt-floor-caption"
                >
                  эт.
                </text>

                <rect
                  x={APARTMENTS_X}
                  y={band.corridorY}
                  width={APARTMENTS_WIDTH}
                  height={9}
                  className="apt-corridor"
                />
                <text
                  x={APARTMENTS_X + 6}
                  y={band.corridorY + 6.5}
                  className="apt-corridor-label"
                >
                  КОРИДОР
                </text>

                {band.apartments.map((cell) => {
                  const apartment = cell.apartment
                  const empty = apartment.household === 'empty'
                  const selected = activeApartmentId === apartment.id
                  const home = apartment.residents.filter(
                    (resident) => zones.get(resident.id) === 'home',
                  )
                  return (
                    <g
                      key={apartment.id}
                      className="apt-cell"
                      data-apartment={apartment.id}
                      data-floor={apartment.floor}
                      data-household={apartment.household}
                      onClick={(event) => {
                        event.stopPropagation()
                        if (movedRef.current) {
                          movedRef.current = false
                          return
                        }
                        onSelectApartment(apartment)
                        onSelectResident(null)
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation()
                        onOpenApartment(apartment)
                      }}
                    >
                      <rect
                        x={cell.x}
                        y={cell.y}
                        width={cell.width}
                        height={cell.height}
                        rx={5}
                        fill={
                          empty
                            ? '#111923'
                            : satisfactionFill(apartment.satisfaction)
                        }
                        stroke={
                          selected
                            ? '#58a6ff'
                            : apartment.conflict
                              ? '#f85149'
                              : '#2b3d55'
                        }
                        strokeWidth={selected ? 2.2 : apartment.conflict ? 1.4 : 1}
                        strokeDasharray={apartment.conflict ? '5 3' : undefined}
                        onMouseEnter={(event) => hoverApartment(event, apartment)}
                        onMouseMove={(event) => hoverApartment(event, apartment)}
                        onMouseLeave={() => setHover(null)}
                      />

                      {empty ? (
                        <>
                          <text
                            x={cell.x + 7}
                            y={cell.y + 14}
                            className="apt-cell-number"
                          >
                            кв. {apartment.number}
                          </text>
                          <text
                            x={cell.x + cell.width / 2}
                            y={cell.y + cell.height / 2 + 4}
                            textAnchor="middle"
                            className="apt-cell-empty"
                          >
                            свободна
                          </text>
                        </>
                      ) : (
                        <>
                          <text
                            x={cell.x + 7}
                            y={cell.y + 14}
                            className="apt-cell-number"
                          >
                            кв. {apartment.number}
                          </text>
                          <text
                            x={cell.x + cell.width - 7}
                            y={cell.y + 14}
                            textAnchor="end"
                            className="apt-cell-meta"
                          >
                            {apartment.rooms}к · {apartment.area} м²
                          </text>
                          <text
                            x={cell.x + 7}
                            y={cell.y + 26}
                            className="apt-cell-household"
                          >
                            {householdLabel(apartment.household)} ·{' '}
                            {peopleLabel(apartment.residents.length)}
                          </text>
                          {apartment.conflict && (
                            <g className="apt-conflict-badge">
                              <circle
                                cx={cell.x + cell.width - 10}
                                cy={cell.y + 25}
                                r={4.6}
                                fill="#f85149"
                              />
                              <text
                                x={cell.x + cell.width - 10}
                                y={cell.y + 27.7}
                                textAnchor="middle"
                              >
                                !
                              </text>
                            </g>
                          )}
                          <text
                            x={cell.x + cell.width - 7}
                            y={cell.y + cell.height - 4.5}
                            textAnchor="end"
                            className="apt-cell-home-count"
                          >
                            дома {home.length}/{apartment.residents.length}
                          </text>
                          <rect
                            x={cell.x + 1}
                            y={cell.y + cell.height - 2.4}
                            width={Math.max(
                              2,
                              ((cell.width - 2) * apartment.satisfaction) / 100,
                            )}
                            height={1.6}
                            rx={0.8}
                            fill={satisfactionColor(apartment.satisfaction)}
                          />
                        </>
                      )}
                    </g>
                  )
                })}
              </g>
            )
          })}

          {relationLines.map((line) => {
            const selected =
              selectedResidentId !== null &&
              (line.from === selectedResidentId || line.to === selectedResidentId)
            const onFloor =
              highlightFloor === null ||
              line.fromFloor === highlightFloor ||
              line.toFloor === highlightFloor
            return (
              <line
                key={line.key}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke={line.color}
                strokeWidth={selected ? 2.4 : 1}
                strokeDasharray={line.dash || undefined}
                opacity={
                  !onFloor ? 0.04 : selected ? 0.95 : 0.28
                }
                className="apt-relation"
                data-from={line.from}
                data-to={line.to}
              />
            )
          })}

          {nodes.map((node) => {
            const isSelected = selectedResidentId === node.resident.id
            const onFloor =
              highlightFloor === null || node.resident.floor === highlightFloor
            return (
              <circle
                key={`node-${node.resident.id}`}
                cx={node.x}
                cy={node.y}
                r={isSelected ? 5.6 : 4}
                fill={emotionColor(
                  node.resident.emotion,
                  node.resident.emotionValue,
                )}
                stroke={isSelected ? '#f1c40f' : '#0b1220'}
                strokeWidth={isSelected ? 1.8 : 0.9}
                opacity={onFloor ? 1 : 0.2}
                className="apt-resident-dot"
                data-resident={node.resident.id}
                data-zone={zones.get(node.resident.id)}
                onClick={(event) => {
                  event.stopPropagation()
                  if (movedRef.current) {
                    movedRef.current = false
                    return
                  }
                  onSelectResident(node.resident)
                  onSelectApartment(null)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  onOpenResident(node.resident)
                }}
                onMouseEnter={(event) => hoverResident(event, node.resident)}
                onMouseMove={(event) => hoverResident(event, node.resident)}
                onMouseLeave={() => setHover(null)}
              />
            )
          })}

          <line
            x1={0}
            y1={layout.height - 30}
            x2={layout.width}
            y2={layout.height - 30}
            className="apt-ground"
          />
          <text
            x={APARTMENTS_X}
            y={layout.height - 12}
            className="apt-ground-label"
          >
            ВХОД · ДВОР · ГОСТЕВАЯ ПАРКОВКА
          </text>
          <text
            x={layout.width - 16}
            y={layout.height - 12}
            textAnchor="end"
            className="apt-ground-label"
          >
            {peopleLabel(summary.yard)} во дворе · {summary.away} вне ЖК
          </text>
        </svg>

        {hover && (
          <div className="uni-tooltip apt-tooltip" style={{ left: hover.x, top: hover.y }}>
            {hover.resident && (
              <>
                <strong>{hover.resident.name}</strong>
                <span>
                  {roleLabel(hover.resident.role)} · {hover.resident.age} лет ·
                  кв. {hover.resident.apartmentId.split('-')[1]}
                </span>
                <span>
                  {building.name} · {hover.resident.floor} этаж ·{' '}
                  {ZONE_LABELS[zones.get(hover.resident.id) ?? 'home']}
                </span>
                <span>
                  Эмоция:{' '}
                  {emotionLabel(
                    hover.resident.emotion,
                    hover.resident.emotionValue,
                  )}{' '}
                  ({hover.resident.emotionValue > 0 ? '+' : ''}
                  {hover.resident.emotionValue})
                </span>
                <span>
                  Удовлетворённость {Math.round(hover.resident.satisfaction)} ·
                  связей {hover.resident.relationCount}
                </span>
              </>
            )}
            {hover.apartment && (
              <>
                <strong>
                  Квартира {hover.apartment.number} ·{' '}
                  {householdLabel(hover.apartment.household)}
                </strong>
                <span>
                  {hover.apartment.floor} этаж ·{' '}
                  {roomsLabel(hover.apartment.rooms)} ·{' '}
                  {hover.apartment.area} м²
                </span>
                <span>
                  Жильцов: {hover.apartment.residents.length} · с {hover.apartment.since} года
                </span>
                <span>
                  Удовлетворённость {Math.round(hover.apartment.satisfaction)} ·
                  шум {hover.apartment.noise}
                </span>
                {hover.apartment.conflict && (
                  <span className="apt-tooltip-alert">
                    Отмечен конфликт с соседями
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
