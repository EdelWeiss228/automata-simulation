import { useMemo } from 'react'
import {
  apartmentsLabel,
  householdLabel,
  householdListLabel,
  peopleLabel,
} from './mock'
import {
  RELATION_META,
  ageBuckets,
  complexStats,
  emotionCounts,
  floorStats,
  householdCounts,
  relationCounts,
  satisfactionColor,
  statsFor,
  topConflicts,
} from './scene'
import type {
  Apartment,
  Complex,
  DayPhase,
} from './types'

interface ApartmentAnalyticsProps {
  complex: Complex
  buildingId: string
  phase: DayPhase
  onOpenApartment: (apartment: Apartment) => void
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`
}

export default function ApartmentAnalytics({
  complex,
  buildingId,
  phase,
  onOpenApartment,
}: ApartmentAnalyticsProps) {
  const building =
    complex.buildings.find((item) => item.id === buildingId) ??
    complex.buildings[0]
  const totals = useMemo(() => complexStats(complex, phase), [complex, phase])
  const buildingRows = useMemo(
    () =>
      complex.buildings.map((item) => ({
        building: item,
        stats: statsFor(item, phase),
      })),
    [complex.buildings, phase],
  )
  const stats = useMemo(
    () => statsFor(building, phase),
    [building, phase],
  )
  const households = useMemo(() => householdCounts(building), [building])
  const ages = useMemo(() => ageBuckets(building), [building])
  const emotions = useMemo(() => emotionCounts(building), [building])
  const floors = useMemo(() => floorStats(building, phase), [building, phase])
  const conflicts = useMemo(() => topConflicts(complex, 7), [complex])
  const relations = useMemo(
    () => relationCounts(complex, building),
    [building, complex],
  )
  const occupied = useMemo(
    () =>
      building.apartments.filter(
        (apartment) => apartment.household !== 'empty',
      ),
    [building.apartments],
  )
  const maxHousehold = Math.max(1, ...households.map((item) => item.count))
  const maxAge = Math.max(1, ...ages.map((item) => item.count))
  const maxEmotion = Math.max(1, ...emotions.map((item) => item.count))
  const maxRelation = Math.max(1, ...Object.values(relations))

  return (
    <div className="apt-analytics">
      <div className="apt-analytics-kpis">
        <div>
          <span>Квартиры ЖК</span>
          <strong>{totals.apartments}</strong>
          <em>{percent(totals.occupancy)} занято</em>
        </div>
        <div>
          <span>Жители</span>
          <strong>{totals.residents}</strong>
          <em>{totals.occupied} домохозяйств</em>
        </div>
        <div>
          <span>Сейчас в ЖК</span>
          <strong>{totals.inBuilding}</strong>
          <em>{totals.yard} во дворе</em>
        </div>
        <div>
          <span>Удовлетворённость</span>
          <strong>{Math.round(totals.avgSatisfaction)}</strong>
          <em>из 100</em>
        </div>
        <div>
          <span>Средний шум</span>
          <strong>{Math.round(totals.avgNoise)}</strong>
          <em>из 100</em>
        </div>
        <div>
          <span>Конфликтные кв.</span>
          <strong>{totals.conflicts}</strong>
          <em>по всему ЖК</em>
        </div>
      </div>

      <div className="apt-chart-grid">
        <section className="apt-chart">
          <header>
            <h3>Заселённость по корпусам</h3>
            <span>квартиры и жильцы</span>
          </header>
          {buildingRows.map(({ building: item, stats: row }) => (
            <div className="apt-bar-row" key={item.id}>
              <span className="apt-bar-label">
                <i style={{ background: item.color }} />
                {item.name}
              </span>
              <span className="apt-bar">
                <span
                  style={{
                    width: `${row.occupancy * 100}%`,
                    background: item.color,
                  }}
                />
              </span>
              <span className="apt-bar-value">
                {row.occupied}/{row.apartments}
              </span>
              <em>{row.residents} чел.</em>
            </div>
          ))}
          <div className="apt-chart-note">
            Заселённость {percent(totals.occupancy)} · свободно{' '}
            {apartmentsLabel(totals.empty)}.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Состав домохозяйств · {building.short}</h3>
            <span>занято: {stats.occupied}</span>
          </header>
          {households.map((item) => (
            <div className="apt-bar-row" key={item.type}>
              <span className="apt-bar-label">
                {householdListLabel(item.type)}
              </span>
              <span className="apt-bar">
                <span
                  style={{
                    width: `${(item.count / maxHousehold) * 100}%`,
                    background:
                      item.type === 'empty' ? '#4b5563' : building.color,
                  }}
                />
              </span>
              <span className="apt-bar-value">{item.count}</span>
            </div>
          ))}
          <div className="apt-chart-note">
            Семьи с детьми — {households[0]?.count ?? 0}, одинокие жильцы —{' '}
            {households[2]?.count ?? 0}.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Возрастная структура · {building.short}</h3>
            <span>{peopleLabel(building.residents.length)}</span>
          </header>
          {ages.map((item) => (
            <div className="apt-bar-row" key={item.label}>
              <span className="apt-bar-label">{item.label}</span>
              <span className="apt-bar">
                <span
                  style={{
                    width: `${(item.count / maxAge) * 100}%`,
                    background: '#58a6ff',
                  }}
                />
              </span>
              <span className="apt-bar-value">{item.count}</span>
            </div>
          ))}
          <div className="apt-chart-note">
            Дети и подростки — {ages[0]?.count ?? 0}; старше 60 —{' '}
            {ages[4]?.count ?? 0}.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Эмоциональный фон · {building.short}</h3>
            <span>доминирующая ось жильца</span>
          </header>
          {emotions.map((item) => {
            const negative = item.count - item.positiveCount
            return (
              <div className="apt-bar-row" key={item.key}>
                <span className="apt-bar-label">
                  {item.negative} / {item.positive}
                </span>
                <span className="apt-bar apt-emotion-bar">
                  <span
                    style={{
                      width: `${(negative / maxEmotion) * 100}%`,
                      background: '#8b949e',
                    }}
                  />
                  <span
                    style={{
                      width: `${(item.positiveCount / maxEmotion) * 100}%`,
                      background: '#d29922',
                    }}
                  />
                </span>
                <span className="apt-bar-value">{item.count}</span>
              </div>
            )
          })}
          <div className="apt-chart-note">
            Серый — отрицательный полюс, золотой — положительный.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Удовлетворённость по этажам · {building.short}</h3>
            <span>дома сейчас / всего</span>
          </header>
          <div className="apt-floor-chart">
            {floors.map((row) => (
              <div className="apt-floor-line" key={row.floor}>
                <span className="apt-floor-index">{row.floor}</span>
                <span className="apt-floor-track">
                  <span
                    style={{
                      width: `${row.satisfaction}%`,
                      background: satisfactionColor(row.satisfaction),
                    }}
                  />
                  {row.noise > 60 && (
                    <em
                      className="apt-floor-noise"
                      style={{ left: `${Math.min(96, row.noise)}%` }}
                      title={`Шум ${Math.round(row.noise)}`}
                    />
                  )}
                </span>
                <span className="apt-floor-value">
                  {Math.round(row.satisfaction)}
                </span>
                <span className="apt-floor-home">
                  {row.home}/{row.residents}
                </span>
                {row.conflicts > 0 && (
                  <span className="apt-floor-conflict">
                    {row.conflicts} конфл.
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="apt-chart-note">
            Точка на полосе — уровень шума выше 60. Цвет — удовлетворённость.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Шум и удовлетворённость · {building.short}</h3>
            <span>каждая точка — квартира</span>
          </header>
          <svg
            className="apt-scatter"
            viewBox="0 0 560 260"
            role="img"
            aria-label="Диаграмма рассеяния шума и удовлетворённости"
          >
            <line x1={52} y1={224} x2={540} y2={224} className="apt-axis" />
            <line x1={52} y1={16} x2={52} y2={224} className="apt-axis" />
            {[0, 25, 50, 75, 100].map((tick) => (
              <g key={`x-${tick}`}>
                <line
                  x1={52 + (tick / 100) * 488}
                  y1={224}
                  x2={52 + (tick / 100) * 488}
                  y2={229}
                  className="apt-axis-tick"
                />
                <text
                  x={52 + (tick / 100) * 488}
                  y={244}
                  textAnchor="middle"
                  className="apt-axis-label"
                >
                  {tick}
                </text>
              </g>
            ))}
            {[0, 25, 50, 75, 100].map((tick) => (
              <g key={`y-${tick}`}>
                <line
                  x1={47}
                  y1={224 - (tick / 100) * 208}
                  x2={52}
                  y2={224 - (tick / 100) * 208}
                  className="apt-axis-tick"
                />
                <text
                  x={42}
                  y={228 - (tick / 100) * 208}
                  textAnchor="end"
                  className="apt-axis-label"
                >
                  {tick}
                </text>
              </g>
            ))}
            <text x={296} y={258} textAnchor="middle" className="apt-axis-title">
              ШУМ
            </text>
            <text
              x={14}
              y={120}
              textAnchor="middle"
              transform="rotate(-90 14 120)"
              className="apt-axis-title"
            >
              УДОВЛЕТВОРЁННОСТЬ
            </text>
            {occupied.map((apartment) => (
              <circle
                key={apartment.id}
                cx={52 + (apartment.noise / 100) * 488}
                cy={224 - (apartment.satisfaction / 100) * 208}
                r={apartment.conflict ? 4.6 : 3.2}
                fill={apartment.conflict ? '#f85149' : '#58a6ff'}
                opacity={apartment.conflict ? 0.95 : 0.55}
                className="apt-scatter-dot"
                data-apartment={apartment.id}
                onClick={() => onOpenApartment(apartment)}
              >
                <title>
                  Кв. {apartment.number} · шум {apartment.noise} ·
                  удовлетворённость {Math.round(apartment.satisfaction)}
                </title>
              </circle>
            ))}
          </svg>
          <div className="apt-chart-note">
            Красные точки — квартиры с конфликтами. Нажмите, чтобы открыть
            карточку.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Связи в корпусе · {building.short}</h3>
            <span>семья, соседи, дружба, конфликты</span>
          </header>
          {(
            ['family', 'neighbor', 'friend', 'conflict'] as const
          ).map((kind) => {
            return (
              <div className="apt-bar-row" key={kind}>
                <span className="apt-bar-label">
                  <i style={{ background: RELATION_META[kind].color }} />
                  {RELATION_META[kind].label}
                </span>
                <span className="apt-bar">
                  <span
                    style={{
                      width: `${(relations[kind] / maxRelation) * 100}%`,
                      background: RELATION_META[kind].color,
                    }}
                  />
                </span>
                <span className="apt-bar-value">{relations[kind]}</span>
              </div>
            )
          })}
          <div className="apt-chart-note">
            Связи строятся по совместному проживанию, соседству и дворовым
            контактам. Всего —{' '}
            {Object.values(relations).reduce((sum, value) => sum + value, 0)}.
          </div>
        </section>

        <section className="apt-chart">
          <header>
            <h3>Конфликтные квартиры · весь ЖК</h3>
            <span>топ по уровню шума</span>
          </header>
          <div className="apt-conflict-table">
            <div className="apt-conflict-head">
              <span>Корпус</span>
              <span>Квартира</span>
              <span>Этаж</span>
              <span>Домохозяйство</span>
              <span className="num">Шум</span>
              <span className="num">Удовл.</span>
            </div>
            {conflicts.map(({ apartment, building: item }) => (
              <button
                key={apartment.id}
                className="apt-conflict-row"
                onClick={() => onOpenApartment(apartment)}
              >
                <span>{item.short}</span>
                <span>кв. {apartment.number}</span>
                <span>{apartment.floor}</span>
                <span>{householdLabel(apartment.household)}</span>
                <span className="num">{apartment.noise}</span>
                <span className="num">
                  {Math.round(apartment.satisfaction)}
                </span>
              </button>
            ))}
          </div>
          <div className="apt-chart-note">
            Конфликт фиксируется при высоком шуме и низкой удовлетворённости;
            такие квартиры обведены красным в разрезе.
          </div>
        </section>
      </div>
    </div>
  )
}
