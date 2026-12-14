import { useEffect, useState } from 'react'
import { api } from './client.ts'
import type { LedgerItem } from './local-game.ts'

export function WalletHistory() {
  const [rows, setRows] = useState<LedgerItem[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void api<LedgerItem[]>('wallet/history', { signal: controller.signal }).then(setRows)
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [attempt])
  if (error) return <p role="alert">Не удалось загрузить операции. <button className="secondary" onClick={() => {setError(false);retry(attempt + 1)}}>Повторить</button></p>
  if (!rows) return <p role="status">Загружаем операции…</p>
  if (!rows.length) return <p>Операций пока нет.</p>
  return <ul className="local-list wallet-list">{rows.map(row => <li key={row.id}>
    <strong>{row.reason}</strong>
    <span>{row.delta > 0 ? '+' : ''}{row.delta.toLocaleString('ru-RU')} · Остаток {row.balance.toLocaleString('ru-RU')}</span>
    <small>{new Date(row.date).toLocaleString('ru-RU')}</small>
  </li>)}</ul>
}
