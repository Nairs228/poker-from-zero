import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { pokerServer } from '../server/index.ts'
import { accounts } from '../server/accounts.ts'
import { defaults, type SavedTable } from '../src/local-game.ts'

async function open(database: string) {
  const server = pokerServer({ database })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
  return {
    close: () => new Promise<void>(resolve => { server.close(() => resolve()) }),
    request: (path: string, data?: unknown, cookie?: string) => fetch(root+path, {
      method:data===undefined?'GET':'POST',
      headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{})},
      body:data===undefined?undefined:JSON.stringify(data),
    }),
  }
}
const cookie = (response:Response) => response.headers.get('set-cookie')!.split(';')[0]
const id = () => randomUUID()

test('local chip ledger, room recovery, replay safety, account isolation and administrator actions', async () => {
  const folder=mkdtempSync(join(tmpdir(),'poker-test-'))
  const database=join(folder,'profiles.sqlite')
  let server=await open(database)
  try {
    const admin=cookie(await server.request('account/register',{name:'Admin',password:'first test password'}))
    const player=cookie(await server.request('account/register',{name:'Player',password:'second test password'}))
    assert.equal((await server.request('admin/overview',undefined,player)).status,403)
    assert.equal((await server.request('admin/chips',{name:'Player',delta:5,reason:'Проверка',id:id()},player)).status,403)
    assert.equal((await server.request('admin/defaults',{...defaults,reason:'Проверка',id:id()},player)).status,403)
    const users=accounts(database)
    try {users.bootstrap('Admin');assert.throws(()=>users.bootstrap('Player'))} finally {users.close()}
    assert.equal((await server.request('admin/overview',undefined,admin)).status,200)
    assert.equal((await server.request('rooms',{name:'Old'})).status,404)

    const preferences={botPace:'fast',hints:false,cards:'large',motion:'minimum'}
    assert.equal((await server.request('profile',{account:'Player',preferences,avatar:'♦'},admin)).status,403)
    assert.equal((await server.request('profile',{account:'Player',preferences,avatar:'♦'},player)).status,200)
    await server.request('profile/import',{account:'Player',preferences:{...preferences,motion:'slow'},avatar:'♣'},player)

    const requestId=id()
    const tableSettings={...defaults.table,count:1,difficulty:'hard',small:7,big:14}
    const create={id:requestId,settings:tableSettings}
    const created=await (await server.request('table/create',create,player)).json()
    assert.equal(created.balance,9000)
    const table:SavedTable=created.table
    assert.deepEqual((await (await server.request('table/create',create,player)).json()).table,table)
    assert.equal(await (await server.request('table',undefined,admin)).json(),null)
    assert.equal((await server.request('table/leave',{id:id(),room:table.id},player)).status,409)

    const credit={id:id(),name:'Player',reason:'Бонус',delta:55}
    for(let i=0;i<2;i++)assert.equal((await (await server.request('admin/chips',credit,admin)).json()).balance,9055)
    assert.equal((await server.request('admin/chips',{...credit,id:id(),delta:-9100},admin)).status,409)
    const debit={...credit,id:id(),delta:-50,reason:'Списание'}
    assert.equal((await (await server.request('admin/chips',debit,admin)).json()).balance,9005)
    assert.equal((await server.request('admin/defaults',{...defaults,balance:1500,table:{...defaults.table,big:30},id:id(),reason:'Новые столы'},admin)).status,200)
    assert.equal((await (await server.request('table',undefined,player)).json()).settings.big,14)

    await server.close()
    server=await open(database)
    const restoredProfile=(await (await server.request('account',undefined,player)).json()).profile
    assert.deepEqual(restoredProfile.preferences,preferences)
    assert.equal(restoredProfile.avatar,'♦')
    assert.deepEqual(await (await server.request('table',undefined,player)).json(),table)
    let current=table
    for(let i=0;i<80&&!current.game.result;i++){
      const move=current.game.turn===0?{action:{kind:'fold'}}:{bot:true}
      const command={room:current.id,version:current.version,...move}
      current=await (await server.request('table/play',command,player)).json()
      assert.deepEqual(await (await server.request('table/play',command,player)).json(),current)
    }
    assert.ok(current.game.result)
    const stats=await (await server.request('statistics',undefined,player)).json()
    assert.equal(stats.stats.played,1)
    assert.equal(stats.history[0].replay,1)
    const replayPath='table/replay?id='+encodeURIComponent(stats.history[0].id)
    const replay=await (await server.request(replayPath,undefined,player)).json()
    assert.deepEqual(replay.deck,[])
    assert.deepEqual(replay.history,current.game.history)
    assert.ok(replay.players.slice(1).every((p:{hole:unknown[]},index:number)=>!p.hole.length||replay.result.hands[index+1]))
    assert.equal(await (await server.request(replayPath,undefined,admin)).json(),null)
    assert.deepEqual(await (await server.request('statistics',undefined,player)).json(),stats)
    assert.deepEqual((await (await server.request('statistics?history=all',undefined,player)).json()).history,stats.history)
    assert.deepEqual((await (await server.request('statistics?history=all',undefined,admin)).json()).history,[])
    const lesson={id:id(),net:5,outcome:'win'}
    for(let i=0;i<2;i++)await server.request('lesson-result',lesson,player)
    assert.equal((await (await server.request('statistics',undefined,player)).json()).lessons.played,1)
    const exit={id:id(),room:table.id}
    const balance=9005+current.game.players[0].stack
    for(let i=0;i<2;i++)assert.equal((await (await server.request('table/leave',exit,player)).json()).balance,balance)
    assert.equal(await (await server.request('table',undefined,player)).json(),null)
    assert.deepEqual(await (await server.request('table/settings',undefined,player)).json(),tableSettings)
    assert.equal((await server.request('wallet/history')).status,401)
    const playerLedger=await (await server.request('wallet/history?name=Admin',undefined,player)).json()
    assert.equal(playerLedger.length,5)
    assert.ok(playerLedger.some((entry:{reason:string})=>entry.reason==='Бонус'))
    const adminLedger=await (await server.request('wallet/history?name=Player',undefined,admin)).json()
    assert.equal(adminLedger.length,1)
    assert.equal(adminLedger[0].reason,'Стартовые фишки')
    const detail=await (await server.request('admin/player?name=Player',undefined,admin)).json()
    assert.deepEqual(detail.ledger.map((op:{delta:number})=>op.delta).sort((a:number,b:number)=>a-b),[-1000,-50,55,current.game.players[0].stack,10000])
    assert.equal((await server.request('admin/status',{name:'Player',disabled:true,reason:'Пауза',id:id()},admin)).status,200)
    assert.equal((await server.request('statistics',undefined,player)).status,401)
    assert.equal((await server.request('account/login',{name:'Player',password:'second test password'})).status,403)
    assert.equal((await server.request('admin/status',{name:'Player',disabled:false,reason:'Вернуть доступ',id:id()},admin)).status,200)
    const renewed=cookie(await server.request('account/login',{name:'Player',password:'second test password'}))
    assert.equal((await (await server.request('statistics',undefined,renewed)).json()).balance,balance)
    const newer=cookie(await server.request('account/register',{name:'Newer',password:'third test password'}))
    assert.equal((await (await server.request('statistics',undefined,newer)).json()).balance,1500)
    const overview=await (await server.request('admin/overview?days=7&search=player',undefined,admin)).json()
    assert.equal(overview.profiles.length,1)
    assert.equal(overview.profiles[0].avatar,'♦')
    assert.equal(overview.activeRooms,0)
    assert.equal(overview.played,2)
    assert.equal(overview.journal.length,5)

    const localData=new DatabaseSync(database)
    try {
      const insert=localData.prepare("INSERT INTO hand_history VALUES ('player', ?, ?, 'practice', '[]', 'loss', 0, 'easy')")
      for(let index=0;index<101;index++)insert.run('history-'+index,index)
    } finally {localData.close()}
    assert.equal((await (await server.request('statistics',undefined,renewed)).json()).history.length,100)
    assert.equal((await (await server.request('statistics?history=all',undefined,renewed)).json()).history.length,103)
    assert.equal((await (await server.request('statistics?history=all',undefined,admin)).json()).history.length,0)
  } finally { await server.close(); rmSync(folder,{recursive:true,force:true}) }
})

test('old SQLite profiles, progress and existing sessions migrate without duplicate startup chips', async () => {
  const folder=mkdtempSync(join(tmpdir(),'poker-migration-'))
  const database=join(folder,'profiles.sqlite')
  const old=new DatabaseSync(database)
  old.exec('CREATE TABLE accounts (key TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, profile TEXT NOT NULL)')
  old.prepare('INSERT INTO accounts VALUES (?,?,?,?,?)').run('legacy','Legacy','salt','hash',JSON.stringify({lessons:[1],hints:false}))
  old.close()
  try {
    for(let i=0;i<2;i++)accounts(database).close()
    const migrated=new DatabaseSync(database)
    assert.equal(migrated.prepare("SELECT profile FROM accounts WHERE key='legacy'").get()!.profile, JSON.stringify({lessons:[1],hints:false}))
    assert.equal(migrated.prepare('SELECT COUNT(*) AS n FROM chip_operations').get()!.n,1)
    assert.equal(migrated.prepare('SELECT balance FROM wallets').get()!.balance,10000)
    migrated.close()
  } finally {rmSync(folder,{recursive:true,force:true})}
})
