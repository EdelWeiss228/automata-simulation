export interface RunSummary {
  directory: string
  run_id: string
  run_number: number
  scenario_name: string
  status: string
  days_completed: number
  days_total: number
  progress: number
  interactions: number
  successes: number
  failures: number
  refusals: number
  rotations: number
  semesters: number
  final_hash: string
  wall_seconds: number
  updated_unix: number
  updated_at: string
}

export interface RunDetail {
  run: RunSummary
  manifest: Record<string, string>
}

export interface ReportFile {
  name: string
  bytes: number
  url: string
}

const TOKEN_KEY = 'automata-token'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

export function setToken(token: string): void {
  const trimmed = token.trim()
  if (trimmed) {
    localStorage.setItem(TOKEN_KEY, trimmed)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

export function authQuery(): string {
  const token = getToken().trim()
  return token ? `?token=${encodeURIComponent(token)}` : ''
}

export function withToken(url: string): string {
  const token = getToken().trim()
  if (!token) return url
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init)
  } catch (error) {
    // A kept-alive socket can be retired by the server exactly when the
    // browser reuses it.  Retry only safe, idempotent GETs: replaying a
    // state-changing POST could advance the session twice.
    if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw error
    await new Promise((resolve) => setTimeout(resolve, 120))
    return fetch(path, init)
  }
}

export async function api<T>(path: string): Promise<T> {
  const response = await request(path + authQuery(), { cache: 'no-store' })
  return parseResponse<T>(response)
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await request(path + authQuery(), {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return parseResponse<T>(response)
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 401) {
    throw new ApiError(
      'Нужен токен доступа — введите его в поле справа сверху',
      401,
    )
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`
    try {
      const data = (await response.json()) as { error?: string }
      if (data.error) message = data.error
    } catch {
      // Keep the status-only message for non-JSON failures.
    }
    throw new ApiError(message, response.status)
  }
  return response.json() as Promise<T>
}
