import { useEffect, useState } from 'react'
import { api, operationId } from './client.ts'

const labels = { playing: 'Идёт раздача', closing: 'Закроется после раздачи', finished: 'Раздача завершена' } as const
type Room = { id: string; name: string; owner: string; version: number; status: keyof typeof labels; refund: number }

export function AdminRooms({ onChange }: { onChange: () => void }) {
  const [rooms, setRooms] = useState<Room[]>([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [revision, retry] = useState(0)
  const [draft, setDraft] = useState<{ room: Room; id: string } | null>(null)
  const [reason, setReason] = useState('')
  const [mode, setMode] = useState('after')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void api<Room[]>('admin/rooms?' + new URLSearchParams({search,status}), {signal:controller.signal})
      .then(setRooms).catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [search,status,revision])

  async function closeRoom() {
    if (!draft || busy) return
    const {room,id} = draft
    setBusy(true)
    setError('')
    try {
      await api('admin/room-close',{data:{owner:room.owner,room:room.id,version:room.version,id,reason,mode}})
      setNotice(room.status !== 'finished' && mode === 'after' ? 'Комната закроется после раздачи.' : 'Комната закрыта. Фишки возвращены владельцу.')
      setDraft(null)
      retry(value => value + 1)
      onChange()
    } catch (reason) {
      setError((reason as Error).message)
      retry(value => value + 1)
    } finally {setBusy(false)}
  }

  return <section className="side-panel local-stack">
    <h2>Комнаты игроков</h2>
    <div className="room-filter">
      <label>Поиск по названию или владельцу<input value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label>Статус комнаты<select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Все комнаты</option>
        {Object.entries(labels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <ul className="local-list">{rooms.map(room => <li className="admin-room" key={room.id}>
      <div><strong>{room.name}</strong><small>{room.owner} · {labels[room.status]}</small></div>
      <button className="secondary" disabled={busy} onClick={() => {setDraft({room,id:operationId()});setReason('');setMode(room.status==='finished'?'now':'after');setNotice('');setError('')}}>Удалить комнату</button>
    </li>)}</ul>
    {!rooms.length && <p>Комнат по этому запросу нет.</p>}
    {draft && <form className="profile-block local-stack" onSubmit={event => {event.preventDefault(); void closeRoom()}}>
      <h3>{draft.room.name}</h3>
      <p>{draft.room.owner} · {labels[draft.room.status]}</p>
      {draft.room.status !== 'finished' && <label>Когда закрыть комнату<select disabled={busy} value={mode} onChange={event => setMode(event.target.value)}>
        <option value="after">После завершения раздачи</option>
        <option value="cancel">Отменить текущую раздачу</option>
      </select></label>}
      <p>{mode==='after' ? 'Фишки вернутся на баланс после расчёта раздачи.'
        : (mode==='cancel' ? 'Раздача будет отменена. На баланс вернётся исходный стек: ' : 'На баланс вернётся остаток стека: ') + draft.room.refund.toLocaleString('ru-RU') + ' фишек.'}</p>
      <label>Причина закрытия<input disabled={busy} required minLength={2} maxLength={300} value={reason} onChange={event => setReason(event.target.value)}/></label>
      <div className="action-buttons">
        <button className="primary" disabled={busy}>{mode==='after'?'Подтвердить закрытие':'Подтвердить удаление'}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)}>Отмена</button>
      </div>
    </form>}
  </section>
}
