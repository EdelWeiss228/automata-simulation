import { useEffect, useMemo, useState } from 'react'
import { EMOTION_AXES, emotionColor, emotionLabel } from '../university/emotions'
import {
  employmentLabel,
  householdLabel,
  linksLabel,
  peopleLabel,
  roleLabel,
  roomsLabel,
} from './mock'
import { RELATION_META, satisfactionColor } from './scene'
import type {
  Apartment,
  Complex,
  RelationKind,
  RelationLink,
  Resident,
} from './types'

interface ApartmentInspectorProps {
  complex: Complex
  resident: Resident | null
  apartment: Apartment | null
  onClose: () => void
  onPickResident: (resident: Resident) => void
  onPickApartment: (apartment: Apartment) => void
}

type Tab = 'profile' | 'second' | 'relations'

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

export default function ApartmentInspector({
  complex,
  resident,
  apartment,
  onClose,
  onPickResident,
  onPickApartment,
}: ApartmentInspectorProps) {
  const [tab, setTab] = useState<Tab>('profile')
  const [kindFilter, setKindFilter] = useState<'all' | RelationKind>('all')

  const residentById = useMemo(() => {
    const map = new Map<number, Resident>()
    for (const building of complex.buildings) {
      for (const item of building.residents) map.set(item.id, item)
    }
    return map
  }, [complex])

  const apartmentsById = useMemo(() => {
    const map = new Map<string, Apartment>()
    for (const building of complex.buildings) {
      for (const item of building.apartments) map.set(item.id, item)
    }
    return map
  }, [complex])

  const buildingsById = useMemo(() => {
    const map = new Map<string, (typeof complex.buildings)[number]>()
    for (const building of complex.buildings) map.set(building.id, building)
    return map
  }, [complex])

  const subject = resident ?? apartment
  const subjectKey = resident
    ? `resident:${resident.id}`
    : apartment
      ? `apartment:${apartment.id}`
      : 'none'

  useEffect(() => {
    setTab('profile')
    setKindFilter('all')
  }, [subjectKey])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const ownApartment = resident
    ? apartmentsById.get(resident.apartmentId) ?? null
    : apartment
  const building = ownApartment
    ? buildingsById.get(ownApartment.id.split('-')[0]) ?? null
    : null

  const relations = useMemo(() => {
    if (!subject) return []
    const links: RelationLink[] = []
    if (resident) {
      for (const relation of complex.relations) {
        if (relation.from === resident.id || relation.to === resident.id) {
          links.push(relation)
        }
      }
    } else if (apartment) {
      const ids = new Set(apartment.residents.map((item) => item.id))
      for (const relation of complex.relations) {
        if (ids.has(relation.from) || ids.has(relation.to)) links.push(relation)
      }
    }
    return links.sort(
      (left, right) => Math.abs(right.strength) - Math.abs(left.strength),
    )
  }, [apartment, complex.relations, resident, subject])

  const filteredRelations = useMemo(() => {
    if (kindFilter === 'all') return relations
    return relations.filter((relation) => relation.kind === kindFilter)
  }, [kindFilter, relations])

  const relationKinds = useMemo(() => {
    const counts: Record<RelationKind, number> = {
      family: 0,
      neighbor: 0,
      friend: 0,
      conflict: 0,
    }
    for (const relation of relations) counts[relation.kind] += 1
    return counts
  }, [relations])

  if (!subject) return null

  const tabs: { id: Tab; label: string }[] = resident
    ? [
        { id: 'profile', label: 'Профиль' },
        { id: 'second', label: 'Эмоции' },
        { id: 'relations', label: `Связи (${relations.length})` },
      ]
    : [
        { id: 'profile', label: 'Квартира' },
        { id: 'second', label: `Жильцы (${apartment?.residents.length ?? 0})` },
        { id: 'relations', label: `Связи (${relations.length})` },
      ]

  const emotionAxis = resident
    ? EMOTION_AXES.find((axis) => axis.key === resident.emotion) ?? null
    : null

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="agent-modal apt-modal" role="dialog" aria-modal>
        <div className="agent-modal-head">
          <div>
            <div className="agent-eyebrow">
              {resident
                ? `ЖК «Северный парк» · ${building?.name ?? ''} · ${resident.floor} этаж`
                : `ЖК «Северный парк» · ${building?.name ?? ''} · ${apartment?.floor} этаж`}
            </div>
            <h2>
              {resident
                ? resident.name
                : `Квартира ${apartment?.number}`}
            </h2>
            <div className="agent-sub">
              {resident ? (
                <>
                  <span className="mono">
                    кв. {resident.apartmentId.split('-')[1]} ·{' '}
                    {roleLabel(resident.role)} · {resident.age} лет
                  </span>
                  <span
                    className="emotion-chip"
                    style={{
                      background: emotionColor(
                        resident.emotion,
                        resident.emotionValue,
                      ),
                    }}
                  >
                    {emotionLabel(resident.emotion, resident.emotionValue)}{' '}
                    {signed(resident.emotionValue)}
                  </span>
                </>
              ) : (
                <>
                  <span className="mono">
                    {apartment ? roomsLabel(apartment.rooms) : ''} ·{' '}
                    {apartment?.area} м² · с {apartment?.since} года
                  </span>
                  {apartment && (
                    <span className="apt-household-chip">
                      {householdLabel(apartment.household)}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>

        <div className="agent-tabs">
          {tabs.map((item) => (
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
          {tab === 'profile' && resident && (
            <div className="apt-inspector">
              <div className="agent-facts">
                <div>
                  <span>Корпус</span>
                  <strong>{building?.short ?? '—'}</strong>
                </div>
                <div>
                  <span>Квартира</span>
                  <strong>{resident.apartmentId.split('-')[1]}</strong>
                </div>
                <div>
                  <span>Этаж</span>
                  <strong>{resident.floor}</strong>
                </div>
                <div>
                  <span>Роль</span>
                  <strong>{roleLabel(resident.role)}</strong>
                </div>
                <div>
                  <span>Возраст</span>
                  <strong>{resident.age} лет</strong>
                </div>
                <div>
                  <span>Занятость</span>
                  <strong>{employmentLabel(resident)}</strong>
                </div>
                <div>
                  <span>Связей</span>
                  <strong>{linksLabel(resident.relationCount)}</strong>
                </div>
                <div>
                  <span>С нами с</span>
                  <strong>{ownApartment?.since ?? '—'}</strong>
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Удовлетворённость жильца</span>
                  <strong>{Math.round(resident.satisfaction)} / 100</strong>
                </div>
                <div className="metric-track green">
                  <span
                    style={{
                      width: `${resident.satisfaction}%`,
                      background: satisfactionColor(resident.satisfaction),
                    }}
                  />
                </div>
              </div>

              {ownApartment && (
                <button
                  className="apt-apartment-card"
                  onClick={() => onPickApartment(ownApartment)}
                >
                  <span className="apt-apartment-card-eyebrow">
                    КВАРТИРА
                  </span>
                  <strong>
                    № {ownApartment.number} ·{' '}
                    {householdLabel(ownApartment.household)}
                  </strong>
                  <span>
                    {roomsLabel(ownApartment.rooms)} · {ownApartment.area} м² ·{' '}
                    {peopleLabel(ownApartment.residents.length)}
                  </span>
                  <em>Открыть карточку квартиры →</em>
                </button>
              )}
            </div>
          )}

          {tab === 'profile' && apartment && (
            <div className="apt-inspector">
              <div className="agent-facts">
                <div>
                  <span>Корпус</span>
                  <strong>{building?.short ?? '—'}</strong>
                </div>
                <div>
                  <span>Этаж</span>
                  <strong>{apartment.floor}</strong>
                </div>
                <div>
                  <span>Комнат</span>
                  <strong>{apartment.rooms}</strong>
                </div>
                <div>
                  <span>Площадь</span>
                  <strong>{apartment.area} м²</strong>
                </div>
                <div>
                  <span>Домохозяйство</span>
                  <strong>{householdLabel(apartment.household)}</strong>
                </div>
                <div>
                  <span>Жильцов</span>
                  <strong>{apartment.residents.length}</strong>
                </div>
                <div>
                  <span>С нами с</span>
                  <strong>{apartment.since}</strong>
                </div>
                <div>
                  <span>Статус</span>
                  <strong>{apartment.conflict ? 'конфликт' : 'норма'}</strong>
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Удовлетворённость квартиры</span>
                  <strong>{Math.round(apartment.satisfaction)} / 100</strong>
                </div>
                <div className="metric-track green">
                  <span
                    style={{
                      width: `${apartment.satisfaction}%`,
                      background: satisfactionColor(apartment.satisfaction),
                    }}
                  />
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Уровень шума</span>
                  <strong>{apartment.noise} / 100</strong>
                </div>
                <div className="metric-track red">
                  <span style={{ width: `${apartment.noise}%` }} />
                </div>
              </div>

              {apartment.conflict && (
                <div className="agent-note apt-conflict-note">
                  Квартира отмечена как конфликтная: высокий шум и низкая
                  удовлетворённость соседей. В разрезе обведена красным
                  пунктиром.
                </div>
              )}

              <div className="agent-note">
                Жильцы квартиры — на вкладке «Жильцы». Двойной клик по
                квартире в разрезе открывает эту карточку.
              </div>
            </div>
          )}

          {tab === 'second' && resident && (
            <div className="apt-inspector">
              <p className="agent-note">
                Демо-модель ЖК хранит одну доминирующую эмоциональную ось на
                жильца. Цвет точки на карте соответствует этой оси.
              </p>
              <div className="apt-emotion-card">
                <div className="apt-emotion-axis">
                  <span>{emotionAxis?.negative ?? '—'}</span>
                  <em>—</em>
                  <span>{emotionAxis?.positive ?? '—'}</span>
                </div>
                <div className="apt-emotion-gauge">
                  <span className="apt-emotion-center" />
                  <span
                    className={
                      resident.emotionValue >= 0
                        ? 'apt-emotion-fill positive'
                        : 'apt-emotion-fill negative'
                    }
                    style={{
                      width: `${Math.min(
                        50,
                        (Math.abs(resident.emotionValue) / 30) * 50,
                      )}%`,
                      background: emotionColor(
                        resident.emotion,
                        resident.emotionValue,
                      ),
                    }}
                  />
                </div>
                <div className="apt-emotion-value">
                  <strong>
                    {emotionLabel(resident.emotion, resident.emotionValue)}
                  </strong>
                  <span>
                    {signed(resident.emotionValue)} · шкала −30…+30
                  </span>
                </div>
              </div>

              <div className="agent-metric">
                <div className="agent-metric-head">
                  <span>Эмоциональный фон</span>
                  <strong>
                    {resident.emotionValue >= 0 ? 'положительный' : 'отрицательный'}
                  </strong>
                </div>
                <div className="metric-track">
                  <span
                    style={{
                      width: `${Math.min(
                        100,
                        Math.abs(resident.emotionValue) * 3,
                      )}%`,
                      background: emotionColor(
                        resident.emotion,
                        resident.emotionValue,
                      ),
                    }}
                  />
                </div>
              </div>

              <div className="agent-note">
                В реальном прогоне автоматы обновляют семимерный вектор эмоций
                на каждом такте; в демо-данных ЖК показана только доминирующая
                ось.
              </div>
            </div>
          )}

          {tab === 'second' && apartment && (
            <div className="apt-inspector">
              <p className="agent-note">
                Жильцы квартиры. Нажмите на имя, чтобы открыть карточку
                жильца; двойной клик по точке в разрезе делает то же самое.
              </p>
              {apartment.residents.length === 0 && (
                <div className="agent-loading">Квартира свободна.</div>
              )}
              <div className="apt-resident-list">
                {apartment.residents.map((item) => (
                  <button
                    key={item.id}
                    className="apt-resident-row"
                    onClick={() => onPickResident(item)}
                  >
                    <i
                      style={{
                        background: emotionColor(item.emotion, item.emotionValue),
                      }}
                    />
                    <div>
                      <strong>{item.name}</strong>
                      <span>
                        {roleLabel(item.role)} · {item.age} лет ·{' '}
                        {employmentLabel(item)}
                      </span>
                    </div>
                    <em>{Math.round(item.satisfaction)}</em>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'relations' && (
            <div className="apt-inspector">
              <p className="agent-note">
                {resident
                  ? 'Связи жильца с другими жителями ЖК: семья, соседи, дружба и конфликты. Сила связи — от −100 до +100.'
                  : 'Связи жильцов этой квартиры с соседями и другими жителями корпуса.'}
              </p>
              <div className="relation-filters apt-kind-filters">
                <button
                  className={kindFilter === 'all' ? 'active' : ''}
                  onClick={() => setKindFilter('all')}
                >
                  Все ({relations.length})
                </button>
                {(
                  ['family', 'neighbor', 'friend', 'conflict'] as const
                ).map((kind) => (
                  <button
                    key={kind}
                    className={kindFilter === kind ? 'active' : ''}
                    onClick={() => setKindFilter(kind)}
                    style={{
                      borderColor:
                        kindFilter === kind
                          ? RELATION_META[kind].color
                          : undefined,
                    }}
                  >
                    {RELATION_META[kind].label} ({relationKinds[kind]})
                  </button>
                ))}
              </div>

              {filteredRelations.length === 0 && (
                <div className="agent-loading">
                  Связей этого типа пока нет.
                </div>
              )}

              <div className="apt-relation-list">
                {filteredRelations.map((relation) => {
                  const fromResident = residentById.get(relation.from)
                  const toResident = residentById.get(relation.to)
                  if (!fromResident || !toResident) return null
                  const target = resident
                    ? relation.from === resident.id
                      ? toResident
                      : fromResident
                    : apartment?.residents.some(
                          (item) => item.id === relation.from,
                        )
                      ? toResident
                      : fromResident
                  const targetApartment = apartmentsById.get(
                    target.apartmentId,
                  )
                  const meta = RELATION_META[relation.kind]
                  return (
                    <button
                      key={`${relation.from}-${relation.to}`}
                      className="apt-relation-row"
                      onClick={() => onPickResident(target)}
                    >
                      <span
                        className="apt-relation-kind"
                        style={{ background: meta.color }}
                      />
                      <div className="apt-relation-person">
                        <strong>
                          {resident
                            ? target.name
                            : `${fromResident.name} ↔ ${toResident.name}`}
                        </strong>
                        <span>
                          кв. {target.apartmentId.split('-')[1]} ·{' '}
                          {targetApartment
                            ? householdLabel(targetApartment.household)
                            : roleLabel(target.role)}{' '}
                          · {target.floor} этаж
                        </span>
                      </div>
                      <span className="apt-relation-track">
                        <i
                          style={{
                            width: `${Math.min(
                              100,
                              Math.abs(relation.strength),
                            )}%`,
                            background: meta.color,
                          }}
                        />
                      </span>
                      <span className="apt-relation-label">
                        {meta.label}
                        <em className={relation.strength < 0 ? 'neg' : 'pos'}>
                          {signed(relation.strength)}
                        </em>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className="agent-modal-foot">
          <span>
            Демонстрационный ЖК · данные сгенерированы детерминированно для
            макета интерфейса
          </span>
          <button onClick={onClose}>Закрыть</button>
        </div>
      </div>
    </div>
  )
}
