import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  constructor(publicStatus: number, message: string) {
    super(message)
    this.status = publicStatus
  }
  status: number
}

export function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

export async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Ожидался JSON')
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 16000) throw new HttpError(413, 'Слишком большой запрос')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* Report malformed input consistently. */ }
  throw new HttpError(400, 'Не удалось прочитать запрос')
}

export function sameOrigin(request: IncomingMessage) {
  const host = request.headers.host?.toLowerCase() ?? ''
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) && host !== process.env.POKER_LAN_HOST) return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin?.toLowerCase()
  if (origin === 'null') return false
  if (origin) return origin === 'http://' + host || origin === 'https://' + host
  if (request.method === 'GET' || request.method === 'HEAD') return true
  return request.headers['x-poker-local'] === '1' ||
    request.headers['sec-fetch-site'] === 'same-origin' || !origin
}
