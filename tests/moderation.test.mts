import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { AddressInfo } from 'node:net'
import { accounts } from '../server/accounts.ts'
import { pokerServer } from '../server/index.ts'
import { defaults, type SavedTable } from '../src/local-game.ts'

test('moderation protects sessions and returns chips once for each room closure mode', async () => {
  const folder=mkdtempSync(join(tmpdir(),'poker-moderation-'))
  const database=join(folder,'profiles.sqlite')
  const server=pokerServer({database})
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/'
  const request=(path:string, cookie?:string, data?:object)=>fetch(url+path,{
    method:data===undefined?'GET':'POST',
    headers:{...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},
    body:data===undefined?undefined:JSON.stringify(data),
  })
  const password='moderation fixture password'
  const cookie=(r:Response)=>r.headers.get('set-cookie')!.split(';')[0]
  try {
    const admin=cookie(await request('account/register',undefined,{name:'Admin',password}))
    let player=cookie(await request('account/register',undefined,{name:'Player',password}))
    const users=accounts(database)
    try {users.bootstrap('Admin')} finally {users.close()}
    const pendingBan={name:'Player',id:randomUUID(),disabled:true,reason:'Проверка даты',until:Date.now()+3600_000}
    assert.equal((await request('admin/status',player,pendingBan)).status,403)
    assert.equal((await request('admin/room-close',player,{id:randomUUID(),reason:'Попытка'})).status,403)
    assert.equal((await request('admin/status',admin,{...pendingBan,name:'Admin'})).status,400)
    assert.equal((await request('admin/status',admin,pendingBan)).status,200)
    const activeResponse=await request('table',player)
    assert.equal(activeResponse.status,401)
    assert.match((await activeResponse.json()).error,/заблокирован до .*Проверка даты/)
    const signIn=()=>request('account/login',undefined,{name:'Player',password})
    const barred=await signIn()
    assert.equal(barred.status,403)
    assert.match((await barred.json()).error,/Проверка даты/)
    const detail=await (await request('admin/player?name=Player',admin)).json()
    assert.equal(detail.ban.until,pendingBan.until)
    assert.equal(detail.bans.length,1)
    const lift={...pendingBan,id:randomUUID(),disabled:false,reason:'Доступ восстановлен'}
    for(let i=0;i<2;i++)assert.equal((await request('admin/status',admin,lift)).status,200)
    assert.equal((await request('table',player)).status,401)
    player=cookie(await signIn())
    const removed=await (await request('admin/player?name=Player',admin)).json()
    assert.equal(removed.ban,null)
    assert.equal(removed.bans[0].lift_reason,'Доступ восстановлен')

    const initial=defaults.balance
    const wallet=async()=> (await (await request('statistics',player)).json()).balance as number
    const enter=async (name:string)=> (await (await request('table/create',player,{id:randomUUID(),name,settings:{...defaults.table,count:1}})).json()).table as SavedTable
    const close=(table:SavedTable,mode:string)=>({id:randomUUID(),owner:'Player',room:table.id,version:table.version,mode,reason:'Тест закрытия'})
    const complete=async (first:SavedTable) => {
      let table=first
      for(let turn=0;turn<30&&!table.game.result;turn++){
        const move=table.game.turn===0?{action:{kind:'fold'}}:{bot:true}
        const response=await request('table/play',player,{room:table.id,version:table.version,...move})
        assert.equal(response.status,200)
        table=await response.json()
      }
      assert.ok(table.game.result)
      return table
    }

    const active=await enter('Синий стол')
    assert.equal(await wallet(),initial-1000)
    assert.equal((await (await request('admin/rooms?search='+encodeURIComponent('синий')+'&status=playing',admin)).json())[0].id,active.id)
    const cancel=close(active,'cancel')
    for(let i=0;i<2;i++)assert.equal((await request('admin/room-close',admin,cancel)).status,200)
    assert.equal(await wallet(),initial)
    assert.equal((await (await request('statistics',player)).json()).stats.played,0)

    const delayed=await enter('Второй стол')
    assert.equal((await request('admin/room-close',admin,close(delayed,'after'))).status,200)
    const scheduled=await (await request('table',player)).json()
    assert.ok(scheduled.closeAfterHand)
    assert.equal((await (await request('admin/rooms?search=player&status=closing',admin)).json()).length,1)
    const resolved=await complete(scheduled)
    assert.equal(resolved.closed,true)
    assert.equal(await (await request('table',player)).json(),null)
    const after=initial-1000+resolved.game.players[0].stack
    assert.equal(await wallet(),after)
    assert.equal((await request('admin/room-close',admin,close(resolved,'cancel'))).status,404)
    assert.equal(await wallet(),after)

    const finished=await complete(await enter('Завершённый стол'))
    const remove=close(finished,'now')
    for(let i=0;i<2;i++)assert.equal((await request('admin/room-close',admin,remove)).status,200)
    assert.equal(await wallet(),after-1000+finished.game.players[0].stack)
    assert.equal((await (await request('statistics',player)).json()).stats.played,2)
    const ledger=await (await request('wallet/history',player)).json()
    assert.equal(ledger.filter((row:{id:string})=>row.id.startsWith('room-close-')).length,3)
    const own=await enter('Свой стол')
    const removeOwn={room:own.id,version:own.version}
    assert.equal((await request('table/delete',undefined,removeOwn)).status,401)
    assert.equal((await request('table/delete',admin,removeOwn)).status,404)
    assert.equal((await request('table/delete',player,{...removeOwn,version:-1})).status,409)
    const beforeRefund=await wallet()
    for(let i=0;i<2;i++)assert.equal((await (await request('table/delete',player,removeOwn)).json()).balance,beforeRefund+own.initial)
    assert.equal((await (await request('statistics',player)).json()).stats.played,2)
    const short={...pendingBan,id:randomUUID(),until:Date.now()+3600_000}
    assert.equal((await request('admin/status',admin,short)).status,200)
    const db=new DatabaseSync(database)
    try {db.prepare('UPDATE player_bans SET until=? WHERE lifted_at IS NULL').run(Date.now()-1000)} finally {db.close()}
    assert.equal((await signIn()).status,200)
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    rmSync(folder,{recursive:true,force:true})
  }
})
