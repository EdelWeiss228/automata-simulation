import { useMemo, useState } from 'react'
import { emotionColor, emotionLabel } from '../university/emotions'
import { apartmentsLabel, linksLabel, peopleLabel, roleLabel } from './mock'
import { RELATION_META, summarizeZones } from './scene'
import { usePanZoom } from './usePanZoom'
import type {
  Building,
  Complex,
  DayPhase,
  RelationLink,
  Resident,
  ResidentZone,
} from './types'

interface SitePlanProps {
  complex: Complex
  phase: DayPhase
  zonesByBuilding: Map<string, Map<number, ResidentZone>>
  relations: RelationLink[]
  showRelations: boolean
  selectedResidentId: number | null
  onToggleRelations: () => void
  onOpenBuilding: (buildingId: string) => void
  onSelectResident: (resident: Resident | null) => void
  onOpenResident: (resident: Resident) => void
}

interface HoverState {
  x: number
  y: number
  resident?: Resident
  building?: Building
}

const SITE_WIDTH = 1180
const SITE_HEIGHT = 720

const FOOTPRINTS: Record<
  string,
  { x: number; y: number; width: number; height: number }
> = {
  A: { x: 64, y: 78, width: 300, height: 238 },
  B: { x: 816, y: 78, width: 300, height: 258 },
  C: { x: 388, y: 516, width: 404, height: 136 },
}

interface Spot {
  x: number
  y: number
}

function yardSpots(): Spot[] {
  const spots: Spot[] = []
  for (let row = 0; row < 10; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      spots.push({
        x: 414 + column * 43 + (row % 2) * 8,
        y: 136 + row * 35,
      })
    }
  }
  return spots
}

const SPOTS = yardSpots()

const CARS: { x: number; y: number; color: string }[] = [
  { x: 96, y: 436, color: '#58a6ff' },
  { x: 228, y: 476, color: '#d29922' },
  { x: 162, y: 556, color: '#3fb950' },
]

export default function SitePlan({
  complex,
  phase,
  zonesByBuilding,
  relations,
  showRelations,
  selectedResidentId,
  onToggleRelations,
  onOpenBuilding,
  onSelectResident,
  onOpenResident,
}: SitePlanProps) {
  const { stageRef, svgRef, viewBox, zoomPercent, zoomBy, reset, movedRef, onPointerDown, onPointerMove, onPointerUp } =
    usePanZoom(SITE_WIDTH, SITE_HEIGHT, 'site')
  const [hover, setHover] = useState<HoverState | null>(null)

  const buildingStats = useMemo(
    () =>
      complex.buildings.map((building) => {
        const zones = zonesByBuilding.get(building.id) ?? new Map()
        return {
          building,
          zones,
          summary: summarizeZones(building, zones),
        }
      }),
    [complex.buildings, zonesByBuilding],
  )

  const yardResidents = useMemo(() => {
    const list: { resident: Resident; building: Building }[] = []
    for (const building of complex.buildings) {
      const zones = zonesByBuilding.get(building.id) ?? new Map()
      for (const resident of building.residents) {
        if (zones.get(resident.id) !== 'yard') continue
        list.push({ resident, building })
      }
    }
    return list
      .sort((left, right) => left.resident.id - right.resident.id)
      .slice(0, SPOTS.length)
      .map((item, index) => {
        const spot = SPOTS[index]
        return {
          ...item,
          x: spot.x + ((item.resident.id * 13) % 11) - 5,
          y: spot.y + ((item.resident.id * 7) % 9) - 4,
        }
      })
  }, [complex.buildings, zonesByBuilding])

  const relationLines = useMemo(() => {
    if (!showRelations) return []
    const visible = new Map(yardResidents.map((item) => [item.resident.id, item]))
    const lines: {
      key: string
      from: number
      to: number
      x1: number
      y1: number
      x2: number
      y2: number
      color: string
      dash: string
    }[] = []
    for (const relation of relations) {
      const from = visible.get(relation.from)
      const to = visible.get(relation.to)
      if (!from || !to) continue
      const meta = RELATION_META[relation.kind]
      lines.push({
        key: `${relation.from}-${relation.to}`,
        from: relation.from,
        to: relation.to,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        color: meta.color,
        dash: meta.dash,
      })
    }
    return lines
  }, [relations, showRelations, yardResidents])

  const hoverResident = (event: React.MouseEvent, resident: Resident) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      resident,
    })
  }

  const hoverBuilding = (event: React.MouseEvent, building: Building) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      building,
    })
  }

  const shortName = (letter: string) =>
    complex.buildings.find((item) => item.id === letter)?.short ?? letter

  return (
    <div className="uni-map-pane apt-map-pane">
      <div className="uni-map-toolbar">
        <div className="uni-map-title">
          <strong>Двор · ЖК «Северный парк»</strong>
          <span>
            {peopleLabel(yardResidents.length)} во дворе ·{' '}
            {showRelations
              ? linksLabel(relationLines.length)
              : 'связи скрыты'}{' '}
            · масштаб {zoomPercent}%
          </span>
        </div>
        <div className="uni-map-tools">
          <button
            className={showRelations ? 'active' : ''}
            onClick={onToggleRelations}
            title="Показать или скрыть связи между жильцами во дворе"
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

      <div className="uni-map-stage apt-map-stage apt-site-stage" ref={stageRef}>
        <svg
          ref={svgRef}
          className="uni-map-svg apt-site-svg"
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
            onSelectResident(null)
          }}
          data-phase={phase}
        >
          <rect
            x={0}
            y={0}
            width={SITE_WIDTH}
            height={SITE_HEIGHT}
            className="apt-paper"
          />

          <rect
            x={394}
            y={112}
            width={392}
            height={352}
            rx={18}
            className="apt-lawn"
          />
          <text x={414} y={134} className="apt-site-zone-label">
            ЗАКРЫТЫЙ ДВОР
          </text>

          <path
            d="M 414 112 L 414 464 M 766 112 L 766 464 M 394 300 L 786 300"
            className="apt-path"
          />
          <path
            d="M 214 316 L 214 516 L 388 516 M 966 336 L 966 516 L 792 516"
            className="apt-path"
          />
          <path
            d="M 590 464 L 590 640 L 590 700"
            className="apt-path"
          />
          <path
            d="M 474 112 L 474 60 M 706 112 L 706 60"
            className="apt-path"
          />

          {/* playground */}
          <g>
            <rect
              x={432}
              y={166}
              width={152}
              height={104}
              rx={12}
              className="apt-playground"
            />
            <text x={508} y={184} textAnchor="middle" className="apt-playground-label">
              ДЕТСКАЯ ПЛОЩАДКА
            </text>
            <path d="M 452 246 L 476 200 L 500 246 Z" className="apt-play-shape" />
            <line x1={524} y1={204} x2={524} y2={246} className="apt-play-line" />
            <line x1={548} y1={204} x2={548} y2={246} className="apt-play-line" />
            <line x1={518} y1={204} x2={554} y2={204} className="apt-play-line" />
            <rect x={556} y={238} width={20} height={12} rx={2} className="apt-play-shape" />
            <circle cx={446} cy={252} r={7} className="apt-play-shape" />
          </g>

          {/* benches */}
          {[
            [628, 190],
            [682, 250],
            [612, 358],
            [498, 398],
          ].map(([x, y]) => (
            <g key={`${x}-${y}`}>
              <rect x={x} y={y} width={34} height={7} rx={2} className="apt-bench" />
              <line x1={x + 4} y1={y + 7} x2={x + 4} y2={y + 12} className="apt-play-line" />
              <line x1={x + 30} y1={y + 7} x2={x + 30} y2={y + 12} className="apt-play-line" />
            </g>
          ))}

          {/* trees */}
          {[
            [406, 188],
            [404, 408],
            [774, 160],
            [770, 418],
            [342, 126],
            [838, 470],
            [346, 452],
            [880, 206],
          ].map(([x, y]) => (
            <g key={`tree-${x}-${y}`}>
              <line x1={x} y1={y + 8} x2={x} y2={y + 20} className="apt-tree-trunk" />
              <circle cx={x} cy={y} r={13} className="apt-tree" />
              <circle cx={x - 4} cy={y - 4} r={8} className="apt-tree-light" />
            </g>
          ))}

          {/* parking */}
          <g>
            <rect
              x={64}
              y={390}
              width={300}
              height={218}
              rx={10}
              className="apt-parking"
            />
            <text x={82} y={414} className="apt-site-zone-label">
              ГОСТЕВАЯ ПАРКОВКА
            </text>
            {[0, 1, 2, 3].map((row) =>
              [0, 1, 2, 3].map((column) => (
                <rect
                  key={`stall-${row}-${column}`}
                  x={82 + column * 66}
                  y={430 + row * 40}
                  width={52}
                  height={30}
                  rx={3}
                  className="apt-parking-stall"
                />
              )),
            )}
            {CARS.map((car) => (
              <g key={`car-${car.x}-${car.y}`}>
                <rect
                  x={car.x}
                  y={car.y}
                  width={24}
                  height={40}
                  rx={5}
                  fill={car.color}
                  opacity={0.72}
                />
                <rect
                  x={car.x + 4}
                  y={car.y + 7}
                  width={16}
                  height={10}
                  rx={2}
                  fill="#0b1220"
                  opacity={0.45}
                />
              </g>
            ))}
          </g>

          {/* gate */}
          <g>
            <rect x={556} y={678} width={68} height={10} rx={3} className="apt-gate" />
            <text x={590} y={666} textAnchor="middle" className="apt-site-zone-label">
              ВЪЕЗД
            </text>
          </g>
          <text x={590} y={704} textAnchor="middle" className="apt-site-foot">
            ул. Лесная, 14 · 3 корпуса · 164 квартиры
          </text>

          {/* compass */}
          <g transform="translate(1100 640)">
            <circle r={26} className="apt-compass" />
            <path d="M 0 -18 L 6 4 L 0 0 L -6 4 Z" className="apt-compass-arrow" />
            <text y={-32} textAnchor="middle" className="apt-compass-label">
              С
            </text>
          </g>

          {buildingStats.map(({ building, summary }) => {
            const box = FOOTPRINTS[building.id]
            if (!box) return null
            const total = building.residents.length
            const inBuilding = summary.inBuilding
            return (
              <g
                key={building.id}
                className="apt-building"
                data-building={building.id}
                onClick={(event) => {
                  event.stopPropagation()
                  if (movedRef.current) {
                    movedRef.current = false
                    return
                  }
                  onOpenBuilding(building.id)
                }}
                onMouseEnter={(event) => hoverBuilding(event, building)}
                onMouseMove={(event) => hoverBuilding(event, building)}
                onMouseLeave={() => setHover(null)}
              >
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                  rx={8}
                  fill="#121b28"
                  stroke={building.color}
                  strokeWidth={2}
                />
                {Array.from({ length: Math.min(8, building.floors) }).map(
                  (_, index) => (
                    <line
                      key={index}
                      x1={box.x + 14}
                      y1={box.y + 46 + index * 18}
                      x2={box.x + box.width - 14}
                      y2={box.y + 46 + index * 18}
                      stroke={building.color}
                      strokeWidth={0.7}
                      opacity={0.22}
                    />
                  ),
                )}
                <text x={box.x + 16} y={box.y + 30} className="apt-building-name">
                  КОРПУС {building.short}
                </text>
                <text x={box.x + 16} y={box.y + 46} className="apt-building-meta">
                  {building.floors} этажей · {building.apartments.length} кв. ·{' '}
                  {building.year}
                </text>
                <text
                  x={box.x + box.width - 16}
                  y={box.y + box.height - 18}
                  textAnchor="end"
                  className="apt-building-count"
                >
                  в доме {inBuilding} / {total}
                </text>
                <text
                  x={box.x + 16}
                  y={box.y + box.height - 18}
                  className="apt-building-count"
                >
                  двор {summary.yard} · вне {summary.away}
                </text>
              </g>
            )
          })}

          {relationLines.map((line) => {
            const selected =
              selectedResidentId !== null &&
              (line.from === selectedResidentId || line.to === selectedResidentId)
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
                opacity={selected ? 0.95 : 0.25}
                className="apt-relation"
              />
            )
          })}

          {yardResidents.map(({ resident, x, y }) => {
            const isSelected = selectedResidentId === resident.id
            return (
              <circle
                key={`yard-${resident.id}`}
                cx={x}
                cy={y}
                r={isSelected ? 5.8 : 4.2}
                fill={emotionColor(resident.emotion, resident.emotionValue)}
                stroke={isSelected ? '#f1c40f' : '#0b1220'}
                strokeWidth={isSelected ? 1.8 : 0.9}
                className="apt-resident-dot"
                data-resident={resident.id}
                onClick={(event) => {
                  event.stopPropagation()
                  if (movedRef.current) {
                    movedRef.current = false
                    return
                  }
                  onSelectResident(resident)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  onOpenResident(resident)
                }}
                onMouseEnter={(event) => hoverResident(event, resident)}
                onMouseMove={(event) => hoverResident(event, resident)}
                onMouseLeave={() => setHover(null)}
              />
            )
          })}

          {yardResidents.length === 0 && (
            <text
              x={590}
              y={636}
              textAnchor="middle"
              className="map-empty-text apt-empty-text"
            >
              Во дворе никого — смените время суток
            </text>
          )}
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
                  Корпус{' '}
                  {shortName(hover.resident.apartmentId.split('-')[0])} ·{' '}
                  {hover.resident.floor} этаж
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
            {hover.building && (
              <>
                <strong>
                  {hover.building.name} · {hover.building.year}
                </strong>
                <span>{hover.building.entrance}</span>
                <span>
                  {hover.building.floors} этажей ·{' '}
                  {apartmentsLabel(hover.building.apartments.length)} ·{' '}
                  {peopleLabel(hover.building.residents.length)}
                </span>
                <span className="apt-tooltip-link">
                  Нажмите, чтобы открыть разрез корпуса
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
