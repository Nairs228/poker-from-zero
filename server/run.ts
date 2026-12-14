import { resolve } from 'node:path'
import { pokerServer } from './index.ts'

const port = Number(process.env.POKER_PORT ?? 5173)
pokerServer({ dist: resolve(process.env.POKER_DIST ?? 'dist'), database: resolve(process.env.POKER_DATABASE ?? 'data/poker.sqlite') }).listen(port, '127.0.0.1', () => console.log('Покер с нуля: http://127.0.0.1:' + port + '/'))
