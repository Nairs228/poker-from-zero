import { resolve } from 'node:path'
import { accounts } from './accounts.ts'
const name = process.argv[2]
if (!name) throw new Error('Укажите имя уже зарегистрированного профиля.')
const db = accounts(resolve(process.env.POKER_DATABASE ?? 'data/poker.sqlite'))
try { db.bootstrap(name); console.log('Первый администратор создан.') } finally { db.close() }
