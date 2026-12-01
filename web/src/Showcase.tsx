import { withToken } from './api'

interface ShowcaseProps {
  onOpenRuns: () => void
}

const stats = [
  { label: 'Агентов в прогоне', value: '1 620' },
  { label: 'Сценариев', value: '54' },
  { label: 'Контактов', value: '232 996 346' },
  { label: 'Календарных дней', value: '1 213' },
  { label: 'Проверок валидации', value: '26 / 26' },
  { label: 'Шагов аналитики', value: '8 / 8' },
]

const confirmed = [
  {
    title: 'Аттракторная сходимость',
    value: 'r = 0,940',
    text: 'Финальные Trust-матрицы сходятся при разной инициализации; минимум по парам — 0,745.',
  },
  {
    title: 'Эффект Деструктора',
    value: 'OR = 1,072',
    text: 'Каждое стандартное отклонение полученных «нигилистических» отказов повышает шансы распада пары.',
  },
  {
    title: 'Эффект первого семестра',
    value: 'ρ = 0,899',
    text: 'Ранняя структура отношений предсказывает финальную конфигурацию сети.',
  },
  {
    title: 'Иерархия отказов',
    value: '75,9 % → 2,6 %',
    text: 'От Nihility к Harmony доли отказов монотонно согласуются с параметрами архетипов.',
  },
  {
    title: 'Отказ — самый интенсивный исход',
    value: '4,91 / 4,93',
    text: 'Средняя абсолютная эмоция участников после отказа примерно в 1,8 раза выше, чем после успеха или неудачи.',
  },
  {
    title: 'Отказ разделяет стороны',
    value: 'r ≈ −0,21…−0,36',
    text: 'Успех и неудача синхронизируют эмоции участников (r ≈ 0,38–0,64), отказ — разводит.',
  },
]

const notConfirmed = [
  'Коллапс энтропии выбора: 0,953 → 0,959, а не 0,9 → 0,15–0,25.',
  'Фазовый переход связности: μ = 1,000 во всех семестрах.',
  'Цепная реакция отказов: r = 0,278, внутри архетипов — 0,018.',
  'Эхо-камеры эмоций: дисперсия ×1,04, Spearman ρ = 0,000.',
  'Семестровая амнезия: H12 не подтверждена.',
  'Ловушка логарифма: бимодальность есть у всех архетипов.',
  'Оппортунист в спортзале: кластеризация 0,147–0,178 у всех.',
  'Тёплые острова: крупные кластеры смешанные, а не гомогенные.',
  'Влияние инициализации: разброс контактов < 0,4 %, а не +25–30 %.',
  'Джини отказов: 0,503 и 33,7 % у топ-10 %, а не 0,189 и 13,7 %.',
]

const charts = [
  {
    src: '01a_total_by_scenario.png',
    title: 'Контакты по сценариям',
    text: '54 прогона держат близкий объём взаимодействий — модель устойчива по нагрузке.',
  },
  {
    src: '07_attractor.png',
    title: 'Аттракторная сходимость',
    text: 'Финальные матрицы доверия сходятся: Pearson 0,940 в среднем, 0,745 в худшем случае.',
  },
  {
    src: '02c_refusals_archetype.png',
    title: 'Отказы по архетипам',
    text: 'Nihility 75,9 %, Harmony 2,6 % — иерархия соответствует параметрам архетипов.',
  },
  {
    src: '10_sunday_reset.png',
    title: 'Воскресный сброс',
    text: 'Недельный цикл есть, но остаточный разрыв после сброса практически нулевой.',
  },
  {
    src: '19_contact_emotions_by_outcome.png',
    title: 'Эмоции после контакта',
    text: 'Отказ резко выделяется по интенсивности и разводит эмоциональные векторы участников.',
  },
  {
    src: '24_phase_transition.png',
    title: 'Связность графа',
    text: 'Гигантская компонента не распадается: μ = 1,000 во всех семестрах.',
  },
]

const architecture = [
  {
    name: 'automata-core',
    role: 'std-only ядро',
    text: 'Семь эмоциональных осей, отношения U/A/T, девять архетипов, SplitMix64 и детерминированный параллелизм.',
  },
  {
    name: 'automata-university',
    role: 'университетский мир',
    text: 'Календарь на 1213 дней, 1620 агентов, кампус, расписания, посадка и ротация с сохранением связей.',
  },
  {
    name: 'automata-io',
    role: 'надёжный I/O',
    text: 'Манифесты, CSV, ClickHouse, снапшоты, возобновляемый runner и параллельный batch.',
  },
  {
    name: 'automata-web',
    role: 'read-only API',
    text: 'HTTP/JSON, SSE-прогресс и раздача этой SPA; симуляцию не запускает и данные не меняет.',
  },
]

export default function Showcase({ onOpenRuns }: ShowcaseProps) {
  return (
    <div className="showcase">
      <section className="hero">
        <div className="eyebrow">дипломный проект · v3 · Rust</div>
        <h2>
          Социально-эмоциональные взаимодействия
          <br />
          дискретных автоматов
        </h2>
        <p>
          Чистая Rust-реализация университетского мира: 1620 агентов, 54 сценария,
          1213 дней и 233 миллиона контактов. Python остаётся для аналитики,
          ClickHouse — для хранения, React — для этой витрины.
        </p>
        <div className="hero-actions">
          <button className="primary" onClick={onOpenRuns}>
            Открыть панель прогонов
          </button>
          <a
            className="ghost"
            href="https://github.com/EdelWeiss228/automata-simulation/blob/main/docs/drafts/v3-results-2026-12-01.md"
            target="_blank"
            rel="noreferrer"
          >
            Полный отчёт v3
          </a>
        </div>
      </section>

      <section className="stat-grid">
        {stats.map((item) => (
          <div className="stat" key={item.label}>
            <div className="stat-value">{item.value}</div>
            <div className="stat-label">{item.label}</div>
          </div>
        ))}
      </section>

      <section className="section">
        <div className="section-head">
          <h3>Что подтвердилось</h3>
          <span>устойчивые эффекты v3</span>
        </div>
        <div className="finding-grid">
          {confirmed.map((item) => (
            <article className="finding" key={item.title}>
              <div className="finding-value">{item.value}</div>
              <h4>{item.title}</h4>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section split">
        <div>
          <div className="section-head">
            <h3>Что не подтвердилось</h3>
            <span>честный итог валидации</span>
          </div>
          <ul className="negative-list">
            {notConfirmed.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <aside className="note">
          <h4>Почему это важно</h4>
          <p>
            v3 исправляет особенности v2 — устойчивые ID, расписания после
            ротации, свободные места и секции спортзала. Поэтому часть старых
            макроэффектов оказалась артефактом реализации, а не свойством
            модели. Витрина показывает и сильные, и слабые места без подгонки
            под прежние числа.
          </p>
          <p>
            Подробный разбор H1–H18, сравнение с v2 и ограничения — в отчёте
            <code>docs/drafts/v3-results-2026-12-01.md</code>.
          </p>
        </aside>
      </section>

      <section className="section">
        <div className="section-head">
          <h3>Графики</h3>
          <span>данные из 54 прогонов</span>
        </div>
        <div className="chart-grid">
          {charts.map((chart) => (
            <figure className="chart" key={chart.src}>
              <img
                src={withToken(`/plots/${chart.src}`)}
                alt={chart.title}
                loading="lazy"
              />
              <figcaption>
                <strong>{chart.title}</strong>
                <span>{chart.text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h3>Архитектура</h3>
          <span>Rust + Python + ClickHouse</span>
        </div>
        <div className="arch-grid">
          {architecture.map((item) => (
            <article className="arch" key={item.name}>
              <div className="arch-role">{item.role}</div>
              <h4>{item.name}</h4>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
