import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { HttpError, body, json, sameOrigin } from './http.ts'
import { friendTables } from './friends.ts'
import { accounts } from './accounts.ts'

const mime: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' }

export function pokerServer({ dist = resolve('dist'), database = ':memory:' } = {}) {
  const users = accounts(database)
  const friends=friendTables(users.game)
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const path = url.pathname
      if (!sameOrigin(req)) throw new HttpError(403, 'Игра доступна только локально')
      const { method } = req
      if (path.startsWith('/api/')) {
        if (method === 'GET' && path === '/api/account') return json(res, 200, users.me(req))
        if (method === 'POST' && (path === '/api/account/register' || path === '/api/account/login')) {
          return json(res, 200, await users.login(req, res, await body(req), path.endsWith('/register')))
        }
        if (method === 'POST' && path === '/api/account/logout') {
          await body(req)
          return json(res, 200, users.logout(req, res))
        }
        if (method === 'POST' && (path === '/api/profile' || path === '/api/profile/import')) {
          return json(res, 200, users.save(req, await body(req), path.endsWith('/import')))
        }
        if (method === 'GET' && path === '/api/version') {
          return json(res, 200, JSON.parse(await readFile(resolve(dist,'version.json'),'utf8')))
        }
        if (path.startsWith('/api/friends/') && (method==='GET'||method==='POST')) {
          const user=users.require(req)
          return json(res,200,friends(user,path.slice('/api/friends/'.length),method==='POST'?await body(req):undefined))
        }
        const game = users.game
        if (method === 'GET' && path === '/api/defaults') return json(res, 200, game.config())
        if (path === '/api/table' || path.startsWith('/api/table/') || path === '/api/statistics' || path === '/api/wallet/history' || path === '/api/lesson-result' || path.startsWith('/api/admin/')) {
          const user = users.require(req)
          if (method === 'GET' && path === '/api/table') return json(res,200,game.active(user.key))
          if (method === 'GET' && path === '/api/table/replay') return json(res,200,game.replay(user.key,url.searchParams.get('id')??''))
          if (method === 'GET' && path === '/api/table/settings') return json(res,200,game.lastSettings(user.key))
          if (method === 'GET' && path === '/api/wallet/history') return json(res,200,game.ledger(user.key))
          if (method === 'GET' && path === '/api/statistics') return json(res,200,game.summary(user.key,url.searchParams.get('history') === 'all'))
          if (method === 'POST' && path === '/api/table/create') return json(res,200,game.create(user,await body(req)))
          if (method === 'POST' && path === '/api/table/play') return json(res,200,game.play(user,await body(req)))
          if (method === 'POST' && path === '/api/table/delete') return json(res,200,game.deleteRoom(user,await body(req)))
          if (method === 'POST' && path === '/api/table/leave') return json(res,200,game.leave(user,await body(req)))
          if (method === 'POST' && path === '/api/lesson-result') return json(res,200,game.lesson(user,await body(req)))
          if (path.startsWith('/api/admin/') && (method === 'GET' || method === 'POST')) {
            if (user.role !== 'admin') throw new HttpError(403, 'Нужны права администратора')
            return json(res,200,game.admin(user,path.slice(11),url.searchParams,method === 'POST' ? await body(req) : undefined))
          }
        }
        throw new HttpError(404, 'Запрос не найден')
      }

      if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается')
      const file = /^\/(?:play|setup|table|learn|account|settings|news|admin|basics|combination|reference|lesson)?\/?$/.test(path) ? 'index.html' : /^\/assets\/[a-z\d_-]+\.(js|css)$/i.test(path) ? path.slice(1) : null
      if (!file) throw new HttpError(404, 'Страница не найдена')
      let contents: Buffer
      try { contents = await readFile(resolve(dist, file)) }
      catch { throw new HttpError(404, 'Файл не найден. Соберите проект перед запуском.') }
      res.writeHead(200, {
        'Content-Type': mime[extname(file)],
        'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      })
      res.end(method === 'HEAD' ? undefined : contents)
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error)
      if (!res.headersSent) json(res, error instanceof HttpError ? error.status : 500,
        { error: error instanceof HttpError ? error.message : 'Ошибка сервера' })
    }
  })
  server.on('close', () => {friends.close();users.close()})
  return server
}
