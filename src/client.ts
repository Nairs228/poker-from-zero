// getRandomValues is also available on the home network over HTTP.
export function operationId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback } catch { return fallback }
}

export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage can be disabled. */ }
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function api<T>(path: string, { data, token, signal }: { data?: unknown; token?: string; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Poker-Local': '1' }
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = 'Bearer ' + token
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  const response = await fetch(import.meta.env.BASE_URL + 'api/' + path, { method: data === undefined ? 'GET' : 'POST',
    headers, referrerPolicy: 'same-origin', body: data === undefined ? undefined : JSON.stringify(data), signal: signal ?? controller.signal }).finally(() => clearTimeout(timer))
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new ApiError(response.status, body?.error ?? 'Сервер не ответил на запрос игры')
  }
  return response.json()
}
