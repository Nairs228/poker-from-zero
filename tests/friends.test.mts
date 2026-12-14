import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { AddressInfo } from 'node:net'
import { pokerServer } from '../server/index.ts'
import { legalActions } from '../src/engine.ts'
import type { FriendRoom } from '../src/friend-model.ts'

test('mixed LAN room: joining, redaction, resume and stale actions',async()=>{
  const server=pokerServer()
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/'
  const request=(path:string,cookie?:string,data?:object)=>fetch(url+path,{
    method:data?'POST':'GET',headers:{...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},
    body:data?JSON.stringify(data):undefined,
  })
  async function register(name:string) {
    return (await request('account/register',undefined,{name,password:'test friends password'})).headers.get('set-cookie')!.split(';')[0]
  }
  async function room(cookie:string,action='room',data?:object):Promise<FriendRoom> {
    const response=await request('friends/'+action,cookie,data)
    assert.equal(response.status,200,await response.clone().text())
    return response.json()
  }
  try{
    assert.equal((await request('friends/room')).status,401)
    const host=await register('Host')
    const guest=await register('Guest')
    const other=await register('Other')
    const lobby=await room(host,'create',{capacity:3,botCount:1,difficulty:'easy'})
    assert.match(lobby.code,/^[0-9]{6}$/)
    await room(guest,'join',{code:lobby.code})
    const ready=await room(host)
    const started=await room(host,'start',{code:ready.code,version:ready.version})
    assert.equal(started.game!.deck.length,0)
    assert.equal(started.game!.players[0].hole.length,2)
    assert.equal(started.game!.players[1].hole.length,0)
    assert.equal(started.game!.players[2].hole.length,0)
    const guestRoom=await room(guest)
    assert.equal(guestRoom.game!.players[0].name,'Guest')
    assert.deepEqual((await room(guest)).game!.players[0].hole,guestRoom.game!.players[0].hole)
    assert.equal(await (await request('friends/room',other)).json(),null)
    assert.equal((await request('friends/join',other,{code:ready.code})).status,409)
    let replayed=false
    for(let i=0;i<60;i++){
      const hosts=await room(host)
      if(hosts.game!.result){
        assert.ok(replayed)
        const stats=await (await request('statistics',guest)).json()
        assert.equal(stats.stats.played,0)
        assert.equal(stats.history[0].kind,'friends')
        const archived=await (await request('table/replay?id='+stats.history[0].id,guest)).json()
        assert.equal(archived.players[0].name,'Guest')
        assert.deepEqual(archived.deck,[])
        assert.equal(await (await request('table/replay?id='+stats.history[0].id,other)).json(),null)
        assert.equal(hosts.game!.players.reduce((sum,p)=>sum+p.stack,0),3000)
        return
      }
      const guests=await room(guest)
      const current=hosts.game!.turn===0?hosts:guests.game!.turn===0?guests:null
      if(!current){await new Promise(resolve=>setTimeout(resolve,950));continue}
      const cookie=current.host?host:guest
      const legal=legalActions(current.game!,0)!
      const data={code:current.code,version:current.version,move:{kind:legal.check?'check':'call'}}
      const after=await room(cookie,'act',data)
      const repeated=await room(cookie,'act',data)
      assert.equal(repeated.version,after.version)
      assert.deepEqual(repeated.game,after.game)
      replayed=true
    }
    assert.fail('Hand did not end')
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
