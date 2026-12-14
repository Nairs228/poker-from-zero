import { useState } from 'react'
import { difficulties, teachingTable, type TableSettings } from './local-game.ts'
import { seats } from './training.ts'

const tones = {easy:'Боты редко повышают ставки.',medium:'Боты чередуют повышения и уравнивания.',hard:'Боты чаще повышают с хорошими картами.'}
const speeds = {slow:'Медленно',normal:'Обычно',fast:'Быстро'}
const chips = (value:number) => Number.isFinite(value)&&value>0?value.toLocaleString('ru-RU'):'—'
const fields = [['stack','Стартовый стек',100,1_000_000],['small','Малый блайнд',1,200_000],['big','Большой блайнд',2,200_000]] as const
type Field = typeof fields[number][0]

function errorsFor(table:TableSettings,balance:number|null): Partial<Record<Field,string>> {
  const errors:Partial<Record<Field,string>>={}
  if(!Number.isInteger(table.stack)||table.stack<100||table.stack>1_000_000)errors.stack='Введите целое число от 100 до 1 000 000.'
  else if(balance!==null&&table.stack>balance)errors.stack='Стартовый стек превышает доступный баланс.'
  if(!Number.isInteger(table.small)||table.small<1)errors.small='Введите целое число от 1.'
  else if(table.big>=2&&table.small>=table.big)errors.small='Малый блайнд должен быть меньше большого.'
  if(!Number.isInteger(table.big)||table.big<2)errors.big='Введите целое число от 2.'
  else if(table.stack>=100&&table.big>Math.floor(table.stack/5))errors.big='Большой блайнд не может превышать пятую часть стека.'
  return errors
}

export function TableFields({ table, update, errors = {} }: { table: TableSettings; update: (next: TableSettings) => void; errors?:Partial<Record<Field,string>> }) {
  return <>
    <fieldset className="setup-fieldset"><legend>Соперники</legend>
      <div className="bot-fields">
        <label>Число ботов<select value={table.count} onChange={event => update({...table,count:Number(event.target.value)})}>{[1,2,3].map(count=><option key={count}>{count}</option>)}</select></label>
        <label>Сложность<select value={table.difficulty} onChange={event=>update({...table,difficulty:event.target.value as TableSettings['difficulty']})}>
          {Object.entries(difficulties).map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </select></label>
        <label>Скорость ходов<select value={table.pace} onChange={event=>update({...table,pace:event.target.value as TableSettings['pace']})}>
          {Object.entries(speeds).map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </select></label>
      </div>
      <p>{tones[table.difficulty]}</p>
    </fieldset>
    <fieldset className="setup-fieldset"><legend>Фишки и блайнды</legend>
      <div className="bot-fields">{fields.map(([key,label,min,max])=><label key={key}>{label}<input type="number" required min={min} max={max} step={1} value={table[key]||''}
        aria-invalid={!!errors[key]} aria-describedby={errors[key]?'setup-error-'+key:undefined}
        onChange={event=>update({...table,[key]:Number(event.target.value)})}/>
        {errors[key]&&<small className="setup-error" id={'setup-error-'+key}>{errors[key]}</small>}
      </label>)}</div>
    </fieldset>
    <label className="hint-switch"><input type="checkbox" role="switch" checked={table.hints} onChange={event=>update({...table,hints:event.target.checked})}/> Подсказки</label>
  </>
}

export function BotSetup({ table, update, start, balance, busy, last, name, setName }: {
  table:TableSettings; update:(next:TableSettings)=>void; start:()=>void; balance:number|null; busy:boolean; last:TableSettings|null; name:string; setName:(name:string)=>void
}) {
  const [preset,setPreset]=useState('')
  const errors=errorsFor(table,balance)
  const invalid=Object.keys(errors).length>0
  function apply(label:string,settings:TableSettings) {
    update(settings)
    setPreset(label)
  }
  return <main className="app-content local-page setup-page">
    <div className="page-intro"><div><h1>Создать комнату</h1><p>{balance===null?'Загружаем баланс…':'Доступно фишек: '+balance.toLocaleString('ru-RU')}</p></div></div>
    <form className="room-setup-layout" onSubmit={event=>{event.preventDefault();if(!invalid&&!busy&&balance!==null)start()}}>
      <div className="side-panel bot-setup">
        <div className="action-buttons">
          <button type="button" className="secondary" aria-pressed={preset==='Учебный стол'} onClick={()=>apply('Учебный стол',teachingTable)}>Учебный стол</button>
          {last&&<button type="button" className="secondary" aria-pressed={preset==='Последние настройки'} onClick={()=>apply('Последние настройки',last)}>Последние настройки</button>}
        </div>
        {preset&&<p role="status">{preset} · {table.count} бота · {difficulties[table.difficulty]} · {speeds[table.pace]} · стек {chips(table.stack)} · {chips(table.small)} / {chips(table.big)} · подсказки {table.hints?'включены':'выключены'}</p>}
        <fieldset className="setup-fieldset"><legend>Комната</legend>
          <label>Название комнаты<input value={name} onChange={event=>setName(event.target.value)} maxLength={60} placeholder="Стол с ботами"/></label>
        </fieldset>
        <div className="stack-choices" role="group" aria-label="Быстрый выбор стартового стека">
          {[500,1000,2500].map(amount=><button key={amount} type="button" className="stack-choice" aria-pressed={table.stack===amount}
            disabled={balance===null||balance<amount} onClick={()=>{setPreset('');update({...table,stack:amount})}}>
            <span className="lobby-chip" aria-hidden="true">♠</span><strong>{chips(amount)}</strong><small>фишек</small>
          </button>)}
        </div>
        <TableFields table={table} update={next=>{setPreset('');update(next)}} errors={errors}/>
      </div>
      <aside className="side-panel setup-preview" aria-label="Предпросмотр стола">
        <h2>{name.trim()||'Стол с ботами'}</h2>
        <div className={'setup-felt setup-seats-'+table.count}>
          {seats.slice(0,table.count+1).map((player,index)=><div className={'setup-seat setup-seat-'+index} key={index}><span aria-hidden="true">{index?'♣':'♠'}</span>{index?player.name:'Вы'}</div>)}
        </div>
        <dl aria-live="polite"><div><dt>Фишек за столом</dt><dd>{chips(table.stack)}</dd></div><div><dt>Блайнды</dt><dd>{chips(table.small)} / {chips(table.big)}</dd></div></dl>
      </aside>
      <button className="primary setup-start" disabled={busy||invalid||balance===null}>Начать игру</button>
    </form>
  </main>
}
