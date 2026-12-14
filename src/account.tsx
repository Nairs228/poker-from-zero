import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { RoundMetrics, RoundHistory, lessonCount } from './local-panels.tsx'
import { version } from './version.ts'
import { avatars } from './preferences.ts'
import { WalletHistory } from './wallet.tsx'
import type { SavedTable, Summary } from './local-game.ts'
import { api, readLocal, writeLocal } from './client.ts'
import { defaultProfile, type Account, type Profile, type ProfilePatch } from './profile.ts'

const guestKey = 'poker-guest-profile'
const legacyGuest = (): Profile => readLocal(guestKey, {
  ...defaultProfile,
  lessons: readLocal('poker-lessons', []),
  hints: readLocal('poker-hints', true),
  basicsDone: readLocal('poker-basics-done', false),
  basicsStep: readLocal('poker-basics-step', 0),
  combinationDone: readLocal('poker-combination-done', false),
  combinationProgress: readLocal('poker-combination-progress', { step: 0, furthest: 0 }),
})
const outboxKey = (name: string) => 'poker-profile-outbox-' + name
const importKey = (name: string) => 'poker-profile-import-' + name

export function useAccount() {
  const [guest, setGuest] = useState(legacyGuest)
  const [account, setAccount] = useState<Account | null>(null)
  const [accountError,setAccountError]=useState('')
  const [loading, setLoading] = useState(true)
  const [syncError, setSyncError] = useState('')
  const [offerImport, setOfferImport] = useState(false)
  const current = useRef<Account | null>(null)
  const pending = useRef<ProfilePatch>({})
  const inFlight = useRef<ProfilePatch>({})
  const running = useRef<Promise<void> | null>(null)

  const flush = useCallback((): Promise<void> => {
    if (running.current) return running.current
    const name = current.current?.name
    if (!name || !Object.keys(pending.current).length) return Promise.resolve()
    const task = (async () => {
      while (Object.keys(pending.current).length) {
        const patch = pending.current
        inFlight.current = patch
        pending.current = {}
        try {
          const saved = await api<Account>('profile', { data: { ...patch, account: name } })
          inFlight.current = {}
          writeLocal(outboxKey(name), pending.current)
          if (current.current?.name === name) {
            current.current = { ...saved, profile: { ...saved.profile, ...pending.current } }
            setAccount(current.current)
          }
          setSyncError('')
        } catch {
          inFlight.current = {}
          pending.current = { ...patch, ...pending.current }
          writeLocal(outboxKey(name), pending.current)
          setSyncError('Прогресс пока на этом устройстве. После подключения повторите сохранение.')
          break
        }
      }
    })()
    running.current = task
    void task.finally(() => { running.current = null })
    return task
  }, [])

  const accept = useCallback((user: Account | null) => {
    pending.current = user ? readLocal(outboxKey(user.name), {}) : {}
    current.current = user && { ...user, profile: { ...user.profile, ...pending.current } }
    setAccount(current.current)
    setAccountError('')
    setSyncError('')
    if (user && !readLocal(importKey(user.name), false)) {
      const guest = legacyGuest()
      setOfferImport(JSON.stringify(guest) !== JSON.stringify(defaultProfile))
    } else setOfferImport(false)
    void flush()
  }, [flush])

  useEffect(() => {
    let active = true
    void api<Account | null>('account').then(user => { if (active) accept(user) }).catch(error => { if (active && error.status===401) setAccountError(error.message) })
      .finally(() => { if (active) setLoading(false) })
    window.addEventListener('online', flush)
    return () => { active = false; window.removeEventListener('online', flush) }
  }, [accept, flush])

  const update = useCallback((patch: ProfilePatch) => {
    const user = current.current
    if (!user) {
      const profile = { ...legacyGuest(), ...patch }
      writeLocal(guestKey, profile)
      setGuest(profile)
      return
    }
    pending.current = { ...pending.current, ...patch }
    writeLocal(outboxKey(user.name), { ...inFlight.current, ...pending.current })
    current.current = { ...user, profile: { ...user.profile, ...patch } }
    setAccount(current.current)
    void flush()
  }, [flush])

  async function signIn(name: string, password: string, register: boolean) {
    await flush()
    const user = await api<Account>(register ? 'account/register' : 'account/login', { data: { name, password } })
    accept(user)
  }

  async function signOut() {
    await flush()
    await api('account/logout', { data: {} })
    accept(null)
  }

  async function migrate(importGuest: boolean) {
    const user = current.current
    if (!user) return
    if (importGuest) {
      await flush()
      const saved = await api<Account>('profile/import', { data: { ...guest, account: user.name } })
      accept(saved)
    }
    writeLocal(importKey(user.name), true)
    setOfferImport(false)
  }

  return { account, accountError, loading, profile: account?.profile ?? guest, update, signIn, signOut, migrate, offerImport, flush, syncError }
}

export function AccountPage({ learner, onContinue, onReference, onReplay, summary, saved, roomBusy, onResume, onPlay, roomLoading, nextLesson }: { learner: ReturnType<typeof useAccount>; onContinue: () => void; onReference: () => void; onReplay: (hand:Summary['history'][number])=>void; summary: Summary|null; saved:SavedTable|null; roomBusy:boolean; onResume:()=>void; onPlay:()=>void; roomLoading:boolean; nextLesson?:string }) {
  const [avatarChanged,setAvatarChanged]=useState(false)
  const [section,setSection]=useState<'overview'|'rounds'|'wallet'>('overview')
  const [register, setRegister] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (error) { setError(error instanceof Error ? error.message : 'Не удалось сохранить данные') }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    void perform(async () => { await learner.signIn(name, password, register); setPassword('') })
  }
  return <main className="app-content local-page cabinet-page">
    <div className="page-intro"><div><h1>Личный кабинет</h1><p>Версия {version}</p></div></div>
    <section className={learner.account ? "account-dashboard cabinet-dashboard" : "side-panel local-lobby account-form"}>
      {(error||learner.accountError) && <p role="alert">{error||learner.accountError}</p>}
      {learner.loading ? <p>Проверяем вход…</p> : learner.account ? <>
        <nav className="cabinet-nav" aria-label="Разделы кабинета">
          {([['overview','◈','Обзор'],['rounds','▤','Раздачи'],['wallet','◎','Фишки']] as const).map(([id,icon,label])=>
            <button key={id} aria-current={section===id?'page':undefined} onClick={()=>setSection(id)}><span aria-hidden="true">{icon}</span>{label}</button>)}
        </nav>
        <div key={section} className="cabinet-view">
          {section==='overview'&&<>
            <section className="profile-hero cabinet-player">
              <div className="profile-head">
                <span className="profile-avatar" aria-hidden="true">{learner.profile.avatar??avatars[0]}</span>
                <div><h2>{learner.account.name}</h2><details className="avatar-select"><summary>Сменить аватар</summary>
                  <div className="avatar-options">{avatars.map((avatar,index)=><button className="secondary" key={avatar} aria-label={'Аватар '+(index+1)} aria-pressed={(learner.profile.avatar??avatars[0])===avatar}
                    onClick={()=>{learner.update({avatar});setAvatarChanged(true)}}>{avatar}</button>)}</div>
                </details></div>
              </div>
              {avatarChanged&&!learner.syncError&&<small className="setting-value" role="status">Аватар обновлён</small>}
              <div className="cabinet-chip-total"><span>Баланс фишек</span><strong>{summary?summary.balance.toLocaleString('ru-RU'):'…'}</strong></div>
              <button className="primary cabinet-play" disabled={roomLoading||roomBusy} onClick={saved?onResume:onPlay}>{saved?'Продолжить игру':'Создать комнату'}</button>
            </section>
            <div className="cabinet-activity">
              {summary&&<><RoundMetrics stats={summary.stats}/><RoundHistory onReplay={onReplay} history={summary.history} onAll={()=>setSection('rounds')} onPlay={saved?onResume:onPlay} disabled={roomLoading}/></>}
              <section className="profile-block cabinet-lesson"><div><strong>Обучение</strong><small>{lessonCount(learner.profile)} из 5 уроков{nextLesson?' · '+nextLesson:''}</small></div>
                <button className="secondary" onClick={nextLesson?onContinue:onReference}>{nextLesson?'Продолжить урок':'Открыть памятку'}</button>
              </section>
            </div>
          </>}
          {section==='rounds'&&summary&&<RoundHistory history={summary.history} total={summary.historyCount??summary.stats.played+summary.lessons.played} all onPlay={saved?onResume:onPlay} disabled={roomLoading}/>}
          {section==='wallet'&&<section className="profile-block wallet-section"><h3>Операции с фишками</h3><WalletHistory key={learner.account.name}/></section>}
        </div>
        {learner.offerImport && <div className="account-import">
          <h3>Перенести прогресс из этого браузера?</h3>
          <p>Пройденные уроки из браузера и аккаунта объединятся. Настроенные в аккаунте предпочтения сохранятся.</p>
          <div className="action-buttons"><button className="primary" disabled={busy} onClick={() => void perform(() => learner.migrate(true))}>Объединить прогресс</button>
            <button disabled={busy} onClick={() => void perform(() => learner.migrate(false))}>Пропустить</button></div>
        </div>}
        {learner.syncError && <p role="status">{learner.syncError} <button className="secondary" onClick={() => void learner.flush()}>Повторить</button></p>}
        <div className="cabinet-signout">
          <button className="secondary" disabled={busy} onClick={() => void perform(learner.signOut)}>Выйти из аккаунта</button></div>
      </> : <form onSubmit={submit}>
        <h2>{register ? 'Создать аккаунт' : 'Войти'}</h2>
        <p>Для игры с ботами и учебных раздач нужен аккаунт.</p>
        <label>Имя пользователя<input required minLength={3} maxLength={30} autoComplete="username" value={name} onChange={event => setName(event.target.value)}/></label>
        <label>Пароль<input required minLength={register ? 10 : 1} maxLength={128} type="password" autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)}/></label>
        <div className="action-buttons"><button className="primary" disabled={busy}>{register ? 'Зарегистрироваться' : 'Войти'}</button>
          <button type="button" disabled={busy} onClick={() => { setError(''); setRegister(!register) }}>{register ? 'У меня есть аккаунт' : 'Регистрация'}</button></div>
      </form>}
    </section>
  </main>
}
