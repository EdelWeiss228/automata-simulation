import { useEffect, useMemo, useState } from 'react'
import { EMOTION_AXES } from '../university/emotions'
import ApartmentAnalytics from './ApartmentAnalytics'
import ApartmentInspector from './ApartmentInspector'
import BuildingSection from './BuildingSection'
import SitePlan from './SitePlan'
import {
  apartmentsLabel,
  getComplex,
  householdLabel,
  householdListLabel,
  linksLabel,
  peopleLabel,
} from './mock'
import {
  PHASES,
  RELATION_META,
  buildZones,
  complexStats,
  floorStats,
  householdCounts,
  satisfactionColor,
  statsFor,
} from './scene'
import type {
  Apartment,
  DayPhase,
  Resident,
  ResidentZone,
} from './types'

type Tab = 'section' | 'site' | 'analytics'

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'section', label: 'Разрез', hint: 'квартиры, жильцы и общие зоны' },
  { id: 'site', label: 'Двор', hint: 'корпуса, площадка и парковка' },
  { id: 'analytics', label: 'Аналитика', hint: 'агрегаты по ЖК и корпусу' },
]

interface Inspecting {
  resident: Resident | null
  apartment: Apartment | null
}

export default function ApartmentView() {
  const complex = useMemo(() => getComplex(), [])
  const [buildingId, setBuildingId] = useState('A')
  const [tab, setTab] = useState<Tab>('section')
  const [phase, setPhase] = useState<DayPhase>('evening')
  const [auto, setAuto] = useState(false)
  const [showRelations, setShowRelations] = useState(true)
  const [selectedResidentId, setSelectedResidentId] = useState<number | null>(
    null,
  )
  const [selectedApartmentId, setSelectedApartmentId] = useState<string | null>(
    null,
  )
  const [highlightFloor, setHighlightFloor] = useState<number | null>(null)
  const [inspecting, setInspecting] = useState<Inspecting | null>(null)

  const building =
    complex.buildings.find((item) => item.id === buildingId) ??
    complex.buildings[0]
  const phaseInfo = PHASES.find((item) => item.key === phase) ?? PHASES[0]

  const zonesByBuilding = useMemo(() => {
    const map = new Map<string, Map<number, ResidentZone>>()
    for (const item of complex.buildings) {
      map.set(item.id, buildZones(item, phase))
    }
    return map
  }, [complex, phase])

  const zones =
    zonesByBuilding.get(building.id) ?? new Map<number, ResidentZone>()
  const stats = useMemo(() => statsFor(building, phase), [building, phase])
  const totals = useMemo(() => complexStats(complex, phase), [complex, phase])
  const floors = useMemo(
    () => floorStats(building, phase),
    [building, phase],
  )
  const households = useMemo(() => householdCounts(building), [building])

  const residentById = useMemo(() => {
    const map = new Map<number, Resident>()
    for (const item of complex.buildings) {
      for (const resident of item.residents) map.set(resident.id, resident)
    }
    return map
  }, [complex])

  const apartmentById = useMemo(() => {
    const map = new Map<string, Apartment>()
    for (const item of complex.buildings) {
      for (const apartment of item.apartments) map.set(apartment.id, apartment)
    }
    return map
  }, [complex])

  const buildingById = useMemo(() => {
    const map = new Map<string, (typeof complex.buildings)[number]>()
    for (const item of complex.buildings) map.set(item.id, item)
    return map
  }, [complex])

  const selectedResident = selectedResidentId
    ? residentById.get(selectedResidentId) ?? null
    : null
  const selectedApartment = selectedApartmentId
    ? apartmentById.get(selectedApartmentId) ?? null
    : null

  useEffect(() => {
    if (!auto) return
    const timer = window.setTimeout(() => {
      setPhase((current) => {
        const index = PHASES.findIndex((item) => item.key === current)
        return PHASES[(index + 1) % PHASES.length].key
      })
    }, 2800)
    return () => window.clearTimeout(timer)
  }, [auto, phase])

  useEffect(() => {
    setHighlightFloor(null)
  }, [buildingId])

  function chooseBuilding(id: string) {
    setBuildingId(id)
    setSelectedResidentId(null)
    setSelectedApartmentId(null)
  }

  function choosePhase(next: DayPhase) {
    setPhase(next)
    setAuto(false)
  }

  function nextPhase() {
    const index = PHASES.findIndex((item) => item.key === phase)
    setPhase(PHASES[(index + 1) % PHASES.length].key)
  }

  function selectResident(resident: Resident | null) {
    setSelectedResidentId(resident ? resident.id : null)
    if (resident) setSelectedApartmentId(null)
  }

  function selectApartment(apartment: Apartment | null) {
    setSelectedApartmentId(apartment ? apartment.id : null)
    if (apartment) setSelectedResidentId(null)
  }

  function openResident(resident: Resident) {
    focusBuildingForResident(resident)
    selectResident(resident)
    setInspecting({ resident, apartment: null })
  }

  function openResidentFromMap(resident: Resident) {
    focusBuildingForResident(resident)
    openResident(resident)
  }

  function selectResidentFromMap(resident: Resident | null) {
    if (resident) focusBuildingForResident(resident)
    selectResident(resident)
  }

  function focusBuildingForResident(resident: Resident) {
    const id = resident.apartmentId.split('-')[0]
    if (id === buildingId) return
    setBuildingId(id)
    setHighlightFloor(null)
  }

  function openApartment(apartment: Apartment) {
    const id = apartment.id.split('-')[0]
    setBuildingId(id)
    selectApartment(apartment)
    setInspecting({ resident: null, apartment })
  }

  function resetView() {
    setAuto(false)
    setPhase('evening')
    setTab('section')
    setShowRelations(true)
    setSelectedResidentId(null)
    setSelectedApartmentId(null)
    setHighlightFloor(null)
  }

  return (
    <div className="university apartment">
      <div className="uni-head">
        <div>
          <div className="eyebrow">
            альтернативная сцена · ЖК · демонстрационные данные
          </div>
          <h2>ЖК «Северный парк»: многоквартирный дом</h2>
          <p>
            Прототип интерфейса для анализа квартир и общего двора: разрез
            корпуса, жильцы на местах, связи между домохозяйствами и агрегаты
            по этажам. Университетский прогон остаётся на соседней вкладке.
          </p>
        </div>
        <div className="uni-head-actions apt-head-actions">
          <div className="apt-building-switch">
            {complex.buildings.map((item) => (
              <button
                key={item.id}
                className={buildingId === item.id ? 'active' : ''}
                style={{
                  borderColor:
                    buildingId === item.id ? item.color : undefined,
                }}
                onClick={() => chooseBuilding(item.id)}
              >
                <i style={{ background: item.color }} />
                <span>
                  {item.short}
                  <em>{item.floors} эт.</em>
                </span>
              </button>
            ))}
          </div>
          <span className="apt-demo-badge">demo · без прогона</span>
        </div>
      </div>

      <div className="apt-kpis">
        <div>
          <span>Корпуса</span>
          <strong>{complex.buildings.length}</strong>
          <em>{apartmentsLabel(totals.apartments)}</em>
        </div>
        <div>
          <span>Жители</span>
          <strong>{totals.residents}</strong>
          <em>{Math.round(totals.occupancy * 100)}% заселено</em>
        </div>
        <div>
          <span>В доме · весь ЖК</span>
          <strong>{totals.inBuilding}</strong>
          <em>{totals.yard} во дворе</em>
        </div>
        <div>
          <span>Удовлетворённость</span>
          <strong>{Math.round(totals.avgSatisfaction)}</strong>
          <em>средняя по ЖК</em>
        </div>
        <div>
          <span>Конфликты</span>
          <strong>{totals.conflicts}</strong>
          <em>конфликтных квартир</em>
        </div>
      </div>

      <div className="uni-schedule-bar apt-phase-bar">
        <div className="uni-weekdays apt-phases">
          {PHASES.map((item) => (
            <button
              key={item.key}
              className={phase === item.key ? 'active' : ''}
              onClick={() => choosePhase(item.key)}
            >
              {item.label}
              <em>{item.time}</em>
            </button>
          ))}
        </div>
        <div className="uni-snapshot">
          {phaseInfo.label} · {phaseInfo.time} · в доме {building.short}{' '}
          {stats.inBuilding} из {stats.residents}
        </div>
        <button
          className={`apt-auto ${auto ? 'active' : ''}`}
          onClick={() => setAuto((value) => !value)}
        >
          {auto ? 'ПАУЗА' : 'АВТО: СУТКИ'}
        </button>
      </div>

      <div className="uni-layout">
        <div className="uni-map-column">
          <div className="apt-tabs">
            {TABS.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? 'active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                <em>{item.hint}</em>
              </button>
            ))}
            <span className="apt-tabs-note">
              {building.name} · {building.entrance}
            </span>
          </div>

          {tab === 'section' && (
            <BuildingSection
              building={building}
              phase={phase}
              zones={zones}
              relations={complex.relations}
              showRelations={showRelations}
              selectedResidentId={selectedResidentId}
              selectedApartmentId={selectedApartmentId}
              highlightFloor={highlightFloor}
              onToggleRelations={() => setShowRelations((value) => !value)}
              onSelectResident={selectResident}
              onSelectApartment={selectApartment}
              onOpenResident={openResident}
              onOpenApartment={openApartment}
            />
          )}

          {tab === 'site' && (
            <SitePlan
              complex={complex}
              phase={phase}
              zonesByBuilding={zonesByBuilding}
              relations={complex.relations}
              showRelations={showRelations}
              selectedResidentId={selectedResidentId}
              onToggleRelations={() => setShowRelations((value) => !value)}
              onOpenBuilding={(id) => {
                chooseBuilding(id)
                setTab('section')
              }}
              onSelectResident={selectResidentFromMap}
              onOpenResident={openResidentFromMap}
            />
          )}

          {tab === 'analytics' && (
            <ApartmentAnalytics
              complex={complex}
              buildingId={building.id}
              phase={phase}
              onOpenApartment={openApartment}
            />
          )}
        </div>

        <aside className="uni-side apt-side">
          <div className="uni-side-title">СРЕДА · ВРЕМЯ СУТОК</div>
          <div className="apt-phase-now">
            {phaseInfo.label}
            <span>{phaseInfo.time}</span>
          </div>
          <div className="uni-acad">{phaseInfo.hint}</div>
          <div className="uni-slot">
            В ДОМЕ {building.short} {stats.inBuilding} ИЗ {stats.residents}
          </div>

          <button className="uni-button green" onClick={nextPhase}>
            СЛЕДУЮЩАЯ ФАЗА »
          </button>
          <div className="uni-auto-row">
            <button
              className={`uni-button purple ${auto ? 'active' : ''}`}
              onClick={() => setAuto((value) => !value)}
            >
              {auto ? 'ПАУЗА' : 'АВТО: СУТКИ'}
            </button>
            <button className="uni-button gray" onClick={resetView}>
              СБРОСИТЬ ВИД
            </button>
          </div>

          <div className="uni-stats">
            <span>
              Квартир: <strong>{stats.occupied}</strong> занято из{' '}
              {stats.apartments}
            </span>
            <span>
              Во дворе: <strong>{stats.yard}</strong> · вне ЖК:{' '}
              <strong>{stats.away}</strong>
            </span>
            <span>
              Удовлетворённость:{' '}
              <strong>{Math.round(stats.avgSatisfaction)}</strong> · шум{' '}
              <strong>{Math.round(stats.avgNoise)}</strong>
            </span>
            <span>
              Конфликтных квартир: <strong>{stats.conflicts}</strong>
            </span>
          </div>

          <div className="uni-side-title">ВЫБРАНО</div>
          {selectedResident ? (
            <div className="uni-selected">
              <div className="uni-selected-name">{selectedResident.name}</div>
              <div className="uni-selected-meta">
                Корпус{' '}
                {buildingById.get(selectedResident.apartmentId.split('-')[0])
                  ?.short ?? selectedResident.apartmentId.split('-')[0]}{' '}
                · кв. {selectedResident.apartmentId.split('-')[1]} ·{' '}
                {selectedResident.floor} этаж · {selectedResident.age} лет
              </div>
              <div className="uni-selected-arch">
                {householdLabel(
                  apartmentById.get(selectedResident.apartmentId)?.household ??
                    'single',
                )}{' '}
                · эмоция {selectedResident.emotionValue > 0 ? '+' : ''}
                {selectedResident.emotionValue}
              </div>
              <div className="uni-selected-actions">
                <button onClick={() => openResident(selectedResident)}>
                  Открыть карточку
                </button>
                <button
                  className={showRelations ? 'active' : ''}
                  onClick={() => setShowRelations((value) => !value)}
                >
                  {showRelations ? 'Скрыть связи' : 'Связи на карте'}
                </button>
              </div>
              <div className="uni-relations-note">
                Связей всего: {linksLabel(selectedResident.relationCount)}. На
                карте показаны рёбра до тех, кто сейчас на виду; полный список
                — в карточке жильца.
              </div>
            </div>
          ) : selectedApartment ? (
            <div className="uni-selected">
              <div className="uni-selected-name">
                Квартира {selectedApartment.number}
              </div>
              <div className="uni-selected-meta">
                {selectedApartment.rooms}к · {selectedApartment.area} м² ·{' '}
                {selectedApartment.floor} этаж
              </div>
              <div className="uni-selected-arch">
                {householdLabel(selectedApartment.household)} ·{' '}
                {peopleLabel(selectedApartment.residents.length)}
              </div>
              <div className="uni-selected-actions">
                <button onClick={() => openApartment(selectedApartment)}>
                  Открыть карточку
                </button>
                <button
                  className={showRelations ? 'active' : ''}
                  onClick={() => setShowRelations((value) => !value)}
                >
                  {showRelations ? 'Скрыть связи' : 'Связи на карте'}
                </button>
              </div>
              <div className="uni-relations-note">
                {selectedApartment.conflict
                  ? 'Квартира с конфликтом: обведена красным пунктиром.'
                  : `Удовлетворённость ${Math.round(
                      selectedApartment.satisfaction,
                    )} · шум ${selectedApartment.noise}.`}
              </div>
            </div>
          ) : (
            <div className="uni-hint">
              Кликните по квартире или точке жильца в разрезе. Двойной клик
              открывает карточку; во вкладке «Двор» точку можно найти по
              эмоции.
            </div>
          )}

          <div className="uni-side-title">СОСТАВ КОРПУСА · {building.short}</div>
          {households.map((item) => {
            const max = Math.max(1, ...households.map((row) => row.count))
            return (
              <div className="apt-mini-row" key={item.type}>
                <span>{householdListLabel(item.type)}</span>
                <span className="apt-mini-bar">
                  <i
                    style={{
                      width: `${(item.count / max) * 100}%`,
                      background:
                        item.type === 'empty' ? '#4b5563' : building.color,
                    }}
                  />
                </span>
                <strong>{item.count}</strong>
              </div>
            )
          })}

          <div className="uni-side-title">ЭТАЖИ · ДОМ СЕЙЧАС</div>
          <div className="apt-floor-list">
            {floors.map((row) => (
              <button
                key={row.floor}
                className={highlightFloor === row.floor ? 'active' : ''}
                onClick={() => {
                  setHighlightFloor((current) =>
                    current === row.floor ? null : row.floor,
                  )
                  setTab('section')
                }}
                title="Подсветить этаж в разрезе"
              >
                <span className="apt-floor-list-index">{row.floor}</span>
                <span className="apt-floor-list-track">
                  <i
                    style={{
                      width: `${row.satisfaction}%`,
                      background: satisfactionColor(row.satisfaction),
                    }}
                  />
                </span>
                <span className="apt-floor-list-home">
                  {row.home}/{row.residents}
                </span>
                <span className="apt-floor-list-value">
                  {Math.round(row.satisfaction)}
                </span>
              </button>
            ))}
          </div>

          <div className="uni-side-title">ЛЕГЕНДА: УДОВЛЕТВОРЁННОСТЬ</div>
          <div className="apt-gradient-legend">
            <span className="apt-gradient-bar" />
            <div>
              <em>низкая</em>
              <em>средняя</em>
              <em>высокая</em>
            </div>
            <small>
              цвет квартиры — удовлетворённость; пунктир — конфликт; нижняя
              полоска — шум.
            </small>
          </div>

          <div className="uni-side-title">ЛЕГЕНДА: СВЯЗИ</div>
          <div className="apt-relation-legend">
            {(
              ['family', 'neighbor', 'friend', 'conflict'] as const
            ).map((kind) => (
              <span key={kind}>
                <i
                  style={{
                    background: RELATION_META[kind].color,
                    borderStyle: RELATION_META[kind].dash ? 'dashed' : 'solid',
                  }}
                />
                {RELATION_META[kind].label}
              </span>
            ))}
            <em>
              рёбра строятся между видимыми жильцами; семья — внутри квартиры,
              соседи — по площадке, дружба — по корпусу.
            </em>
          </div>

          <div className="uni-side-title">ЛЕГЕНДА: ЭМОЦИИ</div>
          <div className="uni-emotion-legend apt-emotion-legend">
            {EMOTION_AXES.map((axis) => (
              <div key={axis.key}>
                <i style={{ background: axis.negativeColor }} />
                <span>{axis.negative}</span>
                <em>—</em>
                <span>{axis.positive}</span>
                <i style={{ background: axis.positiveColor }} />
              </div>
            ))}
          </div>

          <div className="apt-demo-note">
            Демонстрационный набор: 3 корпуса,{' '}
            {apartmentsLabel(totals.apartments)}, {peopleLabel(totals.residents)}
            . Реального прогона ЖК пока нет —
            интерфейс готов к подключению будущего Apartment-мира.
          </div>
        </aside>
      </div>

      {inspecting && (
        <ApartmentInspector
          complex={complex}
          resident={inspecting.resident}
          apartment={inspecting.apartment}
          onClose={() => setInspecting(null)}
          onPickResident={(resident) => {
            setBuildingId(resident.apartmentId.split('-')[0])
            setSelectedResidentId(resident.id)
            setSelectedApartmentId(null)
            setInspecting({ resident, apartment: null })
          }}
          onPickApartment={(apartment) => {
            setBuildingId(apartment.id.split('-')[0])
            setSelectedApartmentId(apartment.id)
            setSelectedResidentId(null)
            setInspecting({ resident: null, apartment })
          }}
        />
      )}
    </div>
  )
}
