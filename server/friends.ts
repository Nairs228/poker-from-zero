import { randomInt, randomUUID } from 'node:crypto'
import { deckShuffled } from '../src/cards.ts'
import { act, startHand, type Action, type Game } from '../src/engine.ts'
import type { FriendRoom } from '../src/friend-model.ts'
import { difficulties, type Difficulty } from '../src/local-game.ts'
import { playBot } from '../src/training.ts'
import type { User } from './local-store.ts'
import { HttpError } from './http.ts'

type Member = { key: string | null; name: string; seen: number }
type Room = {
  code: string; members: Member[]; capacity: number; difficulty: Difficulty
  touched: number; version: number; handId?:string; game: Game | null
}
const fail = (status: number, message: string): never => { throw new HttpError(status,message) }
const deck = () => deckShuffled(() => randomInt(0,2**32) / 2**32)

export function friendTables(store:{
  loadFriendRooms:()=>unknown[]
  saveFriendRoom:(code:string,state:unknown)=>void
  dropFriendRoom:(code:string)=>void
  friendHand:(key:string,id:string,game:Game,difficulty:Difficulty)=>void
}) {
  const rooms = new Map<string,Room>()
  const membership = new Map<string,Room>()
  function remove(room: Room) {
    store.dropFriendRoom(room.code)
    rooms.delete(room.code)
    for (const member of room.members) if (member.key) membership.delete(member.key)
  }
  function snapshot(room: Room, user: Pick<User,'key'>, touch=true): FriendRoom {
    const now=Date.now()
    const own=room.members.findIndex(member=>member.key===user.key)
    if(touch){room.members[own].seen=now;room.touched=now}
    const game=room.game
    const length=room.members.length
    const order=room.members.map((_,index)=>(own+index)%length)
    const seat=(index:number)=>(index-own+length)%length
    const result=game?.result
    // Put the viewer at the bottom of the table and explicitly redact the deck and opponents' hands.
    const visible:Game|null=game && {
      ...game, deck:[], dealer:seat(game.dealer), small:seat(game.small), big:seat(game.big),
      turn:game.turn===null?null:seat(game.turn),
      players:order.map(index=>({...game.players[index],hole:index===own||result?.hands[index]?game.players[index].hole:[]})),
      history:game.history.map(event=>event.kind==='street'?event:{...event,seat:seat(event.seat)}),
      result:result&&{...result,hands:order.map(index=>result.hands[index]),
        pots:result.pots.map(pot=>({...pot,eligible:pot.eligible.map(seat),winners:pot.winners.map(seat),awards:pot.awards.map(award=>({...award,seat:seat(award.seat)}))}))},
    }
    return {inviteOrigin:process.env.POKER_LAN_HOST ? 'http://'+process.env.POKER_LAN_HOST : undefined,code:room.code,capacity:room.capacity,host:own===0,version:room.version,game:visible,
      seats:room.members.map(member=>({name:member.name,bot:member.key===null,connected:member.key===null||now-member.seen<8000}))}
  }
  function archive(room:Room){
    if(!room.game?.result||!room.handId)return
    for(const member of room.members)if(member.key){
      const game=snapshot(room,{key:member.key},false).game!
      try { store.friendHand(member.key,room.handId,game,room.difficulty) }
      catch(error) { console.error('Could not archive LAN hand',error) }
    }
  }
  function bots(room: Room) {
    if(room.game?.turn==null||room.members[room.game.turn].key!==null)return
    const version=room.version
    setTimeout(()=>{
      if(rooms.get(room.code)!==room||room.version!==version||room.game?.turn==null)return
      room.game=playBot(room.game,room.game.turn,Math.random,undefined,room.difficulty)
      room.version++
      store.saveFriendRoom(room.code,room)
      archive(room)
      bots(room)
    },900).unref()
  }
  for(const entry of store.loadFriendRooms()) {
    const room=entry as Room
    rooms.set(room.code,room)
    for(const member of room.members)if(member.key)membership.set(member.key,room)
    archive(room)
    bots(room)
  }
  function request(user: User, action: string, data?: Record<string,unknown>) {
    if(!data) {
      if(action!=='room')return fail(404,'Запрос не найден')
      const room=membership.get(user.key)
      return room?snapshot(room,user):null
    }
    if(action==='create'||action==='join') {
      for(const room of rooms.values())if(Date.now()-room.touched>7200_000)remove(room)
      const current=membership.get(user.key)
      if(current){
        if(action==='create'||String(data.code).trim()===current.code)return snapshot(current,user)
        return fail(409,'Сначала выйдите из текущей комнаты')
      }
      const member={key:user.key,name:user.name,seen:Date.now()}
      if(action==='create') {
        const {capacity,botCount,difficulty}=data
        if(typeof capacity!=='number'||![2,3,4].includes(capacity)||typeof botCount!=='number'||!Number.isInteger(botCount)
          ||botCount<0||botCount>=capacity||typeof difficulty!=='string'||!Object.hasOwn(difficulties,difficulty))
          return fail(400,'Проверьте количество мест и ботов')
        if(rooms.size>=100)return fail(409,'Слишком много открытых комнат')
        let code:string
        do {code=String(randomInt(100000,1000000))} while(rooms.has(code))
        const room:Room={code,members:[member,...Array.from({length:botCount},(_,index)=>({key:null,name:'Бот '+(index+1),seen:0}))],
          capacity,difficulty:difficulty as Difficulty,game:null,touched:Date.now(),version:0}
        rooms.set(code,room)
        membership.set(user.key,room)
        store.saveFriendRoom(room.code,room)
        return snapshot(room,user)
      }
      const room=rooms.get(String(data.code).trim())
      if(!room)return fail(404,'Комната с таким кодом не найдена')
      if(room.game||room.members.length>=room.capacity)return fail(409,'Мест нет или игра уже началась')
      room.members.push(member)
      room.version++
      membership.set(user.key,room)
      store.saveFriendRoom(room.code,room)
      return snapshot(room,user)
    }
    const room=membership.get(user.key)
    if(!room||room.code!==data.code)return fail(404,'Комната закрыта')
    const seat=room.members.findIndex(member=>member.key===user.key)
    if(action==='leave') {
      if(seat===0)remove(room)
      else if(room.game&&!room.game.result)return fail(409,'Выйти можно после раздачи')
      else {room.members.splice(seat,1);membership.delete(user.key);room.game=null;room.version++;store.saveFriendRoom(room.code,room)}
      return null
    }
    if(room.version!==data.version)return snapshot(room,user)
    if(action==='fill') {
      if(seat!==0||room.game)return fail(409,'Добавить ботов можно до начала раздачи')
      while(room.members.length<room.capacity) {
        const number=room.members.filter(member=>member.key===null).length+1
        room.members.push({key:null,name:'Бот '+number,seen:0})
      }
      room.version++
      store.saveFriendRoom(room.code,room)
      return snapshot(room,user)
    }
    if(action==='start') {
      if(seat!==0||room.members.length<2||room.game&&!room.game.result)return fail(409,'Начать раздачу сейчас нельзя')
      const previous=room.game
      const reset=!previous||previous.players.filter(player=>player.stack>0).length<2
      room.handId=randomUUID()
      room.game=startHand(room.members.map((member,index)=>({name:member.name,stack:reset?1000:previous!.players[index].stack})),previous?.dealer??-1,deck())
    } else if(action==='act') {
      if(!room.game||room.game.turn!==seat)return fail(409,'Сейчас ход другого игрока')
      const move=data.move as Action|undefined
      if(!move||!['fold','check','call','bet','raise'].includes(move.kind))return fail(400,'Недопустимый ход')
      try { room.game=act(room.game,seat,move) }
      catch(error){return fail(400,(error as Error).message)}
    } else return fail(404,'Запрос не найден')
    room.version++
    store.saveFriendRoom(room.code,room)
    archive(room)
    bots(room)
    return snapshot(room,user)
  }
  return Object.assign(request,{close:()=>rooms.clear()})
}
