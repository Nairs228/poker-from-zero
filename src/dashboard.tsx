import { useRef, useState } from 'react'
import { defaultPreferences, type Preferences } from './preferences.ts'
import type { SavedTable } from './local-game.ts'
import { streetNames } from './training.ts'

export function SavedRoom({table,resume,remove,busy}:{table:SavedTable;resume?:()=>void;remove?:()=>void;busy?:boolean}) {
  const phase=table.game.result?'Раздача завершена':streetNames[table.game.street]
  return <section className="side-panel saved-room">
    <div><h2>{table.name??'Сохранённая комната'}</h2><p>{phase} · {table.settings.count} {table.settings.count===1?'бот':'бота'} · Стек {table.game.players[0].stack.toLocaleString('ru-RU')}</p></div>
    {(resume||remove)&&<div className="action-buttons">{resume&&<button className="primary" disabled={busy} onClick={resume}>Продолжить игру</button>}{remove&&<button className="secondary" disabled={busy} onClick={remove}>Удалить комнату</button>}</div>}
  </section>
}

export function DoorArt({type}:{type:'cards'|'chips'}) {
  return <span aria-hidden="true" className={'door-art '+type}>
    {type==='cards'?<><i>K<span>♣</span></i><i>A<span>♦</span></i></>:<><i/><i/><i/></>}
  </span>
}


const tempoLabels = { slow: 'Медленно', normal: 'Обычно', fast: 'Быстро', minimum: 'Минимум' } as const
const settingsGroups = [
  { id: 'game', title: 'Игровой процесс', description: 'Подсказки и скорость соперников', icon: '♠' },
  { id: 'looks', title: 'Внешний вид', description: 'Размер карт за столом и в уроках', icon: '♦' },
  { id: 'motion', title: 'Анимации', description: 'Раздача, переворот карт и фишки', icon: '✦' },
] as const
type Group = typeof settingsGroups[number]

export function SettingsPage({preferences,hints,update,reset,syncError,retry}:{preferences:Preferences;hints:boolean;update:(p:Preferences)=>void;reset:()=>void;syncError:string;retry:()=>void}) {
  const [confirm,setConfirm]=useState(false)
  const [status,setStatus]=useState('')
  const [group,setGroup]=useState<Group>(settingsGroups[0])
  const drawer=useRef<HTMLDialogElement>(null)
  const snapshot = {
    game: hints ? 'Подсказки включены' : 'Подсказки выключены',
    looks: preferences.cards === 'large' ? 'Крупные карты' : 'Обычные карты',
    motion: 'Темп · ' + tempoLabels[preferences.motion],
  }
  function change(patch:Partial<Preferences>) {
    update({...preferences,...patch})
    setStatus('')
  }
  return <main className="app-content local-page dashboard">
    <div className="page-intro"><h1>Настройки</h1></div>
    <div className="preferences-grid">
      {settingsGroups.map(item => <button key={item.id} className="side-panel game-door preference-door"
        aria-haspopup="dialog" onClick={() => { setGroup(item); drawer.current?.showModal() }}>
        <span className="icon-tile" aria-hidden="true">{item.icon}</span>
        <span><strong>{item.title}</strong><small>{item.description}</small><span className="setting-value">{snapshot[item.id]}</span></span>
        <span aria-hidden="true" className="door-chevron">›</span>
      </button>)}
    </div>
    <dialog ref={drawer} className="settings-drawer" aria-labelledby="drawer-heading" onClick={event => {
      if (event.target === event.currentTarget) drawer.current?.close()
    }}>
      <div className="local-stack drawer-body">
        <button className="secondary drawer-back" onClick={() => drawer.current?.close()}>← Назад</button>
        <h2 id="drawer-heading">{group.title}</h2>
        {group.id === 'game' && <>
          <label>Скорость ходов ботов<select aria-label="Скорость ходов ботов" value={preferences.botPace??'room'} onChange={event => change({botPace:event.target.value==='room'?null:event.target.value as Preferences['botPace']})}>
            <option value="room">Как в комнате</option>
            {(['slow','normal','fast'] as const).map(value => <option key={value} value={value}>{tempoLabels[value]}</option>)}
          </select><small>Пауза перед ходом соперника.</small></label>
          <label className="hint-switch"><input type="checkbox" role="switch" aria-label="Показывать подсказки" checked={hints} onChange={event => change({hints:event.target.checked})}/>
            <span>Показывать подсказки<small>Пояснения к действиям за столом.</small></span></label>
        </>}
        {group.id === 'looks' && <>
          <label>Размер карт<select aria-label="Размер карт" value={preferences.cards} onChange={event => change({cards:event.target.value as Preferences['cards']})}>
            <option value="normal">Обычный</option><option value="large">Крупный</option></select></label>
          <div className="card-preview" aria-label="Пример размера карт">
            <div className="card card-face"><span>A</span><b>♠</b></div>
            <div className="card card-face red"><span>Q</span><b>♥</b></div>
          </div>
        </>}
        {group.id === 'motion' && <label>Режим анимаций<select aria-label="Режим анимаций" value={preferences.motion} onChange={event => change({motion:event.target.value as Preferences['motion']})}>
          {Object.entries(tempoLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select><small>Учитывает системное уменьшение движения.</small></label>}
        <p className="setting-value" role="status">{snapshot[group.id]}</p>
      </div>
    </dialog>
    <div className="settings-footer">
      {confirm ? <section className="side-panel local-stack" aria-label="Подтверждение сброса"><p>Вернуть исходные параметры интерфейса и игры?</p>
        <div className="action-buttons"><button className="primary" onClick={() => {reset();setConfirm(false);setStatus('Настройки сброшены')}}>Подтвердить сброс</button><button onClick={() => setConfirm(false)}>Отмена</button></div></section>
        : <button className="secondary" onClick={() => setConfirm(true)}>Сбросить настройки</button>}
      {syncError ? <p role="alert">{syncError} <button className="secondary" onClick={retry}>Повторить сохранение</button></p> : <p role="status">{status}</p>}
    </div>
  </main>
}
export { defaultPreferences }
