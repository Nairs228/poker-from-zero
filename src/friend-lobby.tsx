import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from './client.ts'
import type { Action } from './engine.ts'
import type { FriendRoom } from './friend-model.ts'
import { difficulties } from './local-game.ts'

export function FriendLobby({ render }: {render:(room:FriendRoom, play:(move:Action)=>void, next:()=>void, busy:boolean)=>ReactNode}) {
  const [room,setRoom]=useState<FriendRoom|null>(null)
  const [form,setForm]=useState<'create'|'join'|null>(()=>new URLSearchParams(location.search).has('code')?'join':null)
  const [code,setCode]=useState(()=>new URLSearchParams(location.search).get('code')??'')
  const [capacity,setCapacity]=useState(4)
  const [botCount,setBotCount]=useState(1)
  const [difficulty,setDifficulty]=useState('medium')
  const [busy,setBusy]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const [connected,setConnected]=useState(true)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const pending=useRef(false)
  const revision=useRef(0)
  useEffect(()=>{
    let active=true
    let polling=false
    async function refresh() {
      if(pending.current||polling)return
      const request=revision.current
      polling=true
      try {
        const value=await api<FriendRoom|null>('friends/room')
        if(active&&request===revision.current){
          setRoom(value);setConnected(true);setLoaded(true)
        }
      } catch(reason) {
        if(active&&request===revision.current){
          setConnected(false)
          if(reason instanceof ApiError&&reason.status===401){setRoom(null);setError(reason.message)}
        }
      } finally {polling=false}
    }
    void refresh()
    const timer=setInterval(refresh,1400)
    window.addEventListener('focus',refresh)
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[])
  async function send(command:string,data:object={}) {
    if(pending.current)return
    pending.current=true
    revision.current++
    setBusy(true);setError('')
    try {
      const roomAfter=await api<FriendRoom|null>('friends/'+command,{data:{code:room?.code??code,version:room?.version,...data}})
      setRoom(roomAfter)
      setForm(null)
      setConnected(true)
      setNotice('')
    } catch(reason){setError((reason as Error).message)}
    finally{pending.current=false;setBusy(false)}
  }
  const link=room&&(room.inviteOrigin??location.origin)+import.meta.env.BASE_URL+'play?code='+room.code
  async function copy() {
    if(!link)return
    try {
      await navigator.clipboard.writeText(link)
      setNotice('Ссылка скопирована')
    } catch {
      const field=document.querySelector<HTMLInputElement>('#friend-invite')
      field?.select()
      setNotice(document.execCommand('copy')?'Ссылка скопирована':'Выделенная ссылка готова к копированию')
    }
  }
  return <section className="friend-lobby local-stack" aria-label="Игра с друзьями">
    {!room && <div className="side-panel local-stack">
      <h2>Игра с друзьями</h2>
      <p>Одна домашняя Wi-Fi-сеть. Фишки за этим столом отдельные от баланса профиля.</p>
      <div className="action-buttons">
        <button className="primary" disabled={!loaded||busy} onClick={()=>setForm('create')}>Создать комнату</button>
        <button className="secondary" disabled={!loaded||busy} onClick={()=>setForm('join')}>Войти по коду</button>
      </div>
      {form==='create'&&<form className="local-stack" onSubmit={event=>{event.preventDefault();void send('create',{capacity,botCount,difficulty})}}>
        <label>Мест за столом<select value={capacity} onChange={event=>{const n=Number(event.target.value);setCapacity(n);setBotCount(Math.min(botCount,n-1))}}>
          {[2,3,4].map(n=><option key={n}>{n}</option>)}</select></label>
        <label>Количество ботов<select value={botCount} onChange={event=>setBotCount(Number(event.target.value))}>
          {Array.from({length:capacity},(_,n)=><option key={n}>{n}</option>)}</select></label>
        {botCount>0&&<label>Сложность ботов<select value={difficulty} onChange={event=>setDifficulty(event.target.value)}>
          {Object.entries(difficulties).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>}
        <button className="primary" disabled={busy}>Получить код</button>
      </form>}
      {form==='join'&&<form className="local-stack" onSubmit={event=>{event.preventDefault();void send('join')}}>
        <label>Код комнаты<input value={code} onChange={event=>setCode(event.target.value)} required pattern="[0-9]{6}" maxLength={6} inputMode="numeric"/></label>
        <button className="primary" disabled={busy}>Присоединиться</button>
      </form>}
    </div>}
    {!connected&&<p role="status">Связь прервалась. Восстанавливаем подключение…</p>}
    {error&&<p role="alert">{error}</p>}
    {room&&<>
      <section className="side-panel local-stack friend-room-panel">
        <h2>Комната {room.code}</h2>
        <div className={'friend-room-layout'+(!room.game?' friend-room-waiting':'')}>
          <ul className="local-list friend-seats" aria-label="Места за столом">{Array.from({length:room.capacity},(_,index)=>{
            const player=room.seats[index]
            return <li key={index} data-seat-state={!player?'empty':player.bot?'bot':player.connected?'ready':'away'}>
              <span className="seat-emblem" aria-hidden="true">{!player?'+':player.bot?'♣':player.name.slice(0,1).toUpperCase()}</span>
              <div><strong>{player?.name??'Свободное место'}</strong>
                <small>{!player?'Свободно':player.bot?'Бот':player.connected?'Подключён':'Нет связи'}</small></div>
              {player?.connected&&<span className="seat-online" aria-hidden="true">✓</span>}
            </li>
          })}</ul>
          {!room.game&&<div className="friend-invite">
            <label>Ссылка на комнату<input id="friend-invite" readOnly value={link||''}/></label>
            <button className="secondary" onClick={()=>void copy()}>Скопировать приглашение</button>
            {notice&&<p role="status">{notice}</p>}
          </div>}
        </div>
        <div className="action-buttons">
          {!room.game&&room.host&&room.seats.length<room.capacity&&<button className="secondary" disabled={busy||!connected} onClick={()=>void send('fill')}>Заполнить места ботами</button>}
          {!room.game&&room.host&&<button className="primary" disabled={busy||!connected||room.seats.length<2} onClick={()=>void send('start')}>Начать раздачу</button>}
          {!room.game&&!room.host&&<p>Ожидаем, когда хозяин начнёт раздачу.</p>}
          <button className="secondary" disabled={busy||!room.host&&!!room.game&&!room.game.result} onClick={()=>{
            if(!room.host||!room.game||window.confirm('Закрыть комнату для всех участников?'))void send('leave')
          }}>{room.host?'Закрыть комнату':'Покинуть комнату'}</button>
        </div>
      </section>
      {room.game&&render(room,move=>void send('act',{move}),()=>void send('start'),busy||!connected)}
    </>}
  </section>
}
