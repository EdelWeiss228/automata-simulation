import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { EMOTION_AXES, emotionColor } from './emotions'
import type {
  RelationEntry,
  RelationsResponse,
  ViewerAgent,
  ViewerState,
} from './types'

interface AgentInspectorProps {
  viewer: ViewerState
  agent: ViewerAgent
  sourceBase: string
  onClose: () => void
}

type Tab = 'archetype' | 'emotions' | 'relations'

const TABS: { id: Tab; label: string }[] = [
  { id: 'archetype', label: 'Архетип' },
  { id: 'emotions', label: 'Эмоции' },
  { id: 'relations', label: 'Отношения' },
]

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`
}

function BipolarBar({ value, max }: { value: number; max: number }) {
  const width = Math.min(50, (Math.abs(value) / max) * 50)
  return (
    <div className="bipolar" aria-hidden>
      <span className="bipolar-center" />
      <span
        className={value >= 0 ? 'bipolar-fill positive' : 'bipolar-fill negative'}
        style={{ width: `${width}%` }}
      />
    </div>
  )
}

function RelationValue({
  label,
  value,
}: {
  label: string
  value: number
}) {
  return (
    <div className="relation-value">
      <div className="relation-value-head">
        <span>{label}</span>
        <strong className={value > 0 ? 'pos' : value < 0 ? 'neg' : ''}>
          {signed(value)}
        </strong>
      </div>
      <BipolarBar value={value} max={100} />
    </div>
  )
}

export default function AgentInspector({
  viewer,
  agent,
  sourceBase,
  onClose,
}: AgentInspectorProps) {
  const [tab, setTab] = useState<Tab>('archetype')
  const [relations, setRelations] = useState<RelationsResponse | null>(null)
  const [relationError, setRelationError] = useState('')
  const [groupFilter, setGroupFilter] = useState('all')
  const [targetId, setTargetId] = useState<number | null>(null)

  useEffect(() => {
    setTab('archetype')
    setRelations(null)
    setRelationError('')
    setGroupFilter('all')
    setTargetId(null)
  }, [agent.stable_id])

  useEffect(() => {
    if (tab !== 'relations' || relations) return
    let cancelled = false
    void (async () => {
      try {
        const data = await api<RelationsResponse>(
          `${sourceBase}/relations/${agent.stable_id}`,
        )
        if (!cancelled) {
          setRelations(data)
          const first = data.relations[0]
          setTargetId(first ? first.stable_id : null)
        }
      } catch (caught) {
        if (!cancelled) {
          setRelationError(
            caught instanceof Error ? caught.message : String(caught),
          )
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [agent.stable_id, relations, sourceBase, tab])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const groups = useMemo(() => {
    const names = new Set<string>()
    for (const relation of relations?.relations ?? []) names.add(relation.group)
    return [...names].sort((left, right) => left.localeCompare(right, 'ru'))
  }, [relations])

  const filtered = useMemo(() => {
    const list = relations?.relations ?? []
    if (groupFilter === 'all') return list
    return list.filter((relation) => relation.group === groupFilter)
  }, [groupFilter, relations])

  useEffect(() => {
    if (filtered.length === 0) {
      setTargetId(null)
      return
    }
    if (!filtered.some((relation) => relation.stable_id === targetId)) {
      setTargetId(filtered[0].stable_id)
    }
  }, [filtered, targetId])

  const target: RelationEntry | null =
    filtered.find((relation) => relation.stable_id === targetId) ??
    filtered[0] ??
    null

  const archetypeCounts =
    agent.degree === 'Bachelor'
      ? viewer.bachelor_archetypes
      : viewer.master_archetypes
  const archetypeCount =
    archetypeCounts.find((item) => item.name === agent.archetype)?.count ?? 0
  const cohortTotal =
    agent.degree === 'Bachelor' ? viewer.bachelors : viewer.masters

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="agent-modal" role="dialog" aria-modal>
        <div className="agent-modal-head">
          <div>
            <div className="agent-eyebrow">
              {agent.degree === 'Bachelor' ? 'Бакалавриат' : 'Магистратура'} ·{' '}
              {agent.group} · {agent.course_year} курс
            </div>
            <h2>{agent.name}</h2>
            <div className="agent-sub">
              <span className="mono">{agent.string_id}</span>
              <span
                className="emotion-chip"
                style={{
                  background: emotionColor(
                    agent.primary_emotion,
                    agent.primary_value,
                  ),
                }}
              >
                {agent.primary_localized} {signed(agent.primary_value)}
              </span>
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>

        <div className="agent-tabs">
          {TABS.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? 'active' : ''}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="agent-body">
          {tab === 'archetype' && (
            <div className="agent-archetype">
              <div className="agent-archetype-name">
                <span>Архетип</span>
                <strong>{agent.archetype_localized}</strong>
                <code>{agent.archetype}</code>
              </div>
              <div className="agent-facts">
                <div>
                  <span>Факультет</span>
                  <strong>
                    {agent.faculty === '—' ? 'внешний набор' : agent.faculty}
                  </strong>
                </div>
                <div>
                  <span>Группа</span>
                  <strong>{agent.group}</strong>
                </div>
                <div>
                  <span>Направление</span>
                  <strong>{agent.direction ?? '—'}</strong>
                </div>
                <div>
                  <span>Курс</span>
                  <strong>{agent.course_year}</strong>
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Чувствительность</span>
                  <strong>{agent.sensitivity.toFixed(2)}</strong>
                </div>
                <div className="metric-track">
                  <span
                    style={{ width: `${(agent.sensitivity / 3) * 100}%` }}
                  />
                </div>
                <small>шкала 0,1–3,0 · в Tkinter отображалась как 1–30</small>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Склонность к спорту</span>
                  <strong>{percent(agent.sportiness)}</strong>
                </div>
                <div className="metric-track green">
                  <span style={{ width: `${agent.sportiness * 100}%` }} />
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Вероятность прогула</span>
                  <strong>{percent(agent.skip_tendency)}</strong>
                </div>
                <div className="metric-track red">
                  <span style={{ width: `${agent.skip_tendency * 100}%` }} />
                </div>
              </div>

              <div className="agent-archetype-foot">
                <span>
                  В когорте: {archetypeCount} из {cohortTotal}
                </span>
                <span>Исходящих связей: {agent.relations_out}</span>
              </div>
            </div>
          )}

          {tab === 'emotions' && (
            <div className="agent-emotions">
              <p className="agent-note">
                Семимерный вектор после последнего дня прогона. Шкала −30…+30,
                цвет точки на карте — доминирующая ось.
              </p>
              {EMOTION_AXES.map((axis, index) => {
                const value = agent.emotions[index] ?? 0
                return (
                  <div className="emotion-row" key={axis.key}>
                    <div className="emotion-row-head">
                      <span className="emotion-negative">
                        {axis.negative}
                      </span>
                      <span className="emotion-value">{signed(value)}</span>
                      <span className="emotion-positive">
                        {axis.positive}
                      </span>
                    </div>
                    <BipolarBar value={value} max={30} />
                  </div>
                )
              })}
            </div>
          )}

          {tab === 'relations' && (
            <div className="agent-relations">
              <p className="agent-note">
                Исходящие реляционные функции агента: доверие, симпатия,
                выгода. Шкала −100…+100, сортировка по |trust|.
              </p>
              {relationError && (
                <div className="wizard-error">{relationError}</div>
              )}
              {!relations && !relationError && (
                <div className="agent-loading">Загрузка связей…</div>
              )}
              {relations && relations.relations.length === 0 && (
                <div className="agent-loading">
                  У агента нет ненулевых исходящих связей.
                </div>
              )}
              {relations && relations.relations.length > 0 && (
                <>
                  <div className="relation-filters">
                    <label>
                      Группа
                      <select
                        value={groupFilter}
                        onChange={(event) => setGroupFilter(event.target.value)}
                      >
                        <option value="all">Все ({relations.relations.length})</option>
                        {groups.map((group) => (
                          <option key={group} value={group}>
                            {group}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Агент
                      <select
                        value={targetId ?? ''}
                        onChange={(event) =>
                          setTargetId(Number(event.target.value))
                        }
                      >
                        {filtered.map((relation) => (
                          <option
                            key={relation.stable_id}
                            value={relation.stable_id}
                          >
                            {relation.name} · {relation.archetype_localized}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {target && (
                    <div className="relation-card">
                      <div className="relation-card-head">
                        <div>
                          <strong>{target.name}</strong>
                          <span>
                            {target.string_id} · {target.group} ·{' '}
                            {target.archetype_localized}
                          </span>
                        </div>
                        <span className="relation-count">
                          {filtered.length} связей
                        </span>
                      </div>
                      <RelationValue label="Доверие" value={target.trust} />
                      <RelationValue label="Симпатия" value={target.affinity} />
                      <RelationValue label="Выгода" value={target.utility} />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="agent-modal-foot">
          <span>
            Просмотр состояния v3. Демо и история работают без записи в
            ClickHouse, CSV и манифесты.
          </span>
          <button onClick={onClose}>Закрыть</button>
        </div>
      </div>
    </div>
  )
}
