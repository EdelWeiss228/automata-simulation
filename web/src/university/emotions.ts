export interface EmotionAxisView {
  key: string
  negative: string
  positive: string
  negativeColor: string
  positiveColor: string
}

export const EMOTION_AXES: EmotionAxisView[] = [
  {
    key: 'sadness_joy',
    negative: 'Печаль',
    positive: 'Радость',
    negativeColor: '#0000ff',
    positiveColor: '#ffff00',
  },
  {
    key: 'fear_calm',
    negative: 'Страх',
    positive: 'Спокойствие',
    negativeColor: '#add8e6',
    positiveColor: '#008000',
  },
  {
    key: 'anger_humility',
    negative: 'Гнев',
    positive: 'Смирение',
    negativeColor: '#ff0000',
    positiveColor: '#20b2aa',
  },
  {
    key: 'disgust_acceptance',
    negative: 'Отвращение',
    positive: 'Принятие',
    negativeColor: '#800080',
    positiveColor: '#90ee90',
  },
  {
    key: 'habit_surprise',
    negative: 'Привычка',
    positive: 'Удивление',
    negativeColor: '#8b4513',
    positiveColor: '#ffa500',
  },
  {
    key: 'shame_confidence',
    negative: 'Стыд',
    positive: 'Уверенность',
    negativeColor: '#808080',
    positiveColor: '#ffd700',
  },
  {
    key: 'alienation_openness',
    negative: 'Отчуждение',
    positive: 'Открытость',
    negativeColor: '#2f4f4f',
    positiveColor: '#ff1493',
  },
]

const COLOR_MAP: Record<string, [[number, number, number], [number, number, number]]> = {
  sadness_joy: [
    [255, 255, 0],
    [0, 0, 255],
  ],
  fear_calm: [
    [0, 128, 0],
    [173, 216, 230],
  ],
  anger_humility: [
    [32, 178, 170],
    [255, 0, 0],
  ],
  disgust_acceptance: [
    [144, 238, 144],
    [128, 0, 128],
  ],
  habit_surprise: [
    [255, 165, 0],
    [139, 69, 19],
  ],
  shame_confidence: [
    [255, 215, 0],
    [128, 128, 128],
  ],
  alienation_openness: [
    [255, 20, 147],
    [47, 79, 79],
  ],
}

function channel(value: number): string {
  return Math.round(value).toString(16).padStart(2, '0')
}

/**
 * Port of gui/color_utils.py: white at a neutral value, the axis colour at
 * ±30.  The server stores all emotions on the same [-30, 30] scale as v2.
 */
export function emotionColor(key: string, value: number): string {
  if (!value || !key || key === 'neutral') return '#add8e6'
  const pair = COLOR_MAP[key]
  if (!pair) return '#ffffff'
  const target = value > 0 ? pair[0] : pair[1]
  // Final v3 emotions are usually small (1-3 on the -30..30 scale).  A small
  // floor keeps the dominant axis visible instead of washing every dot out to
  // white, while the value still controls saturation.
  const intensity = Math.min(1, 0.3 + Math.abs(value) / 30)
  const red = 255 + (target[0] - 255) * intensity
  const green = 255 + (target[1] - 255) * intensity
  const blue = 255 + (target[2] - 255) * intensity
  return `#${channel(red)}${channel(green)}${channel(blue)}`
}

export function emotionLabel(key: string, value: number): string {
  const axis = EMOTION_AXES.find((item) => item.key === key)
  if (!axis) return value === 0 ? 'Нейтрально' : key
  return value >= 0 ? axis.positive : axis.negative
}
