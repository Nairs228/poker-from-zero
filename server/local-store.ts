import type { DatabaseSync } from 'node:sqlite'
import { defaultProfile } from '../src/profile.ts'
import { randomUUID } from 'node:crypto'
import { act, startHand, type Action, type Game } from '../src/engine.ts'
import { newLesson, playBot, playLessonBot, lessons, seats } from '../src/training.ts'
import { defaults, difficulties, resultRecord, type Defaults, type HandRecord, type SavedTable, type TableSettings } from '../src/local-game.ts'
import { HttpError } from './http.ts'

export type User = { key: string; name: string; role: 'player' | 'admin' }
const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const bad = (message: string): never => { throw new HttpError(400, message) }
function operation(v: unknown) {
  return typeof v === 'string' && /^[a-zA-Z0-9-]{12,100}$/.test(v) ? v : bad('Не указан идентификатор операции')
}
function comment(v: unknown) {
  const value = typeof v === 'string' ? v.trim() : ''
  return value.length >= 2 && value.length <= 300 ? value : bad('Укажите причину от 2 до 300 символов')
}
function roomName(value: unknown) {
  const name=typeof value==='string'?value.trim():''
  if (name.length>60) return bad('Название комнаты должно быть не длиннее 60 символов')
  return name||undefined
}
function settings(v: unknown): TableSettings {
  const { count, difficulty, pace, stack, small, big, hints } = (v ?? {}) as Record<string, unknown>
  if (!whole(count, 1, 3) || typeof difficulty !== 'string' || !Object.hasOwn(difficulties, difficulty)
    || (pace !== 'slow' && pace !== 'normal' && pace !== 'fast') || !whole(stack, 100, 1e6)
    || !whole(big, 2, Math.floor(stack / 5)) || !whole(small, 1, big - 1) || typeof hints !== 'boolean') {
    return bad('Проверьте параметры: стек от 100, малый блайнд меньше большого, большой не выше пятой части стека.')
  }
  return { count, difficulty: difficulty as TableSettings['difficulty'], pace, stack, small, big, hints }
}

export function localStore(db: DatabaseSync) {
  function transaction<T>(change: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try { const result = change(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (Number(db.prepare('PRAGMA user_version').get()!.user_version)>4) throw new Error('Для этой базы нужна более новая версия игры.')
  transaction(() => {
    const columns = db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name)
    if (!columns.includes('role')) db.exec("ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'player'")
    if (!columns.includes('disabled')) db.exec('ALTER TABLE accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0')
    db.exec(`
      CREATE TABLE IF NOT EXISTS game_defaults (id INTEGER PRIMARY KEY CHECK(id=1), balance INTEGER NOT NULL, settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wallets (owner TEXT PRIMARY KEY REFERENCES accounts(key), balance INTEGER NOT NULL CHECK(balance >= 0));
      CREATE TABLE IF NOT EXISTS chip_operations (owner TEXT NOT NULL REFERENCES accounts(key), id TEXT NOT NULL, date INTEGER NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(owner,id));
      CREATE TABLE IF NOT EXISTS local_tables (owner TEXT PRIMARY KEY REFERENCES accounts(key), state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS last_table_settings (owner TEXT PRIMARY KEY REFERENCES accounts(key), settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hand_history (owner TEXT NOT NULL REFERENCES accounts(key), id TEXT NOT NULL, date INTEGER NOT NULL, kind TEXT NOT NULL, opponents TEXT NOT NULL, outcome TEXT NOT NULL, net INTEGER NOT NULL, difficulty TEXT, PRIMARY KEY(owner,id));
      CREATE TABLE IF NOT EXISTS friend_room_state (code TEXT PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hand_replays (
        owner TEXT NOT NULL, id TEXT NOT NULL, state TEXT NOT NULL,
        PRIMARY KEY(owner,id), FOREIGN KEY(owner,id) REFERENCES hand_history(owner,id)
      );
      CREATE TABLE IF NOT EXISTS admin_audit (actor TEXT NOT NULL, id TEXT NOT NULL, date INTEGER NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(actor,id));
      CREATE TABLE IF NOT EXISTS player_bans (
        id INTEGER PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(key),
        actor TEXT NOT NULL, date INTEGER NOT NULL, reason TEXT NOT NULL, until INTEGER,
        lifted_at INTEGER, lifted_by TEXT, lift_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS bans_owner ON player_bans(owner,id DESC);
      CREATE INDEX IF NOT EXISTS history_date ON hand_history(date);
      CREATE INDEX IF NOT EXISTS history_owner_date ON hand_history(owner,date DESC);
    `)
    db.prepare('INSERT OR IGNORE INTO game_defaults VALUES (1,?,?)').run(defaults.balance, JSON.stringify(defaults.table))
    db.exec(`CREATE TRIGGER IF NOT EXISTS wallet_at_registration AFTER INSERT ON accounts
      BEGIN
        INSERT INTO wallets SELECT NEW.key,balance FROM game_defaults WHERE id=1;
        INSERT INTO chip_operations SELECT NEW.key,'initial',unixepoch()*1000,balance,balance,'Стартовые фишки','Система' FROM wallets WHERE owner=NEW.key;
      END;`)
    db.exec('INSERT OR IGNORE INTO wallets SELECT a.key,d.balance FROM accounts a CROSS JOIN game_defaults d')
    db.prepare("INSERT OR IGNORE INTO chip_operations SELECT owner,'initial',?,balance,balance,'Стартовые фишки','Система' FROM wallets").run(Date.now())
    db.exec(`INSERT INTO player_bans(owner,actor,date,reason)
      SELECT key,'Система',unixepoch()*1000,'Профиль был отключён администратором' FROM accounts
      WHERE disabled=1 AND NOT EXISTS (SELECT 1 FROM player_bans WHERE owner=accounts.key)`)
    db.exec('UPDATE accounts SET disabled=0 WHERE disabled=1')
    db.exec('PRAGMA user_version=4')
  })

  function config(): Defaults {
    const row = db.prepare('SELECT * FROM game_defaults WHERE id=1').get()!
    return { balance: Number(row.balance), table: JSON.parse(String(row.settings)) }
  }
  const wallet = (key: string) => Number(db.prepare('SELECT balance FROM wallets WHERE owner=?').get(key)!.balance)
  function active(key: string): SavedTable | null {
    const row = db.prepare('SELECT state FROM local_tables WHERE owner=?').get(key)
    return row ? JSON.parse(String(row.state)) : null
  }
  function save(key: string, table: SavedTable) {
    db.prepare('INSERT INTO local_tables VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET state=excluded.state').run(key, JSON.stringify(table))
  }
  const recorded = (key: string, id: string) => !!db.prepare('SELECT 1 FROM chip_operations WHERE owner=? AND id=?').get(key,id)
  function chips(key: string, id: string, delta: number, why: string, actor: string) {
    const balance = wallet(key) + delta
    if (!whole(balance, 0, 1e9)) throw new HttpError(409, 'Недостаточно фишек или превышен лимит баланса')
    db.prepare('UPDATE wallets SET balance=? WHERE owner=?').run(balance,key)
    db.prepare('INSERT INTO chip_operations VALUES (?,?,?,?,?,?,?)').run(key,id,Date.now(),delta,balance,why,actor)
    return balance
  }
  function record(key: string, row: HandRecord) {
    db.prepare('INSERT OR IGNORE INTO hand_history VALUES (?,?,?,?,?,?,?,?)').run(key,row.id,row.date,row.kind,JSON.stringify(row.opponents),row.outcome,row.net,row.difficulty)
  }
  function storeReplay(key:string,id:string,game:Game) {
    const safe:Game={...game,deck:[],players:game.players.map((player,index)=>({
      ...player,hole:index===0||game.result?.hands[index]?player.hole:[],
    }))}
    db.prepare('INSERT OR IGNORE INTO hand_replays VALUES (?,?,?)').run(key,id,JSON.stringify(safe))
  }
  function summary(key: string, allHands = false) {
    const rows = db.prepare("SELECT kind, COUNT(*) AS played, SUM(outcome='win') AS won, SUM(net) AS net FROM hand_history WHERE owner=? GROUP BY kind").all(key)
    const group = (kind: string) => {
      const row = rows.find(row => row.kind === kind)
      return { played: Number(row?.played ?? 0), won: Number(row?.won ?? 0), net: Number(row?.net ?? 0) }
    }
    const history = db.prepare('SELECT h.*, EXISTS(SELECT 1 FROM hand_replays r WHERE r.owner=h.owner AND r.id=h.id) AS replay FROM hand_history h WHERE h.owner=? ORDER BY h.date DESC,h.rowid DESC LIMIT ?').all(key,allHands ? -1 : 100)
      .map(({owner,...row}) => ({ ...row, opponents: JSON.parse(String(row.opponents)) }))
    return { balance: wallet(key), stats: group('practice'), lessons: group('lesson'), history, historyCount: rows.reduce((total,row)=>total+Number(row.played),0) }
  }
  function ledger(key: string) {
    return db.prepare('SELECT id,date,delta,balance,reason,actor FROM chip_operations WHERE owner=? ORDER BY date DESC,rowid DESC LIMIT 100').all(key)
  }
  function audit(actor: User, id: string, target: string, kind: string, why: string) {
    return db.prepare('INSERT OR IGNORE INTO admin_audit VALUES (?,?,?,?,?,?)').run(actor.name,id,Date.now(),target,kind,why).changes === 1
  }
  function ban(key: string) {
    return db.prepare('SELECT * FROM player_bans WHERE owner=? AND lifted_at IS NULL AND (until IS NULL OR until>?) ORDER BY id DESC LIMIT 1').get(key,Date.now())
  }
  function finishRoom(key: string, table: SavedTable, amount: number, reason: string, actor: string) {
    chips(key,'room-close-'+table.id,amount,reason,actor)
    db.prepare('DELETE FROM local_tables WHERE owner=?').run(key)
  }
  function target(name: unknown) {
    if (typeof name !== 'string') return bad('Укажите профиль')
    const row = db.prepare('SELECT key,name,role,disabled,profile FROM accounts WHERE key=?').get(name.toLowerCase())
    if (!row) throw new HttpError(404, 'Профиль не найден')
    return { key: String(row.key), name: String(row.name), role: row.role, disabled: !!ban(String(row.key)), profile: { ...defaultProfile, ...JSON.parse(String(row.profile)) } }
  }

  return { ledger, ban,
    config, active, summary,
    loadFriendRooms() {
      return db.prepare('SELECT state FROM friend_room_state').all().map(row=>JSON.parse(String(row.state)) as unknown)
    },
    saveFriendRoom(code:string,state:unknown) {
      db.prepare('INSERT INTO friend_room_state VALUES (?,?) ON CONFLICT(code) DO UPDATE SET state=excluded.state').run(code,JSON.stringify(state))
    },
    dropFriendRoom(code:string) {
      db.prepare('DELETE FROM friend_room_state WHERE code=?').run(code)
    },
    friendHand(key:string,id:string,game:Game,difficulty:TableSettings['difficulty']) {
      const net=game.result!.pots.flatMap(pot=>pot.awards).filter(award=>award.seat===0).reduce((sum,award)=>sum+award.amount,0)-game.players[0].committed
      const row={...resultRecord(game,id,game.players[0].stack-net,'practice',difficulty),kind:'friends' as const}
      transaction(()=>{record(key,row);storeReplay(key,id,game)})
    },
    replay(key:string,id:string) {
      const row=db.prepare('SELECT state FROM hand_replays WHERE owner=? AND id=?').get(key,id)
      return row?JSON.parse(String(row.state)):null
    },
    lastSettings(key: string): TableSettings | null {
      const row = db.prepare('SELECT settings FROM last_table_settings WHERE owner=?').get(key)
      return row ? JSON.parse(String(row.settings)) : active(key)?.settings ?? null
    },
    create(user: User, data: Record<string, unknown>) {
      const id = 'seat-' + operation(data.id)
      return transaction(() => {
        if (recorded(user.key,id)) return { table: active(user.key), balance: wallet(user.key) }
        if (active(user.key)) throw new HttpError(409, 'Сначала завершите сохранённую игру')
        const setup = settings(data.settings)
        const balance = chips(user.key,id,-setup.stack,'Вход за стол',user.name)
        const players = seats.slice(0,setup.count+1).map((player,index) => ({ name: index ? player.name : user.name, stack: setup.stack }))
        const table = { id: randomUUID(), name: roomName(data.name), settings: setup, game: startHand(players,0,undefined,setup.big,setup.small), hand:1, version:0, initial:setup.stack }
        save(user.key,table)
        db.prepare('INSERT INTO last_table_settings VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET settings=excluded.settings').run(user.key,JSON.stringify(setup))
        return { table,balance }
      })
    },
    play(user: User, data: Record<string, unknown>) {
      return transaction(() => {
        const table=active(user.key)
        if (!table || table.id !== data.room) throw new HttpError(404,'Стол не найден')
        if (table.version !== data.version) return table
        const { game, settings: setup }=table
        if (data.next === true) {
          if (!game.result || game.players[0].stack === 0) throw new HttpError(409,'Следующая раздача недоступна')
          table.initial=game.players[0].stack
          const players=game.players.map((player,index) => ({name:player.name,stack:index && !player.stack ? setup.stack : player.stack}))
          table.game=startHand(players,game.dealer,undefined,setup.big,setup.small)
          table.hand++
        } else if (data.bot === true && game.turn !== null && game.turn > 0) {
          table.game=playBot(game,game.turn,Math.random,undefined,setup.difficulty)
        } else if (game.turn === 0 && data.action && typeof data.action === 'object') {
          try { table.game=act(game,0,data.action as Action) }
          catch (error) { throw new HttpError(400,(error as Error).message) }
        } else throw new HttpError(409,'Сейчас другое действие')
        table.version++
        if (table.game.result) {
          const id=table.id+'-'+table.hand
          record(user.key,resultRecord(table.game,id,table.initial,'practice',setup.difficulty))
          storeReplay(user.key,id,table.game)
        }
        if (table.game.result && table.closeAfterHand) {
          finishRoom(user.key,table,table.game.players[0].stack,'Закрытие комнаты после раздачи: '+table.closeAfterHand.reason,table.closeAfterHand.actor)
          table.closed = true
        } else save(user.key,table)
        return table
      })
    },
    deleteRoom(user: User, data: Record<string, unknown>) {
      const room=operation(data.room)
      return transaction(() => {
        if (recorded(user.key,'room-close-'+room)) return {balance:wallet(user.key)}
        const table=active(user.key)
        if (!table || table.id!==room) throw new HttpError(404,'Комната не найдена')
        if (table.version!==data.version) throw new HttpError(409,'Раздача изменилась. Проверьте сумму возврата и подтвердите удаление снова.')
        const live=!table.game.result
        finishRoom(user.key,table,live?table.initial:table.game.players[0].stack,
          live?'Удаление своей комнаты с отменой раздачи':'Удаление своей комнаты',user.name)
        return {balance:wallet(user.key)}
      })
    },
    leave(user: User, data: Record<string, unknown>) {
      const id='cash-' + operation(data.id)
      return transaction(() => {
        if (recorded(user.key,id)) return { balance:wallet(user.key) }
        const table=active(user.key)
        if (!table || table.id !== data.room || !table.game.result) throw new HttpError(409,'Вернуть фишки можно после завершения раздачи')
        const balance=chips(user.key,id,table.game.players[0].stack,'Выход из-за стола',user.name)
        db.prepare('DELETE FROM local_tables WHERE owner=?').run(user.key)
        return { balance }
      })
    },
    lesson(user: User, data: Record<string, unknown>) {
      const id='lesson-'+operation(data.id)
      if (!whole(data.net,-1000,3000) || !['win','loss','split'].includes(String(data.outcome))) return bad('Неверный результат урока')
      const scripted=whole(data.lesson,0,lessons.length-1)&&Array.isArray(data.moves)?{index:data.lesson,moves:data.moves}:null
      transaction(()=>{
        if(scripted){
          let game=newLesson(scripted.index)
          const moves=[...scripted.moves]
          for(let index=0;index<100&&!game.result&&game.turn!==null;index++){
            if(game.turn!==0)game=playLessonBot(game,game.turn,scripted.index)
            else {
              const move=moves.shift() as Action|undefined
              if(!move||!['fold','check','call','bet','raise'].includes(move.kind))return bad('Неполный журнал урока')
              try{game=act(game,0,move)}catch{return bad('Недопустимый ход в журнале урока')}
            }
          }
          if(!game.result||moves.length)return bad('Журнал урока не совпадает с раздачей')
          record(user.key,resultRecord(game,id,1000,'lesson',null))
          storeReplay(user.key,id,game)
        }else record(user.key,{id,date:Date.now(),net:data.net as number,outcome:data.outcome as HandRecord['outcome'],opponents:['Мира','Лев','Ника'],kind:'lesson',difficulty:null})
      })
      return summary(user.key)
    },
    admin(user: User, path: string, options: URLSearchParams, data?: Record<string,unknown>) {
      if (user.role !== 'admin') throw new HttpError(403, 'Нужны права администратора')
      if (data) return transaction(() => {
        const id=operation(data.id)
        const why=comment(data.reason)
        if (path === 'room-close') {
          const owner=target(data.owner)
          if (db.prepare('SELECT 1 FROM admin_audit WHERE actor=? AND id=?').get(user.name,id)) return {ok:true}
          const table=active(owner.key)
          if (!table || table.id !== data.room) throw new HttpError(404,'Комната уже закрыта')
          if (table.version !== data.version) throw new HttpError(409,'За столом произошли изменения. Обновите список комнат.')
          const live=!table.game.result
          if (live && data.mode !== 'after' && data.mode !== 'cancel') return bad('Выберите, как закрыть комнату')
          const deferred=live && data.mode==='after'
          const label=table.name??'Комната · '+owner.name
          audit(user,id,label,deferred?'Закрытие после раздачи':live?'Отмена раздачи и закрытие':'Закрытие комнаты',why)
          if (deferred) {
            table.closeAfterHand={actor:user.name,reason:why}
            table.version++
            save(owner.key,table)
          } else finishRoom(owner.key,table,live?table.initial:table.game.players[0].stack,(live?'Отмена раздачи: ':'Закрытие комнаты: ')+why,user.name)
          return {ok:true}
        }
        if (path === 'defaults') {
          const setup=settings(data.table)
          if (!whole(data.balance,0,1e6)) return bad('Недопустимый стартовый баланс')
          if (audit(user,id,'Новые профили и комнаты','Настройки',why)) db.prepare('UPDATE game_defaults SET balance=?,settings=? WHERE id=1').run(data.balance,JSON.stringify(setup))
          return config()
        }
        const player=target(data.name)
        if (path === 'chips') {
          if (!whole(data.delta,-1e6,1e6) || !data.delta) return bad('Укажите целое ненулевое количество')
          const ledgerId='admin-'+user.key+'-'+id
          if (!recorded(player.key,ledgerId) && data.balance!==undefined && data.balance!==wallet(player.key)) {
            throw new HttpError(409,'Баланс изменился. Откройте карточку профиля заново.')
          }
          if (audit(user,id,player.name,'Фишки',why)) chips(player.key,ledgerId,data.delta,why,user.name)
          return summary(player.key)
        }
        if (path === 'status') {
          if (typeof data.disabled !== 'boolean') return bad('Выберите статус')
          if (player.key === user.key) return bad('Нельзя изменить статус своего профиля')
          if (db.prepare('SELECT 1 FROM admin_audit WHERE actor=? AND id=?').get(user.name,id)) return {ok:true}
          if (data.disabled) {
            if (player.role==='admin' && !db.prepare(`SELECT 1 FROM accounts WHERE role='admin' AND key<>?
              AND NOT EXISTS (SELECT 1 FROM player_bans WHERE owner=accounts.key AND lifted_at IS NULL AND (until IS NULL OR until>?))`).get(player.key,Date.now())) {
              throw new HttpError(409,'Нельзя заблокировать последнего активного администратора')
            }
            const until=data.until??null
            if (until!==null && !whole(until,Date.now()+1,8640000000000000)) return bad('Укажите будущую дату окончания')
            if (ban(player.key)) throw new HttpError(409,'Профиль уже заблокирован')
            audit(user,id,player.name,'Блокировка',why)
            db.prepare('INSERT INTO player_bans(owner,actor,date,reason,until) VALUES (?,?,?,?,?)').run(player.key,user.name,Date.now(),why,until)
          } else {
            const activeBan=ban(player.key)
            if (!activeBan) throw new HttpError(409,'У профиля нет действующей блокировки')
            audit(user,id,player.name,'Снятие блокировки',why)
            db.prepare('UPDATE player_bans SET lifted_at=?,lifted_by=?,lift_reason=? WHERE id=?').run(Date.now(),user.name,why,activeBan.id)
            db.prepare('DELETE FROM sessions WHERE account_key=?').run(player.key)
          }
          return { ok:true }
        }
        throw new HttpError(404,'Действие не найдено')
      })
      if (path === 'player') {
        const {key,...player}=target(options.get('name'))
        return { ...player,...summary(key),ledger:ledger(key),ban:ban(key)??null,bans:db.prepare('SELECT id,actor,date,reason,until,lifted_at,lifted_by,lift_reason FROM player_bans WHERE owner=? ORDER BY id DESC').all(key) }
      }
      if (path === 'rooms') {
        const search=(options.get('search')??'').trim().toLowerCase()
        const filter=options.get('status')??''
        return db.prepare('SELECT a.name AS owner,t.state FROM local_tables t JOIN accounts a ON a.key=t.owner ORDER BY a.name').all()
          .map(row=>{
            const table=JSON.parse(String(row.state)) as SavedTable
            return { id:table.id, owner:String(row.owner), name:table.name??'Комната · '+row.owner, version:table.version,
              status:table.game.result?'finished':table.closeAfterHand?'closing':'playing',
              refund:table.game.result?table.game.players[0].stack:table.initial }
          }).filter(room=>(!filter||room.status===filter)&&(room.name.toLowerCase().includes(search)||room.owner.toLowerCase().includes(search)))
      }
      if (path !== 'overview') throw new HttpError(404,'Действие не найдено')
      const days=Number(options.get('days')??0)
      const since=whole(days,1,3650)?Date.now()-days*86400000:0
      const search=(options.get('search')??'').trim().toLowerCase().slice(0,50)
      const profiles=db.prepare(`SELECT a.key,a.name,a.role,w.balance,json_extract(a.profile,'$.avatar') AS avatar FROM accounts a JOIN wallets w ON w.owner=a.key WHERE instr(a.key,?)>0 ORDER BY a.key LIMIT 250`).all(search)
      const count=(table:'accounts'|'local_tables')=>Number(db.prepare('SELECT COUNT(*) AS total FROM '+table).get()!.total)
      const played=Number(db.prepare('SELECT COUNT(*) AS total FROM hand_history WHERE date>=?').get(since)!.total)
      const popularity=db.prepare('SELECT difficulty,COUNT(*) AS total FROM hand_history WHERE date>=? AND difficulty IS NOT NULL GROUP BY difficulty ORDER BY total DESC').all(since)
      const journal=db.prepare('SELECT date,actor,target,kind,reason FROM admin_audit WHERE date>=? ORDER BY date DESC LIMIT 100').all(since)
      return { profiles:profiles.map(({key,...p})=>({...p,disabled:!!ban(String(key))})), totalProfiles:count('accounts'), activeRooms:count('local_tables'), played, popularity,journal,defaults:config() }
    },
  }
}
