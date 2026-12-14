import { useEffect, useRef, useState } from 'react'
import { AdminRooms } from './admin-rooms.tsx'
import { api, operationId } from './client.ts'
import { difficulties, type AdminProfile, type AuditItem, type Defaults, type Difficulty, type LedgerItem, type Summary } from './local-game.ts'
import type { Profile } from './profile.ts'
import { TableFields } from './bot-setup.tsx'
import { avatars } from './preferences.ts'
import { version } from './version.ts'

const format = (n: number) => n.toLocaleString('ru-RU')
const date = (n: number) => new Date(n).toLocaleString('ru-RU')
const signed = (n: number) => (n>0?'+':'')+format(n)
export const lessonCount = (profile:Profile) => Number(profile.basicsDone)+Number(profile.combinationDone)+profile.lessons.length

export function RoundMetrics({stats}:{stats:Summary['stats']}) {
  const {played,won}=stats
  const metrics=[['Сыграно',played],['Победы',won],['Доля побед',played?Math.round(won/played*100)+'%':'0%']]
  return <div className="metric-grid">{metrics.map(([label,value])=><div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
}

export function RoundHistory({history,onPlay,disabled,total=history.length,all=false,onAll,onReplay}:{history:Summary['history'];onPlay?:()=>void;disabled?:boolean;total?:number;all?:boolean;onAll?:()=>void;onReplay?:(hand:Summary['history'][number])=>void}) {
  const [expanded,setExpanded]=useState(false)
  const [fullHistory,setFullHistory]=useState<Summary['history']|null>(null)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(!all||total<=history.length)return
    const controller=new AbortController()
    void api<Summary>('statistics?history=all',{signal:controller.signal}).then(result=>setFullHistory(result.history))
      .catch(()=>{if(!controller.signal.aborted)setError('Не удалось загрузить всю историю. Показываем последние записи.')})
    return ()=>controller.abort()
  },[all,total,history.length])
  async function toggleHistory() {
    if(expanded){setExpanded(false);return}
    if(total<=history.length||fullHistory?.length===total){setExpanded(true);return}
    setLoading(true)
    setError('')
    try {
      const result=await api<Summary>('statistics?history=all')
      setFullHistory(result.history)
      setExpanded(true)
    } catch {setError('Не удалось загрузить полную историю. Повторите попытку.')}
    finally {setLoading(false)}
  }
  const visible=(expanded||all)?(total>history.length?fullHistory??history:history):history.slice(0,3)
  return <section className="profile-block"><div className="rounds-heading"><h3>{all?'Раздачи':'Последние раздачи'}</h3>{onAll&&history.length>0&&<button className="secondary" onClick={onAll}>Вся история</button>}</div>
    {history.length ? <><ul className="local-list rounds-list">{visible.map(hand=><li key={hand.id}><details>
      <summary><span>{({win:'Победа',loss:'Поражение',split:'Делёж'})[hand.outcome]} · {signed(hand.net)} фишек</span><small>{date(hand.date)}</small></summary>
      <small>{hand.kind==='lesson'?'Учебная раздача':hand.kind==='friends'?'Игра с друзьями':'Обычная игра'} · {hand.opponents.join(', ')}</small>
    </details>{onReplay&&<button className="secondary" onClick={()=>onReplay(hand)}>{hand.replay?'Разобрать раздачу':'Посмотреть итог'}</button>}</li>)}</ul>{!onAll&&!all&&history.length>3&&<button className="secondary" disabled={loading} aria-expanded={expanded} onClick={()=>void toggleHistory()}>{loading?'Загружаем…':expanded?'Свернуть историю':'Открыть полную историю'}</button>}{error&&<p role="alert">{error}</p>}</>
      : <><p>Сыграйте первую раздачу, чтобы появилась статистика.</p>{onPlay&&<button className="secondary" disabled={disabled} onClick={onPlay}>Сыграть первую раздачу</button>}</>}
  </section>
}

export function PlayerStats({summary}:{summary:Summary}) {
  return <div className="local-stack"><RoundMetrics stats={summary.stats}/>
    <p>Обычная игра: {signed(summary.stats.net)} фишек · Учебных раздач: {summary.lessons.played}</p>
    <RoundHistory history={summary.history}/>
  </div>
}

type Overview={profiles:AdminProfile[];totalProfiles:number;activeRooms:number;played:number;popularity:{difficulty:Difficulty;total:number}[];journal:AuditItem[];defaults:Defaults}
type Ban = { id:number; actor:string; date:number; reason:string; until:number|null; lifted_at:number|null; lifted_by:string|null; lift_reason:string|null }
type Detail=Summary & AdminProfile & {profile:Profile;ledger:LedgerItem[];ban:Ban|null;bans:Ban[]}
const banTerm = (ban:Ban) => ban.until === null ? 'Бессрочно' : 'До ' + date(ban.until)
export function AdminPanel({ onDefaults, account }: {onDefaults:()=>void;account:string}) {
  const [overview,setOverview]=useState<Overview|null>(null)
  const [config,setConfig]=useState<Defaults|null>(null)
  const [detail,setDetail]=useState<Detail|null>(null)
  const [name,setName]=useState('')
  const [search,setSearch]=useState('')
  const [days,setDays]=useState('0')
  const [revision,setRevision]=useState(0)
  const [delta,setDelta]=useState('')
  const [chipReason,setChipReason]=useState('')
  const [statusReason,setStatusReason]=useState('')
  const [timed,setTimed]=useState(false)
  const [until,setUntil]=useState('')
  const [configReason,setConfigReason]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [tab,setTab]=useState('Обзор')
  const [success,setSuccess]=useState('')
  const sections=['Обзор','Игроки','Фишки','Комнаты','Журнал']
  const operations=useRef(new Map<string,string>())

  useEffect(()=>{
    const controller=new AbortController()
    void api<Overview>('admin/overview?'+new URLSearchParams({search,days}),{signal:controller.signal}).then(value=>{
      setOverview(value)
      setConfig(current=>current??value.defaults)
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message)})
    return ()=>controller.abort()
  },[search,days,revision])
  useEffect(()=>{
    if(!name)return
    const controller=new AbortController()
    void api<Detail>('admin/player?'+new URLSearchParams({name}),{signal:controller.signal}).then(setDetail)
      .catch(err=>{if(!controller.signal.aborted)setError(err.message)})
    return ()=>controller.abort()
  },[name,revision])

  async function submit(path:string, data:object, onSuccess:()=>void) {
    if(busy)return
    const key=path+JSON.stringify(data)
    const id=operations.current.get(key)??operationId()
    operations.current.set(key,id)
    setBusy(true);setError('');setSuccess('')
    try {
      const result=await api<Summary>('admin/'+path,{data:{...data,id}})
      setSuccess(path==='chips'?'Баланс обновлён: '+format(result.balance)+' фишек.':'Изменения сохранены.')
      operations.current.delete(key)
      onSuccess()
      setRevision(value=>value+1)
    } catch (reason) {setError((reason as Error).message)}
    finally {setBusy(false)}
  }
  return <main className="app-content local-page">
    <div className="page-intro"><div><h1>Управление игрой</h1><p>Версия {version}</p></div></div>
    {error&&<p role="alert" className="local-error">{error}</p>}
    <nav className="admin-tabs" aria-label="Разделы управления">{sections.map(section=><button key={section} className="secondary" aria-current={tab===section?'page':undefined} onClick={()=>setTab(section)}>{section}</button>)}</nav>
    {success&&<p className="balance-update" role="status">{success}</p>}
    <div className="local-panels admin-panels">
      {tab==='Обзор' && <section className="side-panel local-stack"><h2>Сводка</h2>
        <label>Период для раздач и журнала<select value={days} onChange={e=>setDays(e.target.value)}>
          <option value="0">За всё время</option><option value="7">За 7 дней</option><option value="30">За 30 дней</option><option value="90">За 90 дней</option>
        </select></label>
        {overview&&<><div className="metric-grid">{[['Профили',overview.totalProfiles],['Раздачи',overview.played],['Активные комнаты',overview.activeRooms]].map(([label,value])=><div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
          <p>Сложность: {overview.popularity.map(p=>difficulties[p.difficulty]+' '+p.total).join(' · ')||'пока нет данных'}</p></>}
        <div className="action-buttons"><button onClick={()=>setTab('Фишки')}>Изменить баланс</button><button onClick={()=>setTab('Комнаты')}>Настроить комнаты</button></div>
      </section>}
      {tab==='Комнаты'&&<AdminRooms onChange={()=>setRevision(value=>value+1)}/>}
      {tab==='Комнаты'&&config&&<details className="side-panel"><summary>Настройки новых комнат</summary><form className="side-panel bot-setup" onSubmit={e=>{e.preventDefault();void submit('defaults',{...config,reason:configReason},()=>{setConfigReason('');onDefaults()})}}>
        <label>Стартовый баланс новых игроков<input type="number" required min="0" max="1000000" value={config.balance} onChange={e=>setConfig({...config,balance:Number(e.target.value)})}/></label>
        <TableFields table={config.table} update={table=>setConfig({...config,table})}/>
        <label>Причина изменения настроек<input required minLength={2} maxLength={300} value={configReason} onChange={e=>setConfigReason(e.target.value)}/></label>
        <button className="primary" disabled={busy}>Сохранить настройки</button>
      </form></details>}
      {(tab==='Игроки'||tab==='Фишки')&&<section className="side-panel local-stack"><h2>{tab==='Игроки'?'Выберите игрока':'Чей баланс изменить?'}</h2>
        <label>Поиск по имени<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <ul className="local-list">{overview?.profiles.map(player=><li key={player.name} className="admin-player"><span className="profile-avatar" aria-hidden="true">{player.avatar??avatars[0]}</span><button className="secondary" aria-pressed={name===player.name} onClick={()=>{if(name===player.name)return;setName(player.name);setDetail(null);setDelta('');setChipReason('');setStatusReason('');setTimed(false);setUntil('')}}>{player.name}</button><small>{player.disabled?'Заблокирован':'Активен'} · {format(player.balance)} фишек</small></li>)}</ul>
        {detail&&<article className="profile-block local-stack"><h3>{detail.name} · {detail.role==='admin'?'Администратор':'Игрок'}</h3>
          <p>Пройдено уроков {lessonCount(detail.profile)} / 5</p>
          {tab==='Игроки'&&<PlayerStats summary={detail}/>}
          <p>Баланс {format(detail.balance)} фишек</p>
          {tab==='Фишки'&&<form className="local-stack" onSubmit={e=>{e.preventDefault();if(!window.confirm('Изменить баланс с '+format(detail.balance)+' до '+format(detail.balance+Number(delta))+'?'))return;void submit('chips',{name,delta:Number(delta),balance:detail.balance,reason:chipReason},()=>{setDelta('');setChipReason('')})}}>
            <h3>Изменить баланс</h3>
            <label>Фишки со знаком плюс или минус<input required type="number" value={delta} onChange={e=>setDelta(e.target.value)}/></label>
            <label>Комментарий к операции<input required minLength={2} maxLength={300} value={chipReason} onChange={e=>setChipReason(e.target.value)}/></label>
            <p>Сейчас {format(detail.balance)} → После {format(detail.balance+Number(delta))}</p>
            <button className="primary" disabled={busy||!Number(delta)||detail.balance+Number(delta)<0}>Применить к балансу</button>
          </form>}
          {tab==='Игроки'&&<>
            <h3>Блокировка</h3>
            {detail.ban?<p>{banTerm(detail.ban)} · {detail.ban.reason}</p>:<p>Профиль активен.</p>}
            {detail.name!==account&&<form className="local-stack" onSubmit={event=>{
              event.preventDefault()
              const disabled=!detail.disabled
              void submit('status',{name,disabled,reason:statusReason,until:disabled&&timed?new Date(until).getTime():null},()=>{setStatusReason('');setUntil('');setTimed(false)})
            }}>
              {!detail.disabled&&<label>Срок блокировки<select value={timed?'dated':'forever'} onChange={event=>setTimed(event.target.value==='dated')}>
                <option value="forever">Бессрочно</option><option value="dated">До выбранной даты</option>
              </select></label>}
              {!detail.disabled&&timed&&<label>Дата и время окончания<input type="datetime-local" value={until} required onChange={event=>setUntil(event.target.value)}/></label>}
              <label>Причина<input required minLength={2} maxLength={300} value={statusReason} onChange={event=>setStatusReason(event.target.value)}/></label>
              <button className={detail.disabled?'secondary':'fold-button'} disabled={busy}>{detail.disabled?'Снять блокировку':'Заблокировать'}</button>
            </form>}
            {detail.bans.length>0&&<details><summary>История блокировок</summary><ul className="local-list">{detail.bans.map(ban=><li key={ban.id}>
              <strong>{banTerm(ban)} · {ban.reason}</strong>
              <small>{date(ban.date)} · {ban.actor}</small>
              {ban.lifted_at&&<small>Снята {date(ban.lifted_at)} · {ban.lifted_by} · {ban.lift_reason}</small>}
            </li>)}</ul></details>}
          </>}
          <h3>Операции с фишками</h3><ul className="local-list">{detail.ledger.map(row=><li key={row.id}><strong>{signed(row.delta)} → {format(row.balance)} · {row.reason}</strong><small>{date(row.date)} · {row.actor}</small></li>)}</ul>
        </article>}
      </section>}
      {tab==='Журнал'&&<section className="side-panel local-stack"><h2>Журнал действий</h2>
      <label>Период журнала<select value={days} onChange={e=>setDays(e.target.value)}><option value="0">За всё время</option><option value="7">За 7 дней</option><option value="30">За 30 дней</option><option value="90">За 90 дней</option></select></label>
        {!overview?.journal.length && <p>Записей пока нет.</p>}
        <ul className="local-list">{overview?.journal.map((event,index)=><li key={index}><strong>{event.actor} · {event.kind} · {event.target}</strong><small>{date(event.date)} · {event.reason}</small></li>)}</ul>
      </section>}
    </div>
  </main>
}
