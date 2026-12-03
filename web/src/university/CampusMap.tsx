import { useEffect, useMemo, useRef, useState } from 'react'
import { emotionColor } from './emotions'
import { buildInteractions, type InteractionLine } from './interactions'
import type { CampusLayout, PlacedAgent, Slot } from './layout'
import { roomLabel } from './layout'
import type { RelationEdge, ViewerAgent } from './types'

interface CampusMapProps {
  layout: CampusLayout
  placed: PlacedAgent[]
  selected: ViewerAgent | null
  graphEdges: RelationEdge[] | null
  showRelations: boolean
  onToggleRelations: () => void
  focusKey: string
  slot: Slot
  onSelect: (agent: ViewerAgent | null) => void
  onOpenInspector: (agent: ViewerAgent) => void
  onZoomChange: (percent: number) => void
}

interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

interface HoverState {
  x: number
  y: number
  agent: ViewerAgent
}

interface StageSize {
  width: number
  height: number
}

const ROOM_COLORS: Record<string, { fill: string; stroke: string }> = {
  Lecture: { fill: '#e3f2fd', stroke: '#2196f3' },
  Seminar: { fill: '#e8f5e9', stroke: '#4caf50' },
  Corridor: { fill: '#f5f5f5', stroke: '#cfd8dc' },
  Gym: { fill: '#fff3e0', stroke: '#ff9800' },
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function contactsLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} контакт`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} контакта`
  }
  return `${count} контактов`
}

export default function CampusMap({
  layout,
  placed,
  selected,
  graphEdges,
  showRelations,
  onToggleRelations,
  focusKey,
  slot,
  onSelect,
  onOpenInspector,
  onZoomChange,
}: CampusMapProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<{
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const movedRef = useRef(false)
  const firstFocusRef = useRef(true)
  const [stageSize, setStageSize] = useState<StageSize>({ width: 0, height: 0 })
  const [viewBox, setViewBox] = useState<ViewBox>({
    x: 0,
    y: 0,
    width: layout.width,
    height: layout.height,
  })
  const [hover, setHover] = useState<HoverState | null>(null)

  const aspect =
    stageSize.width > 0 && stageSize.height > 0
      ? stageSize.width / stageSize.height
      : layout.width / layout.height

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect || rect.width <= 0 || rect.height <= 0) return
      setStageSize({ width: rect.width, height: rect.height })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (stageSize.width === 0) return
    const height = Math.min(layout.height, layout.width / aspect)
    const width = height * aspect
    setViewBox({ x: 0, y: 0, width, height })
  }, [aspect, layout, stageSize.width])

  // Follow the action when the slot or weekday changes: centre the camera on
  // the room with the most agents.  This mirrors the way the Tkinter window
  // kept the current room in view while stepping through the day.
  useEffect(() => {
    if (stageSize.width === 0 || placed.length === 0) return
    if (firstFocusRef.current) {
      firstFocusRef.current = false
      return
    }
    const counts = new Map<string, number>()
    for (const item of placed) {
      counts.set(item.roomId, (counts.get(item.roomId) ?? 0) + 1)
    }
    let bestId = ''
    let bestCount = 0
    for (const [roomId, count] of counts) {
      const candidate = layout.byId.get(roomId)
      if (!candidate) continue
      const kind = candidate.room.kind
      const wanted =
        slot.kind === 'break'
          ? kind === 'Corridor'
          : slot.kind === 'gym'
            ? kind === 'Gym'
            : kind === 'Lecture' || kind === 'Seminar'
      if (!wanted || count <= bestCount) continue
      bestCount = count
      bestId = roomId
    }
    const box = layout.byId.get(bestId)
    if (!box) return
    const height = Math.min(layout.height, layout.width / aspect)
    const width = height * aspect
    const y = clamp(
      box.y + box.height / 2 - height * 0.45,
      0,
      Math.max(0, layout.height - height),
    )
    setViewBox({ x: 0, y, width, height })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, stageSize.width])

  useEffect(() => {
    onZoomChange(Math.round((layout.width / viewBox.width) * 100))
  }, [layout.width, onZoomChange, viewBox.width])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handler = (event: WheelEvent) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const mouseX =
        viewBox.x + ((event.clientX - rect.left) / rect.width) * viewBox.width
      const mouseY =
        viewBox.y + ((event.clientY - rect.top) / rect.height) * viewBox.height
      const factor = event.deltaY > 0 ? 1.12 : 0.89
      zoomTo(viewBox.width * factor, mouseX, mouseY)
    }
    svg.addEventListener('wheel', handler, { passive: false })
    return () => svg.removeEventListener('wheel', handler)
  }, [aspect, layout, viewBox])

  function constrain(view: ViewBox): ViewBox {
    let x = view.x
    let y = view.y
    if (view.width >= layout.width) {
      x = (layout.width - view.width) / 2
    } else {
      x = clamp(x, 0, layout.width - view.width)
    }
    if (view.height >= layout.height) {
      y = (layout.height - view.height) / 2
    } else {
      y = clamp(y, 0, layout.height - view.height)
    }
    return { x, y, width: view.width, height: view.height }
  }

  function zoomTo(nextWidth: number, anchorX: number, anchorY: number) {
    setViewBox((current) => {
      const maxWidth = Math.max(layout.height * aspect * 1.15, layout.width * 1.6)
      const width = clamp(nextWidth, layout.width * 0.1, maxWidth)
      const height = width / aspect
      const scale = width / current.width
      return constrain({
        x: anchorX - (anchorX - current.x) * scale,
        y: anchorY - (anchorY - current.y) * scale,
        width,
        height,
      })
    })
  }

  const zoomBy = (factor: number) => {
    zoomTo(
      viewBox.width * factor,
      viewBox.x + viewBox.width / 2,
      viewBox.y + viewBox.height / 2,
    )
  }

  const resetView = () => {
    const height = Math.min(layout.height, layout.width / aspect)
    const width = height * aspect
    setViewBox({ x: 0, y: 0, width, height })
  }

  const fitCampus = () => {
    const width = Math.max(layout.width, layout.height * aspect)
    const height = width / aspect
    setViewBox({
      x: (layout.width - width) / 2,
      y: (layout.height - height) / 2,
      width,
      height,
    })
  }

  const jumpTo = (targetY: number) => {
    const height = Math.min(layout.height, layout.width / aspect)
    const width = height * aspect
    setViewBox({
      x: 0,
      y: clamp(targetY - height * 0.08, 0, Math.max(0, layout.height - height)),
      width,
      height,
    })
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    movedRef.current = false
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: viewBox.x,
      originY: viewBox.y,
      moved: false,
    }
  }

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= 3) return
      drag.moved = true
      movedRef.current = true
      // Capture only after the gesture becomes a drag; capturing on
      // pointerdown would retarget clicks away from agents and rooms.
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const scaleX = viewBox.width / rect.width
    const scaleY = viewBox.height / rect.height
    setViewBox((current) =>
      constrain({
        ...current,
        x: drag.originX - dx * scaleX,
        y: drag.originY - dy * scaleY,
      }),
    )
  }

  const onPointerUp = (event?: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) movedRef.current = dragRef.current.moved
    dragRef.current = null
    if (event && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const interactionLines = useMemo(
    () =>
      showRelations ? buildInteractions(placed, graphEdges, focusKey) : [],
    [focusKey, graphEdges, placed, showRelations],
  )

  const relationLines = useMemo(() => {
    const selectedId = selected?.stable_id
    const background: InteractionLine[] = []
    const selectedLines: InteractionLine[] = []
    for (const line of interactionLines) {
      if (
        selectedId !== undefined &&
        (line.from === selectedId || line.to === selectedId)
      ) {
        selectedLines.push({ ...line, width: 2.2, opacity: 1 })
      } else {
        background.push(line)
      }
    }
    return { background, selected: selectedLines }
  }, [interactionLines, selected?.stable_id])

  const interactingIds = useMemo(
    () => new Set(interactionLines.flatMap((line) => [line.from, line.to])),
    [interactionLines],
  )

  const hoverAgent = (event: React.MouseEvent, agent: ViewerAgent) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      agent,
    })
  }

  const roomLayer = useMemo(() => {
    return (
      <g>
        <text
          x={layout.lectureBlock.x}
          y={layout.lectureBlock.y - 12}
          className="map-section-title"
        >
          ЛЕКЦИОННЫЕ АУДИТОРИИ
        </text>
        <text
          x={layout.seminarBlock.x}
          y={layout.seminarBlock.y - 12}
          className="map-section-title"
        >
          СЕМИНАРСКИЕ АУДИТОРИИ
        </text>

        {layout.boxes.map((box) => {
          const colors = ROOM_COLORS[box.room.kind] ?? ROOM_COLORS.Seminar
          const wide = box.room.kind === 'Corridor' || box.room.kind === 'Gym'
          return (
            <g key={box.room.id}>
              <rect
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                rx={4}
                fill={colors.fill}
                stroke={colors.stroke}
                strokeWidth={wide ? 2 : 1.4}
              />
              {box.desks.map((desk, index) => (
                <rect
                  key={index}
                  className="map-desk"
                  x={desk.x}
                  y={desk.y}
                  width={desk.width}
                  height={desk.height}
                  fill="#eceff1"
                  stroke="#b0bec5"
                  strokeWidth={0.8}
                />
              ))}
              <rect
                x={box.x}
                y={box.y}
                width={box.width}
                height={wide ? 30 : 24}
                rx={4}
                fill={colors.fill}
                opacity={0.95}
              />
              <text
                x={box.x + 6}
                y={box.y + (wide ? 20 : 16)}
                className={wide ? 'map-room-label wide' : 'map-room-label'}
              >
                {roomLabel(box.room.id)}
              </text>
              {wide ? null : (
                <text
                  x={box.x + box.width - 6}
                  y={box.y + 16}
                  textAnchor="end"
                  className="map-room-count"
                >
                  {box.room.capacity}
                </text>
              )}
              {box.room.kind === 'Gym' ? (
                <>
                  <line
                    x1={box.x + box.width / 3}
                    y1={box.y + 30}
                    x2={box.x + box.width / 3}
                    y2={box.y + box.height}
                    stroke="#ffb74d"
                    strokeWidth={1.2}
                    strokeDasharray="6 5"
                  />
                  <line
                    x1={box.x + (box.width * 2) / 3}
                    y1={box.y + 30}
                    x2={box.x + (box.width * 2) / 3}
                    y2={box.y + box.height}
                    stroke="#ffb74d"
                    strokeWidth={1.2}
                    strokeDasharray="6 5"
                  />
                  {['БАДМИНТОН', 'ФУТБОЛ', 'БАСКЕТБОЛ'].map((label, index) => (
                    <text
                      key={label}
                      x={box.x + (box.width / 3) * (index + 0.5)}
                      y={box.y + 46}
                      textAnchor="middle"
                      className="map-gym-section"
                    >
                      {label}
                    </text>
                  ))}
                </>
              ) : null}
            </g>
          )
        })}
      </g>
    )
  }, [layout])

  const activeRoomLayer = useMemo(() => {
    const active = new Set(placed.map((item) => item.roomId))
    return (
      <g>
        {layout.boxes
          .filter((box) => active.has(box.room.id))
          .map((box) => (
            <rect
              key={`active-${box.room.id}`}
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              rx={4}
              fill="none"
              stroke={ROOM_COLORS[box.room.kind]?.stroke ?? '#2196f3'}
              strokeWidth={2.6}
              opacity={0.9}
            />
          ))}
      </g>
    )
  }, [layout, placed])

  const agentLayer = useMemo(() => {
    return (
      <g>
        {placed.map((item) => {
          const agent = item.agent
          const isSelected = selected?.stable_id === agent.stable_id
          const hasRelation = interactingIds.has(agent.stable_id)
          return (
            <g key={agent.stable_id}>
              {isSelected && (
                <circle
                  cx={item.x}
                  cy={item.y}
                  r={item.radius + 4}
                  fill="none"
                  stroke="#f1c40f"
                  strokeWidth={2}
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={item.x}
                cy={item.y}
                r={item.radius}
                fill={emotionColor(agent.primary_emotion, agent.primary_value)}
                stroke={showRelations && hasRelation ? '#1b2631' : '#333333'}
                strokeWidth={showRelations && hasRelation ? 1.6 : 0.8}
                className="map-agent"
                data-stable-id={agent.stable_id}
                data-room={item.roomId}
                data-group={agent.group}
                onClick={(event) => {
                  event.stopPropagation()
                  if (movedRef.current) {
                    movedRef.current = false
                    return
                  }
                  onSelect(agent)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  onOpenInspector(agent)
                }}
                onMouseEnter={(event) => hoverAgent(event, agent)}
                onMouseMove={(event) => hoverAgent(event, agent)}
                onMouseLeave={() => setHover(null)}
              />
            </g>
          )
        })}
      </g>
    )
  }, [placed, selected?.stable_id, showRelations, interactingIds, onSelect, onOpenInspector])

  const corridorY = layout.corridorBox?.y ?? 0
  const gymY = layout.gymBox?.y ?? 0
  const contactCount =
    relationLines.background.length + relationLines.selected.length

  return (
    <div className="uni-map-pane">
      <div className="uni-map-toolbar">
        <div className="uni-map-title">
          <strong>Карта кампуса</strong>
          <span>
            {placed.length > 0
              ? `${placed.length} агентов · ${
                  showRelations
                    ? contactsLabel(contactCount)
                    : 'связи скрыты'
                }`
              : 'все агенты вне кампуса'}
          </span>
        </div>
        <div className="uni-map-tools">
          <button
            className={showRelations ? 'active' : ''}
            onClick={onToggleRelations}
            title="Показать или скрыть контакты текущего такта"
          >
            Связи
          </button>
          <button onClick={() => zoomBy(0.8)} title="Приблизить">
            +
          </button>
          <button onClick={() => zoomBy(1.25)} title="Отдалить">
            −
          </button>
          <button onClick={resetView} title="Вернуть масштаб 100%">
            Сброс
          </button>
        </div>
      </div>
      <div className="uni-map-jumps">
        <span>Перейти:</span>
        <button onClick={() => jumpTo(layout.lectureBlock.y)}>Лекции</button>
        <button onClick={() => jumpTo(corridorY)}>Холл</button>
        <button onClick={() => jumpTo(layout.seminarBlock.y)}>Семинары</button>
        <button onClick={() => jumpTo(gymY)}>Спортзал</button>
        <button onClick={fitCampus}>Весь кампус</button>
      </div>
      <div className="uni-map-stage" ref={stageRef}>
        <svg
          ref={svgRef}
          className="uni-map-svg"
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
            onSelect(null)
          }}
        >
          <rect
            x={0}
            y={0}
            width={layout.width}
            height={layout.height}
            fill="#ffffff"
          />
          {roomLayer}
          {activeRoomLayer}
          {relationLines.background.map((line) => (
            <line
              key={`relation-${line.key}`}
              className="map-relation"
              data-from={line.from}
              data-to={line.to}
              data-outcome={line.outcome}
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              stroke={line.color}
              strokeWidth={line.width}
              strokeDasharray="4 3"
              opacity={line.opacity}
            />
          ))}
          {relationLines.selected.map((line) => (
            <line
              key={`selected-relation-${line.key}`}
              className="map-relation selected"
              data-from={line.from}
              data-to={line.to}
              data-outcome={line.outcome}
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              stroke={line.color}
              strokeWidth={line.width}
              strokeDasharray="5 3"
              opacity={line.opacity}
            />
          ))}
          {agentLayer}
          {placed.length === 0 && (
            <text
              x={layout.width / 2}
              y={viewBox.y + viewBox.height / 2}
              textAnchor="middle"
              className="map-empty-text"
            >
              Все агенты дома — выберите такт учебного дня
            </text>
          )}
        </svg>

        {hover && (
          <div className="uni-tooltip" style={{ left: hover.x, top: hover.y }}>
            <strong>{hover.agent.name}</strong>
            <span>{hover.agent.string_id}</span>
            <span>
              Группа: {hover.agent.group} · {hover.agent.archetype_localized}
            </span>
            <span>
              Спорт: {Math.round(hover.agent.sportiness * 100)}% · прогулы:{' '}
              {Math.round(hover.agent.skip_tendency * 100)}%
            </span>
            <span>
              Эмоция: {hover.agent.primary_localized} (
              {hover.agent.primary_value > 0 ? '+' : ''}
              {hover.agent.primary_value})
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
