import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defaultProfile, mergeProfile, styles, type Profile, type ProfilePatch } from '../src/profile.ts'
import { avatars, parsePreferences, type Avatar } from '../src/preferences.ts'
import { HttpError } from './http.ts'
import { localStore, type User } from './local-store.ts'

const duration = 30 * 24 * 60 * 60
const missingSalt = randomBytes(16)
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

function hash(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

function cookie(req: IncomingMessage) {
  return /(?:^|;\s*)poker_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
}

function sendCookie(req: IncomingMessage, res: ServerResponse, token: string, maxAge: number) {
  res.setHeader('Set-Cookie', 'poker_session=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge
  )
}

function credentials(data: Record<string, unknown>, creating: boolean) {
  const display = typeof data.name === 'string' ? data.name.trim().normalize('NFC') : ''
  const password = typeof data.password === 'string' ? data.password : ''
  if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(display) || password.length < (creating ? 10 : 1) || password.length > 128) {
    throw new HttpError(400, 'Имя: 3–30 букв или цифр (можно . _ -). Пароль: от 10 до 128 символов.')
  }
  return { display, key: display.toLowerCase(), password }
}

function validatePatch(data: Record<string, unknown>): ProfilePatch {
  const patch: ProfilePatch = {}
  const preferences = parsePreferences(data.preferences)
  if (preferences) patch.preferences = preferences
  if (avatars.includes(data.avatar as Avatar)) patch.avatar = data.avatar as Avatar
  for (const key of ['hints', 'basicsDone', 'combinationDone'] as const) {
    if (typeof data[key] === 'boolean') patch[key] = data[key]
  }
  if (Array.isArray(data.lessons)) patch.lessons = data.lessons.filter(value => [0, 1, 2].includes(value))
  if (typeof data.basicsStep === 'number' && Number.isInteger(data.basicsStep) && data.basicsStep >= 0 && data.basicsStep <= 3) patch.basicsStep = data.basicsStep
  const progress = data.combinationProgress
  if (progress && typeof progress === 'object' && 'step' in progress && 'furthest' in progress) {
    const { step, furthest } = progress
    if (typeof step === 'number' && typeof furthest === 'number' && Number.isInteger(step) && Number.isInteger(furthest)
      && step >= 0 && step <= 8 && furthest >= step && furthest <= 9) patch.combinationProgress = { step, furthest }
  }
  const bots = data.bots
  if (bots && typeof bots === 'object' && 'styles' in bots && 'pace' in bots && Array.isArray(bots.styles)
    && bots.styles.length >= 1 && bots.styles.length <= 3 && bots.styles.every(style => typeof style === 'string' && Object.hasOwn(styles, style))
    && (bots.pace === 'slow' || bots.pace === 'normal' || bots.pace === 'fast')) patch.bots = { styles: bots.styles, pace: bots.pace }
  return patch
}

export function accounts(databasePath: string) {
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true })
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS accounts (key TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, profile TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account_key TEXT NOT NULL REFERENCES accounts(key), expires INTEGER NOT NULL);
  `)
  const game = localStore(db)
  const account = db.prepare('SELECT * FROM accounts WHERE key = ?')
  const session = db.prepare('SELECT a.key, a.name, a.profile, a.role FROM accounts a JOIN sessions s ON s.account_key = a.key WHERE s.token = ? AND s.expires > ?')
  const remove = db.prepare('DELETE FROM sessions WHERE token = ?')
  const attempts = new Map<string, { count: number; until: number }>()
  let hashing = 0

  function ensureAllowed(key: string, status = 403) {
    const ban = game.ban(key)
    if (!ban) return
    const term = ban.until === null ? 'бессрочно' : 'до ' + new Date(Number(ban.until)).toLocaleString('ru-RU')
    throw new HttpError(status, 'Профиль заблокирован ' + term + '. Причина: ' + ban.reason)
  }

  function current(req: IncomingMessage) {
    const token = cookie(req)
    const row = token ? session.get(digest(token), Date.now()) : undefined
    if (row) ensureAllowed(String(row.key),401)
    return row
  }

  return {
    game,
    require(req: IncomingMessage): User {
      const row = current(req)
      if (!row) throw new HttpError(401, 'Сначала войдите в аккаунт')
      return { key: String(row.key), name: String(row.name), role: row.role === 'admin' ? 'admin' : 'player' }
    },
    bootstrap(name: string) {
      const key = name.trim().normalize('NFC').toLowerCase()
      const row = account.get(key)
      if (!row || game.ban(key)) throw new Error('Сначала зарегистрируйте активный профиль с этим именем.')
      const result = db.prepare("UPDATE accounts SET role='admin' WHERE key=? AND NOT EXISTS (SELECT 1 FROM accounts WHERE role='admin')").run(key)
      if (!result.changes) throw new Error('Первый администратор уже создан.')
    },
    async login(req: IncomingMessage, res: ServerResponse, input: Record<string, unknown>, creating: boolean) {
      const { display, key, password } = credentials(input, creating)
      const now = Date.now()
      for (const [name, attempt] of attempts) if (attempt.until <= now) attempts.delete(name)
      const attemptKey = req.socket.remoteAddress ?? 'local'
      const limit = attempts.get(attemptKey) ?? { count: 0, until: now + 60_000 }
      attempts.set(attemptKey, limit)
      if (++limit.count > 16 || hashing >= 4) throw new HttpError(429, 'Слишком много попыток. Попробуйте через минуту.')
      const previous = account.get(key)
      if (creating && previous) throw new HttpError(409, 'Это имя уже занято')
      const salt = creating ? randomBytes(16) : previous ? Buffer.from(String(previous.salt), 'hex') : missingSalt
      hashing++
      let derived: Buffer
      try { derived = await hash(password, salt) } finally { hashing-- }
      if (!creating && (!previous || !timingSafeEqual(derived, Buffer.from(String(previous.hash), 'hex')))) {
        throw new HttpError(401, 'Имя или пароль не подошли')
      }
      if (previous) ensureAllowed(key)
      if (creating) {
        const inserted = db.prepare('INSERT OR IGNORE INTO accounts (key,name,salt,hash,profile) VALUES (?, ?, ?, ?, ?)').run(key, display, salt.toString('hex'), derived.toString('hex'), JSON.stringify(defaultProfile))
        if (inserted.changes !== 1) throw new HttpError(409, 'Это имя уже занято')
      }
      const oldToken = cookie(req)
      if (oldToken) remove.run(digest(oldToken))
      const token = randomBytes(32).toString('hex')
      db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now)
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), key, now + duration * 1000)
      sendCookie(req, res, token, duration)
      return { name: String(previous?.name ?? display), role: previous?.role ?? 'player', profile: previous ? { ...defaultProfile, ...JSON.parse(String(previous.profile)) } as Profile : defaultProfile }
    },
    logout(req: IncomingMessage, res: ServerResponse) {
      const token = cookie(req)
      if (token) remove.run(digest(token))
      sendCookie(req, res, '', 0)
      return { ok: true }
    },
    me(req: IncomingMessage) {
      const user = current(req)
      return user ? { name: String(user.name), role: user.role, profile: { ...defaultProfile, ...JSON.parse(String(user.profile)) } as Profile } : null
    },
    save(req: IncomingMessage, input: Record<string, unknown>, importing: boolean) {
      const user = current(req)
      if (!user) throw new HttpError(401, 'Сначала войдите в аккаунт')
      if (input.account !== user.name) throw new HttpError(403, 'Открыт другой аккаунт. Войдите снова.')
      const patch = validatePatch(input)
      const saved = { ...defaultProfile, ...JSON.parse(String(user.profile)) } as Profile
      const profile = mergeProfile(saved, patch)
      if (importing) {
        // Keep preferences from an established account. A fresh account can adopt guest preferences.
        if (saved.preferences) profile.preferences = saved.preferences
        if (saved.avatar) profile.avatar = saved.avatar
        if (saved.hints !== defaultProfile.hints || JSON.stringify(saved.bots) !== JSON.stringify(defaultProfile.bots)) {
          profile.hints = saved.hints
          profile.bots = saved.bots
        }
      }
      db.prepare('UPDATE accounts SET profile = ? WHERE key = ?').run(JSON.stringify(profile), user.key)
      return { name: String(user.name), role: user.role, profile }
    },
    close() { db.close() },
  }
}
