import { StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { basics, glossary, plainActions } from './basics.ts'
import { bestHand, cardKey, cards, handName, rankText, type Card } from './cards.ts'
import { act, legalActions, potSize, startHand, streets, type Action, type Event, type Game } from './engine.ts'
import { actionNames, actionNotes, lessons, newLesson, playBot, playLessonBot, potExplanation, quiz, sampleHands, seats, streetNames, streetNotes } from './training.ts'
import { CombinationLesson, combinationTitle, combinationSteps } from './combination-lesson.tsx'
import { api, ApiError, operationId, readLocal, writeLocal } from './client.ts'
import { defaults, difficulties, ordinaryStats, resultRecord, type Defaults, type HandRecord, type SavedTable, type Summary, type TableSettings } from './local-game.ts'
import { AdminPanel, lessonCount } from './local-panels.tsx'
import { version, changes } from './version.ts'
import { QuickTraining } from './quick-training.tsx'
import { FriendLobby } from './friend-lobby.tsx'
import { Navigation } from './navigation.tsx'
import { AccountPage, useAccount } from './account.tsx'
import { BotSetup } from './bot-setup.tsx'
import { botDelay } from './profile.ts'
import './styles.css'
import './studio.css'
import './dashboard.css'
import './refinement.css'
import './table-layout.css'
import './friend-lobby.css'
import './home-menu.css'
import './cabinet.css'
import './surfaces.css'
import './site-chrome.css'
import './mode-gallery.css'
import './guided-play.css'
import { DoorArt, SavedRoom, SettingsPage, defaultPreferences } from './dashboard.tsx'
import { useMotionPreference, ChipArt, TableDisclosure } from './studio.tsx'

type Mode = 'lesson' | 'practice'
type Page = 'menu'|'play'|'bots'|'table'|'learn'|'account'|'settings'|'news'|'admin'|'basics'|'combination'|'reference'|'lesson'
const money = (value: number) => value.toLocaleString('ru-RU')

const paths: Record<string, ReactNode> = {
  book: <><path d="M12 6v14M3 5.5c4-1.5 7-.5 9 1.5 2-2 5-3 9-1.5v13c-4-1-7-.5-9 1.5-2-2-5-2.5-9-1.5z"/></>,
  target: <><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/></>,
  cards: <><rect x="7" y="4" width="12" height="15" rx="2" transform="rotate(10 13 11)"/><path d="M4.5 7 3 17a2 2 0 0 0 1.7 2.3l9 1.5M13 8l2.5 3.5-2.5 3.5-2.5-3.5z"/></>,
  bulb: <><path d="M9 18h6m-5 3h4m-5-6.5c0-1.5-3-2.3-3-6a6 6 0 0 1 12 0c0 3.7-3 4.5-3 6V16H9z"/></>,
  arrow: <path d="M4 12h15m-5-5 5 5-5 5"/>,
  chevron: <path d="m9 6 6 6-6 6"/>,
  history: <><path d="M4 11a8 8 0 1 1 2.5 6.5M4 6v5h5m3-4v5l3 2"/></>,
  trophy: <><path d="M7 4h10v6a5 5 0 0 1-10 0zm5 11v4m-4 1h8M7 6H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4"/></>,
  chip: <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 3v4m0 10v4M3 12h4m10 0h4"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  flag: <path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>,
  user: <><circle cx="12" cy="8" r="3"/><path d="M6 20v-1a6 6 0 0 1 12 0v1"/></>,
}

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function PlayingCard({ card, back = false, picked = false, faded = false }: { card?: Card; back?: boolean; picked?: boolean; faded?: boolean }) {
  if (!card) return <div className={`card ${back ? 'card-back' : 'card-empty'}`} aria-label={back ? 'Закрытая карта' : 'Место для общей карты'}>{back ? '♠' : '◇'}</div>
  return <div className={`card card-face ${'♥♦'.includes(card.suit) ? 'red' : ''} ${picked ? 'card-picked' : ''} ${faded ? 'card-faded' : ''}`} aria-label={cardKey(card) + (picked ? ', в комбинации победителя' : '')}>
    <span>{rankText(card.rank)}</span><b>{card.suit}</b>
  </div>
}

function CardLine({ values }: { values: string }) {
  return <div className="card-line">{cards(values).map(card => <PlayingCard key={cardKey(card)} card={card}/>)}</div>
}

function eventText(event: Exclude<Event, { kind: 'street' }>) {
  if (event.kind === 'small') return `малый блайнд ${money(event.amount)}`
  if (event.kind === 'big') return `большой блайнд ${money(event.amount)}`
  if (event.kind === 'refund') return `возврат ${money(event.amount)}`
  const amount = event.kind === 'raise' ? ` до ${money(event.to)}` : event.amount ? ` ${money(event.amount)}` : ''
  return actionNames[event.kind] + amount + (event.allIn ? ' · олл-ин' : '')
}

function consequence(action: Action, old: Game, next: Game) {
  switch (action.kind) {
    case 'fold': return 'Вы сбросили карты. Уже внесённые фишки остаются в банке.'
    case 'check': return 'Вы передали ход. Ваши фишки остались в стеке.'
    case 'call': {
      const { call, owed } = legalActions(old, 0)!
      const refund = next.history.slice(old.history.length).find(event => event.kind === 'refund' && event.seat === 0)
      const allIn = call === old.players[0].stack
      return `Вы добавили ${money(call)} фишек в банк.${allIn ? (call < owed ? ' Вы уравняли ставку на доступную сумму и пошли олл-ин.' : ' Вы поставили весь стек и пошли олл-ин.') : ''}${refund && 'amount' in refund ? ` Вам вернули ${money(refund.amount)} неуравненных фишек.` : ''}`
    }
    case 'bet': return `Вы поставили ${money(action.to)}. Чтобы остаться в раздаче, соперникам нужно ответить на ставку.`
    case 'raise': return `Ваша ставка на этой улице теперь ${money(action.to)}. Соперники должны ответить на повышение.`
  }
}

function PokerTable({ game, dealt, revealed, ending, pace, motion, avatar, masked = false, focusHand = false }: { game: Game; dealt: number; revealed: number; ending: number; pace: string; motion: boolean; avatar?: string; masked?: boolean; focusHand?: boolean }) {
  const fundedOrder = Array.from({ length: game.players.length }, (_, i) => (game.dealer + 1 + i) % game.players.length)
    .filter(seat => !game.players[seat].out)
  const ready = dealt >= fundedOrder.length * 2 && revealed >= game.board.length
  const board = game.board.slice(0, revealed)
  const winners = new Set(game.result?.pots.flatMap(pot => pot.winners))
  const showdown = ready && game.result?.reason === 'showdown'
  const highlight = showdown && ending >= 2
  const latest = game.history.filter(event => event.kind !== 'street').at(-1)
  const movement = latest && latest.amount > 0 && ['call','raise','bet'].includes(latest.kind) ? latest : null
  const winningCards = (seat: number) => highlight && winners.has(seat) ? game.result!.hands[seat]?.cards.map(cardKey) : undefined
  const ownPicks=focusHand?bestHand([...game.players[0].hole,...board])?.cards.map(cardKey):undefined
  const boardPicks = new Set([...winners].flatMap(seat => winningCards(seat) ?? []).concat(ownPicks??[]))
  return <div className={`table-stage table-${game.players.length}-seats pace-${pace} ${motion ? '' : 'no-motion'}`}>
    <div className="table-oval">
      <div className="table-mark" aria-hidden="true">♠</div>
    </div>
    {movement && ending < 3 && <i key={game.history.length} className={`flying-chip from-seat-${movement.seat}`} aria-hidden="true"/>}
    {game.result && ending === 3 && [...winners].map(seat=><i key={seat} className={`flying-chip payout from-seat-${seat}`} aria-hidden="true"/>)}
    <div className="board">
      <div className="bank"><Icon name="chip" size={16}/> <span>Банк</span> <strong>{money(potSize(game))}</strong></div>
      <div className="board-cards">{Array.from({ length: 5 }, (_, i) => <div key={i} className={board[i] ? 'board-flip' : ''}><PlayingCard card={board[i]} picked={!!board[i] && boardPicks.has(cardKey(board[i]))} faded={highlight && !!board[i] && !boardPicks.has(cardKey(board[i]))}/></div>)}</div>
      <div className="board-street">{ready && game.result ? (showdown ? 'Вскрытие' : 'Раздача завершена') : streetNames[streets[board.length < 3 ? 0 : board.length - 2]]}</div>
    </div>
    {game.players.map((player, seat) => {
      const active = ready && game.turn === seat
      const seatOrder = fundedOrder.indexOf(seat)
      const hole=masked&&seat!==0&&!player.out&&!player.hole.length?[undefined,undefined]:player.hole
      const visibleHole = hole.filter((_, i) => dealt > seatOrder + i * fundedOrder.length)
      const reveal = seat === 0 || (showdown && !!game.result?.hands[seat])
      const picks = winningCards(seat)??(seat===0?ownPicks:undefined)
      const awarded = game.result?.pots.flatMap(pot => pot.awards).filter(award => award.seat === seat).reduce((sum, award) => sum + award.amount, 0) ?? 0
      const visibleStack = player.stack - (ending < 3 ? awarded : 0)
      return <div key={player.name} className={`seat seat-${seat} ${active ? 'seat-active' : ''} ${player.folded || player.out ? 'seat-folded' : ''}`} aria-label={`${player.name}, стек ${visibleStack}${active ? ', сейчас ходит' : ''}`}>
        {!player.out && <div className="hole-cards">{visibleHole.map((card, i) => <div key={i} className="dealt-card"><div key={String(reveal)} className={showdown && reveal && seat !== 0 ? 'board-flip' : ''}><PlayingCard card={reveal ? card : undefined} back={!reveal} picked={!!card&&picks?.includes(cardKey(card))} faded={!!card&&!!picks&&!picks.includes(cardKey(card))}/></div></div>)}</div>}
        <div className="player-tag">
          <div className={`avatar avatar-${seat}`}>{seat ? ['','♣','♦','♥'][seat] : avatar ?? '♠'}</div>
          <div className="player-desc"><strong>{player.name}</strong>{active && <small className="turn-label">Ход</small>}<span>Стек {money(visibleStack)}</span><span className="seat-wager">{player.out ? 'Вне игры' : player.folded ? 'Фолд' : game.result ? '' : 'Ставка ' + money(player.streetBet)}</span></div>
          <div className="seat-markers">
            {game.dealer === seat && <abbr title="Дилер" className="button-marker">D</abbr>}
            {game.small === seat && <abbr title="Малый блайнд">SB</abbr>}
            {game.big === seat && <abbr title="Большой блайнд">BB</abbr>}
          </div>
        </div>
      </div>
    })}
  </div>
}

function ActionPanel({ game, onAct, next, nextLabel, plain, busy, canNext, teach, showHand, replay }: {
  game: Game; onAct: (action: Action) => void; next: () => void; nextLabel: string; plain: boolean; busy?:boolean; canNext?:boolean; teach?:()=>void; showHand?:()=>void; replay?:()=>void
}) {
  const legal = legalActions(game, 0)
  const wager = legal?.wager
  const hand=bestHand([...game.players[0].hole,...game.board])
  const [amount, setAmount] = useState(String(wager?.min ?? ''))
  const cap = (value: number) => wager ? Math.max(wager.min, Math.min(wager.max, value)) : 0
  const pot = potSize(game) + (legal?.call ?? 0)
  const quick = [['Минимум', wager?.min ?? 0], ['½ банка', game.currentBet + Math.floor(pot / 2)], ['Банк', game.currentBet + pot], ['Олл-ин', wager?.max ?? 0]] as const
  const valid = !!wager && amount !== '' && Number.isInteger(Number(amount)) && Number(amount) >= wager.min && Number(amount) <= wager.max
  const sliderMax = wager ? wager.min + Math.floor((wager.max - wager.min) / 5) * 5 : 0
  const sliderValue = wager && valid ? Math.min(sliderMax, wager.min + Math.round((Number(amount) - wager.min) / 5) * 5) : wager?.min ?? 0
  const label = (kind: Action['kind'], text: string) => <><span>{text}</span>{plain && <small>{plainActions[kind]}</small>}</>
  if (game.result) return <section className="action-panel"><div className="action-heading"><div><span className="turn-dot finished"/><strong>Раздача завершена</strong></div><div className="action-buttons">{replay&&<button className="secondary" onClick={replay}>Разобрать раздачу</button>}<button className="primary" disabled={busy || canNext===false} onClick={next}>{nextLabel}<Icon name="arrow"/></button></div></div></section>
  if (!legal) return <section className="action-panel"><div className="action-heading"><div><span className="turn-dot waiting"/><strong>Ходит {game.players[game.turn!].name}</strong></div><span className="muted">{streetNames[game.street]}</span></div></section>
  return <section className="action-panel" aria-label="Действия игрока">
    <div className="action-heading"><div><span className="turn-dot"/><strong>Ваш ход</strong></div>{teach&&<button className="secondary hint-control" aria-pressed={plain} onClick={teach}>Подсказки</button>}</div>
    {plain&&<div className="decision-hint">
      <span>{legal.owed?'Чтобы остаться в раздаче, добавьте '+money(legal.call)+' фишек.':'Можно передать ход без ставки.'}</span>
      {hand&&showHand&&<button className="secondary" onClick={showHand}>Моя рука: {handName(hand)}</button>}
    </div>}
    {wager && <details className="wager-tools"><summary>Размер ставки</summary><div className="wager-row">
      <input className="bet-range" type="range" aria-label="Ползунок ставки" min={wager.min} max={sliderMax} step={5} value={sliderValue} disabled={busy || sliderMax===wager.min} onChange={event => setAmount(event.target.value)}/>
      <label htmlFor="wager">{wager.kind === 'raise' ? 'Рейз до' : 'Размер ставки'}</label>
      <input id="wager" type="number" inputMode="numeric" min={wager.min} max={wager.max} step="1" value={amount} aria-invalid={!valid} aria-describedby="range-description" onChange={event => setAmount(event.target.value)}/>
      <span id="range-description">{money(wager.min)}–{money(wager.max)}</span>
      <div className="bet-presets">{quick.map(([name,value]) => <button key={name} type="button" className="secondary" aria-pressed={valid && Number(amount) === cap(value)} onClick={() => setAmount(String(cap(value)))}>{name}</button>)}</div>
      {valid&&<span className="wager-added">Добавите {money(Number(amount)-game.players[0].streetBet)} фишек</span>}
    </div></details>}
    <div className={`action-buttons ${plain ? 'action-buttons-explained' : ''}`}>
      <button disabled={busy} className="fold-button" onClick={() => onAct({ kind: 'fold' })}>{label('fold', 'Фолд')}</button>
      <button disabled={busy} className="call-button" onClick={() => onAct({ kind: legal.check ? 'check' : 'call' })}>{legal.check ? label('check', 'Чек') : label('call', `Колл ${money(legal.call)}`)}</button>
      {wager && <button className="primary" disabled={busy||!valid} onClick={() => onAct({ kind: wager.kind, to: Number(amount) })}>{label(wager.kind, (wager.kind==='raise'?'Рейз до':actionNames[wager.kind]) + (valid ? ` ${money(Number(amount))}` : ''))}{!plain && <Icon name="arrow" size={17}/>}</button>}
    </div>
  </section>
}

function ResultPanel({ game, feedback }: { game: Game; feedback: string }) {
  const result = game.result!
  const awarded=result.pots.flatMap(pot=>pot.awards).filter(award=>award.seat===0).reduce((sum,award)=>sum+award.amount,0)
  const net=awarded-game.players[0].committed
  return <section className="side-panel result-panel" aria-live="polite">
    <div className="side-heading"><span className="icon-tile"><Icon name="trophy"/></span><h2>Итог раздачи</h2></div>
    <p>{result.pots[0]?.awards.map(award=>game.players[award.seat].name).join(' и ')} · {money(result.total)} фишек в банке</p>
    <p>Ваш стек: {money(game.players[0].stack)} · {net>0?'+':''}{money(net)} фишек</p>
    {feedback && <p className="result-feedback">{feedback}</p>}
    {result.pots.map((pot, index) => <div className="pot-result" key={index}>
      <div className="pot-label">{index === 0 ? 'Основной банк' : `Побочный банк ${index}`} <strong>{money(pot.amount)}</strong></div>
      {pot.awards.map(({ seat, amount }) => {
        const hand = result.hands[seat]
        return <div key={seat} className="award"><strong>{game.players[seat].name} <span>+{money(amount)}</span></strong>
          {hand && <><div>{handName(hand)}</div><div className="card-line">{hand.cards.map(card => <PlayingCard key={cardKey(card)} card={card} picked/>)}</div></>}
        </div>
      })}
      <p>{potExplanation(game, pot)}</p>
    </div>)}
  </section>
}

function Replay({ game, close }: { game: Game; close: () => void }) {
  const [step, setStep] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const total = game.history.length + 1
  const finished = step === total
  let bank = 0
  let boardCount = 0
  const bets = game.players.map(() => 0)
  for (const event of game.history.slice(0, step)) {
    if (event.kind === 'street') {
      boardCount = { preflop: 0, flop: 3, turn: 4, river: 5 }[event.street]
      bets.fill(0)
    } else {
      bank += event.kind === 'refund' ? -event.amount : event.amount
      bets[event.seat] = event.to
    }
  }
  const last = game.history[step - 1]
  const message = finished ? 'Распределение банка' : !last ? 'Ваши личные карты'
    : last.kind === 'street'
      ? { preflop: 'Начало раздачи', flop: 'Открылись три общие карты', turn: 'Открылась четвёртая общая карта', river: 'Открылась пятая общая карта' }[last.street]
      : game.players[last.seat].name + ' · ' + eventText(last)
  return <section className="side-panel replay">
    <div className="replay-header"><h2 ref={heading} tabIndex={-1}>Разбор раздачи</h2><button className="secondary" onClick={close}>Закрыть</button></div>
    <p role="status">Шаг {step + 1} из {total + 1} · {message}</p>
    <div className="action-buttons replay-streets">{streets.map(street=>{
      const index=game.history.findIndex(event=>event.kind==='street'&&event.street===street)
      return <button key={street} className="secondary" disabled={index<0} onClick={()=>setStep(index+1)}>{streetNames[street]}</button>
    })}</div>
    <div className="card-line">{Array.from({ length: 5 }, (_, i) => <PlayingCard key={i} card={i < boardCount ? game.board[i] : undefined}/>)}</div>
    <p>Банк {money(bank)} · Ставки на этом круге</p>
    {last&&last.kind!=='street'&&<p>{last.kind==='fold'?'Игрок вышел из раздачи.':last.kind==='refund'?'Неуравненные фишки вернулись игроку.':last.amount?'В банк внесено '+money(last.amount)+' фишек.':'Ход перешёл дальше без ставки.'}</p>}
    <ul className="replay-bets">{game.players.map((player, index) => <li key={player.name}>{player.name} <strong>{money(bets[index])}</strong></li>)}</ul>
    {!finished && <div className="card-line">{game.players[0].hole.map(card => <PlayingCard key={cardKey(card)} card={card}/>)}</div>}
    {finished && game.result && <>
      {game.result.reason === 'showdown' && game.result.hands.map((hand, seat) => hand && <div className="replay-hand" key={seat}>
        <p>{game.players[seat].name} · {handName(hand)}</p>
        <div className="card-line">{hand.cards.map(card => <PlayingCard key={cardKey(card)} card={card}/>)}</div>
      </div>)}
      <ResultPanel game={game} feedback=""/>
    </>}
    <div className="basics-controls"><button className="secondary" disabled={!step} onClick={() => setStep(step - 1)}>Назад</button>
      <button className="primary" disabled={finished} onClick={() => setStep(step + 1)}>Дальше</button></div>
  </section>
}

function Guide({ mode, game, lesson, feedback, hints }: { mode: Mode; game: Game; lesson: number; feedback: string; hints: boolean }) {
  if (game.result) return <ResultPanel game={game} feedback={mode === 'lesson' || (mode === 'practice' && hints) ? feedback : ''}/>
  if (mode === 'practice' && !hints) return null
  const legal = legalActions(game, 0)
  const hand = bestHand([...game.players[0].hole, ...game.board])
  const options = legal ? [legal.check ? 'check' as const : 'call' as const, ...(legal.wager ? [legal.wager.kind] : []), 'fold' as const] : []
  return <section className="side-panel guide">
    <div className="side-heading"><span className="icon-tile"><Icon name="bulb"/></span><h2>Подсказка</h2>{mode === 'lesson' && <span className="guide-street">{streetNames[game.street]}</span>}</div>
    {mode === 'lesson' && <><h3>{({ preflop: 'Первые ставки', flop: 'Три карты в центре', turn: 'Четвёртая общая карта', river: 'Последняя общая карта' })[game.street]}</h3><p>{streetNotes[game.street]}</p>
      {game.street === 'preflop' && <div className="lesson-tip">{lessons[lesson].objective}</div>}</>}
    {mode === 'practice' && <p>{hand ? `Ваша комбинация: ${handName(hand).toLowerCase()}.` : 'В центре ещё нет общих карт. Первую комбинацию из пяти карт можно составить, когда откроются три общие карты.'}</p>}
    {legal && <div className="guide-actions">{options.map(option => <div key={option}><strong>{option === 'call' ? `Колл ${money(legal.call)}` : actionNames[option]}</strong><span>{option === 'call' && legal.owed > legal.call ? 'Уравнять на весь оставшийся стек и пойти олл-ин.' : actionNotes[option]}</span></div>)}</div>}
    {feedback && <p className="feedback" aria-live="polite">{feedback}</p>}
  </section>
}

function History({ game }: { game: Game }) {
  return <section className="side-panel history-panel">
    <div className="side-heading"><span className="icon-tile"><Icon name="history"/></span><h2>История раздачи</h2></div>
    <ol aria-label="Последние события раздачи">{game.history.filter(event => event.kind !== 'street').slice(-5).reverse().map((event, i) => <li key={i}>
      <span>{game.players[event.seat].name}</span><span>{eventText(event)}</span>
    </li>)}</ol>
  </section>
}

function Glossary() {
  return <section className="side-panel glossary">
    <div className="side-heading"><span className="icon-tile"><Icon name="book"/></span><h2>Слова за столом</h2></div>
    {glossary.map(([word, explanation]) => <details key={word}><summary>{word}</summary><p>{explanation}</p></details>)}
  </section>
}

function BasicsExample({ step }: { step: number }) {
  if (step === 1) return <div className="example-chips">
    <div><Icon name="chip" size={27}/><strong>10</strong><small>Малый блайнд</small></div>
    <span aria-hidden="true">+</span>
    <div><Icon name="chip" size={27}/><strong>20</strong><small>Большой блайнд</small></div>
    <span aria-hidden="true">=</span>
    <div className="example-pot"><Icon name="chip" size={27}/><strong>30</strong><small>Банк</small></div>
  </div>
  if (step === 2) return <div className="example-actions">{(['fold', 'call', 'raise', 'check', 'bet'] as const).map(kind =>
    <div key={kind}><strong>{kind === 'call' ? 'Колл 20' : actionNames[kind]}</strong><span>{plainActions[kind]}</span></div>)}</div>
  return <div className="example-cards">
    <div><span>Общие карты</span><CardLine values={step === 0 ? 'A♥ 9♦ 4♠' : 'A♥ 9♦ 4♠ 2♦ K♣'}/></div>
    <div className="example-private"><div><span>Ваши карты</span><CardLine values="A♠ J♦"/></div>
      {step === 3 && <div><span>Соперник</span><CardLine values="A♦ 10♣"/></div>}</div>
  </div>
}

function Basics({ finish, initialStep, onStep }: { finish: () => void; initialStep: number; onStep: (step: number) => void }) {
  const [step, setStep] = useState(basics[initialStep] ? initialStep : 0)
  const [selected, setSelected] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const item = basics[step]
  const correct = selected === item.correct
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [step])
  function navigate(index: number) {
    setStep(index)
    setSelected(null)
    onStep(index)
  }
  return <main className="app-content basics">
    <div className="page-intro"><div><div className="eyebrow"><span/> ВВОДНЫЙ УРОК</div><h1>Покер с самого начала</h1><p>Разберитесь с картами, фишками и кнопками за четыре коротких шага.</p></div></div>
    <div className="basics-grid">
      <section className="side-panel basics-step">
        <ol className="basics-progress" aria-label="Шаги вводного урока">{basics.map((part, i) => <li key={part.title} className={i === step ? 'current' : i < step ? 'completed' : ''} aria-current={i === step ? 'step' : undefined}><span>{i + 1}</span> {['Карты', 'Фишки', 'Действия', 'Победитель'][i]}</li>)}</ol>
        <h2 tabIndex={-1} ref={heading}>{item.title}</h2><p>{item.text}</p>
        <div className="basics-example"><BasicsExample step={step}/><p>{item.example}</p></div>
        <fieldset className="basics-question"><legend>{item.question}</legend>
          {item.answers.map((answer, i) => <button key={answer} type="button" className={selected === i ? (correct ? 'correct' : 'incorrect') : ''} aria-pressed={selected === i} onClick={() => setSelected(i)}>{answer}</button>)}
        </fieldset>
        {selected !== null && <p className={`basics-feedback ${correct ? '' : 'try-again'}`} role="status">{correct ? item.why : 'Попробуйте ещё раз. Подсмотрите в примере выше.'}</p>}
        <div className="basics-controls">
          {step > 0 && <button className="secondary" onClick={() => navigate(step - 1)}>Назад</button>}
          <button className="primary" disabled={!correct} onClick={() => {
            if (step + 1 < basics.length) navigate(step + 1)
            else finish()
          }}>{step + 1 < basics.length ? 'Дальше' : 'Сыграть первую раздачу'}<Icon name="arrow"/></button>
        </div>
      </section>
      <Glossary/>
    </div>
  </main>
}

function Reference() {
  const [tab, setTab] = useState<'hands' | 'quiz'>('hands')
  const [question, setQuestion] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const example = quiz[question]
  return <main className="app-content reference">
    <div className="page-intro"><div><h1>Комбинации</h1><p>Лучшая рука состоит из пяти карт. Можно использовать обе, одну или ни одной карманной карты.</p></div></div>
    <div className="reference-tabs"><button className={tab === 'hands' ? 'selected' : ''} onClick={() => setTab('hands')}>Список комбинаций</button><button className={tab === 'quiz' ? 'selected' : ''} onClick={() => setTab('quiz')}>Кто выиграл раздачу?</button></div>
    {tab === 'hands' ? <div className="hand-grid">{sampleHands.map(([name, value, text]) => <section key={name} className="side-panel hand-example"><h2>{name}</h2><CardLine values={value}/><p>{text}</p></section>)}</div>
      : <section className="side-panel quiz"><div className="eyebrow">ЗАДАНИЕ {question + 1} ИЗ {quiz.length}</div><h2>Кто выиграл раздачу?</h2>
        <h3>Общие карты</h3><CardLine values={example.board}/>
        <div className="quiz-players"><div><h3>Мира</h3><CardLine values={example.first}/></div><div><h3>Лев</h3><CardLine values={example.second}/></div></div>
        <div className="action-buttons">{['Мира', 'Лев', 'Делёж банка'].map((name, i) => <button key={i} disabled={selected !== null} className={selected === null ? '' : i === example.answer ? 'correct' : i === selected ? 'incorrect' : ''} onClick={() => setSelected(i)}>{name}</button>)}</div>
        {selected !== null && <div aria-live="polite" className="quiz-result"><strong>{selected === example.answer ? 'Верно!' : 'Посмотрите на лучшие пять карт'}</strong><p>{example.why}</p><button className="primary" onClick={() => { setSelected(null); setQuestion((question + 1) % quiz.length) }}>{question === quiz.length - 1 ? 'Начать заново' : 'Следующее задание'}<Icon name="arrow"/></button></div>}
      </section>}
  </main>
}

const pagePaths = {
  menu:'', play:'play', bots:'setup', table:'table', learn:'learn', account:'account',
  settings:'settings', news:'news', admin:'admin', basics:'basics', combination:'combination',
  reference:'reference', lesson:'lesson',
} satisfies Record<Page,string>
function currentPage(): Page {
  const relative=location.pathname.slice(import.meta.env.BASE_URL.length).replace(/\/$/,'')
  return (Object.keys(pagePaths) as Page[]).find(page=>pagePaths[page]===relative)??'menu'
}
function App() {
  const [inviteCode]=useState(()=>new URLSearchParams(location.search).get('code'))
  const learner = useAccount()
  const profile = learner.profile
  const account = learner.account?.name ?? null
  const [page,setPage] = useState<Page>(currentPage)
  const invitePending=useRef(!!inviteCode&&currentPage()==='account')
  const [siteDefaults,setDefaults] = useState(defaults)
  const [roomName,setRoomName] = useState('')
  const [tableDraft,setDraft] = useState(defaults.table)
  const [lastTable,setLastTable] = useState<TableSettings|null>(null)
  const [saved,setSaved] = useState<SavedTable|null>(null)
  const [loadingTable,setLoadingTable] = useState(true)
  const [stats,setStats] = useState<Summary|null>(null)
  const [busy,setBusy] = useState(false)
  const lock=useRef(false)
  const actor=useRef(account)
  actor.current=account
  const [error,setError] = useState('')
  const [newVersion,setNewVersion] = useState(false)
  const [lesson,setLesson] = useState(0)
  const [lessonGame,setLessonGame] = useState(()=>newLesson(0))
  const [lessonId,setLessonId] = useState(()=>operationId())
  const [showReplay,setShowReplay] = useState(false)
  const [markHand,setMarkHand]=useState(false)
  const [lessonWrap,setLessonWrap]=useState(false)
  const [archive,setArchive]=useState<{row:HandRecord; game:Game|null}|null>(null)
  const [feedback,setFeedback] = useState('')
  const [dealt,setDealt] = useState(0)
  const [revealed,setRevealed] = useState(0)
  const [ending,setEnding] = useState(0)
  const preferences=profile.preferences??defaultPreferences
  const systemMotion=useMotionPreference()
  const motion=systemMotion&&preferences.motion!=='minimum'
  useEffect(()=>{document.documentElement.dataset.cards=preferences.cards;document.documentElement.dataset.motion=motion?'on':'off'},[preferences.cards,motion])
  const mode: Mode=page==='lesson'?'lesson':'practice'
  const game=mode==='lesson'?lessonGame:saved?.game??lessonGame
  const hints=mode==='lesson'||(preferences.hints??saved?.settings.hints??profile.hints)
  const round=saved?.hand??1
  const atTable=!!account&&(page==='lesson'||(page==='table'&&!!saved))
  const dealTarget=game.players.reduce((sum,player)=>sum+player.hole.length,0)
  const cardsReady=dealt>=dealTarget&&revealed>=game.board.length
  const pace=preferences.motion==='minimum'?'fast':preferences.motion
  const botPace=preferences.botPace??saved?.settings.pace??'normal'
  const tempo={slow:1.55,normal:1,fast:0.62}[pace]
  const ready=cardsReady&&(!game.result||ending>=3||!motion)
  const done=profile.lessons
  const combinationDone=profile.combinationDone
  const completedLessons=lessonCount(profile)
  const lessonPassed=page==='lesson'&&game.result?.reason==='showdown'&&!game.players[0].folded
    &&(lesson!==1||(['raise','bet'] as const).every(kind=>game.history.some(event=>event.kind===kind&&event.seat===0)))
  const lessonSaved=useRef(new Set<string>())
  const createId=useRef('')
  const leaveId=useRef('')

  function open(target:Page) {
    setLessonWrap(false)
    setArchive(null)
    if(!account&&['play','bots','table','lesson'].includes(target)){
      if(target==='play'&&inviteCode)invitePending.current=true
      target='account'
    }
    setError('')
    setPage(target)
    const path=import.meta.env.BASE_URL+pagePaths[target]+((target==='play'||target==='account')&&inviteCode?'?code='+encodeURIComponent(inviteCode):'')
    if(location.pathname+location.search!==path) history.pushState(null,'',path)
    window.scrollTo(0,0)
  }
  useEffect(()=>{
    const onPop=()=>{setError('');setPage(currentPage())}
    window.addEventListener('popstate',onPop)
    return ()=>window.removeEventListener('popstate',onPop)
  },[])
  useEffect(()=>{
    if(learner.loading||account||!['play','bots','table','lesson'].includes(page))return
    if(inviteCode)invitePending.current=true
    setPage('account')
    history.replaceState(null,'',import.meta.env.BASE_URL+pagePaths.account+(inviteCode?'?code='+encodeURIComponent(inviteCode):''))
  },[learner.loading,account,page,inviteCode])
  useEffect(()=>{
    if(!account||!inviteCode||!invitePending.current)return
    invitePending.current=false
    setPage('play')
    history.replaceState(null,'',import.meta.env.BASE_URL+'play?code='+encodeURIComponent(inviteCode))
  },[account,inviteCode])
  const reloadDefaults=useCallback(()=>{
    void api<Defaults>('defaults').then(setDefaults).catch(()=>undefined)
  },[])
  useEffect(()=>{
    reloadDefaults()
    const newer=(candidate:string)=>{
      const current=version.split('.').map(Number)
      return candidate.split('.').map(Number).some((value,index,all)=>value>(current[index]??0)&&all.slice(0,index).every((part,i)=>part===(current[i]??0)))
    }
    const check=()=>void api<{version:string}>('version').then(value=>{if(newer(value.version))setNewVersion(true)}).catch(()=>undefined)
    check()
    const timer=setInterval(check,12000)
    window.addEventListener('focus',check)
    return ()=>{clearInterval(timer);window.removeEventListener('focus',check)}
  },[reloadDefaults])
  const refreshStats=useCallback(()=>{
    if(!account){setStats(null);return}
    void api<Summary>('statistics').then(value=>{if(actor.current===account)setStats(value)}).catch(()=>undefined)
  },[account])
  useEffect(()=>{
    if(learner.loading)return
    let cancelled=false
    setLoadingTable(true)
    setLastTable(null)
    if(!account){
      setSaved(null);setLoadingTable(false);setStats(null)
      return
    }
    setSaved(null)
    void api<SavedTable|null>('table').then(value=>{if(!cancelled)setSaved(value)})
      .catch(reason=>{if(!cancelled)setError(reason.message)})
      .finally(()=>{if(!cancelled)setLoadingTable(false)})
    void api<TableSettings|null>('table/settings').then(value=>{if(!cancelled)setLastTable(value)}).catch(()=>undefined)
    refreshStats()
    return ()=>{cancelled=true}
  },[learner.loading,account,refreshStats])
  useEffect(()=>{
    if(!atTable||cardsReady)return
    const dealing=dealt<dealTarget
    if(!motion){setDealt(dealTarget);setRevealed(game.board.length);return}
    const timer=setTimeout(()=>dealing?setDealt(count=>count+1):setRevealed(count=>count+1),(dealing?235:590)*tempo)
    return ()=>clearTimeout(timer)
  },[atTable,cardsReady,dealt,dealTarget,revealed,motion,tempo,game.board.length])
  useEffect(()=>{
    if(!atTable||!motion||!cardsReady||!game.result||ending>=3)return
    const timer=setTimeout(()=>setEnding(step=>step+1),(ending===0?240:ending===1?590:430)*tempo)
    return ()=>clearTimeout(timer)
  },[atTable,motion,cardsReady,game.result,ending,tempo])

  const persistTable=useCallback((table:SavedTable|null)=>{
    setSaved(table)
    if(!account) {
      writeLocal('poker-guest-table',table)
      if(table?.game.result){
        const id=table.id+'-'+table.hand
        const rows=readLocal<HandRecord[]>('poker-guest-history',[])
        if(!rows.some(row=>row.id===id))writeLocal('poker-guest-history',[resultRecord(table.game,id,table.initial,'practice',table.settings.difficulty),...rows].slice(0,100))
      }
    }
  },[account])

  function showHand(hand:Game,resume=false){
    setMarkHand(false)
    setEnding(resume && hand.result ? 4 : 0)
    setDealt(resume?hand.players.reduce((sum,player)=>sum+player.hole.length,0):0)
    setRevealed(resume?hand.board.length:0)
    setShowReplay(false)
    setFeedback('')
  }
  const send=useCallback(async (data:Record<string,unknown>, action?:Action)=>{
    if(!account||!saved||lock.current)return
    lock.current=true;setBusy(true);setError('')
    try {
      const next=await api<SavedTable>('table/play',{data:{...data,room:saved.id,version:saved.version}})
      if(actor.current!==account)return
      if(next.hand!==saved.hand)showHand(next.game)
      if(action&&next.version===saved.version+1)setFeedback(consequence(action,saved.game,next.game))
      persistTable(next)
      if(next.game.result)refreshStats()
    } catch (reason) {
      if(reason instanceof ApiError && reason.status===404 && account && actor.current===account) {
        persistTable(null)
        refreshStats()
        open('play')
      }
      setError((reason as Error).message)
    }
    finally {lock.current=false;setBusy(false)}
  },[account,saved,persistTable,refreshStats])
  useEffect(()=>{
    if(!atTable||!ready||busy||error||game.turn===null||game.turn===0)return
    const turn=game.turn
    const timer=setTimeout(()=>{
      if(mode==='lesson')setLessonGame(playLessonBot(game,turn,lesson))
      else void send({bot:true})
    }, mode==='lesson'?1400:botDelay[botPace])
    return ()=>clearTimeout(timer)
  },[atTable,ready,busy,error,game,lesson,mode,saved,send,botPace])
  useEffect(()=>{
    if(lessonPassed&&!done.includes(lesson))learner.update({lessons:[...done,lesson]})
    if(page!=='lesson'||!game.result||lessonSaved.current.has(lessonId))return
    lessonSaved.current.add(lessonId)
    const result={...resultRecord(game,lessonId,1000,'lesson',null),lesson,
      moves:game.history.flatMap(event=>{
        if(event.kind==='street'||event.seat!==0)return []
        if(event.kind==='fold'||event.kind==='check'||event.kind==='call')return [{kind:event.kind}] as Action[]
        if(event.kind==='bet'||event.kind==='raise')return [{kind:event.kind,to:event.to}] as Action[]
        return []
      })}
    if(!account){
      const rows=readLocal<HandRecord[]>('poker-guest-history',[])
      writeLocal('poker-guest-history',[result,...rows.filter(row=>row.id!==result.id)].slice(0,100))
      return
    }
    const key='poker-lesson-outbox-'+account
    const pending=readLocal<HandRecord[]>(key,[])
    writeLocal(key,[...pending,result])
    void api<Summary>('lesson-result',{data:result}).then(summary=>{
      writeLocal(key,readLocal<HandRecord[]>(key,[]).filter(row=>row.id!==result.id))
      if(actor.current===account)setStats(summary)
    }).catch(()=>undefined)
  },[page,game,lessonId,lessonPassed,lesson,done,account,learner.update])
  useEffect(()=>{
    if(!account)return
    const key='poker-lesson-outbox-'+account
    for(const result of readLocal<HandRecord[]>(key,[])){
      void api('lesson-result',{data:result}).then(()=>{
        writeLocal(key,readLocal<HandRecord[]>(key,[]).filter(row=>row.id!==result.id));refreshStats()
      }).catch(()=>undefined)
    }
  },[account,refreshStats])
  function chooseLesson(index:number){
    if(!account){open('account');return}
    const hand=newLesson(index)
    setLesson(index);setLessonId(operationId());setLessonGame(hand);showHand(hand);open('lesson')
  }
  function next(){
    if(mode==='lesson')chooseLesson(lessonPassed&&lesson+1<lessons.length?lesson+1:lesson)
    else void send({next:true})
  }
  function playerAction(action:Action){
    if(mode==='lesson'){
      const updated=act(game,0,action)
      setFeedback(consequence(action,game,updated));setLessonGame(updated)
    } else void send({action},action)
  }
  function openCombination(){
    if(combinationDone)learner.update({combinationProgress:{step:0,furthest:0}})
    open('combination')
  }
  async function startRoom(setup=tableDraft, label=roomName, replace=false){
    if(!account){open('account');return}
    if(lock.current||(!replace&&saved)||loadingTable)return
    lock.current=true;setBusy(true);setError('')
    try {
      if(replace&&saved&&!saved.closed){
        await api('table/delete',{data:{room:saved.id,version:saved.version}})
        persistTable(null)
        refreshStats()
      }
      const room=(await api<{table:SavedTable|null}>('table/create',{data:{id:createId.current,name:label,settings:setup}})).table
      if(!room)throw new Error('Создайте стол ещё раз.')
      if(actor.current!==account)return
      setLastTable(setup)
      persistTable(room);showHand(room.game);refreshStats();open('table')
    } catch(reason){setError((reason as Error).message)}
    finally{lock.current=false;setBusy(false)}
  }
  async function deleteRoom() {
    if(!account||!saved||saved.closed||lock.current)return
    const amount=saved.game.result?saved.game.players[0].stack:saved.initial
    const terms=saved.game.result?'Остаток стека вернётся на баланс.':'Текущая раздача будет отменена. Стек на её начало вернётся на баланс.'
    if(!window.confirm('Удалить «'+(saved.name??'Комната с ботами')+'»? '+terms+' Возврат: '+money(amount)+' фишек.'))return
    lock.current=true;setBusy(true);setError('')
    try {
      await api('table/delete',{data:{room:saved.id,version:saved.version}})
      if(actor.current!==account)return
      persistTable(null)
      refreshStats()
    } catch (reason) {
      if(actor.current===account){
        if(reason instanceof ApiError && [404,409].includes(reason.status)){
          const room=await api<SavedTable|null>('table').catch(()=>undefined)
          if(room!==undefined&&actor.current===account)persistTable(room)
          refreshStats()
        }
        setError((reason as Error).message)
      }
    } finally {lock.current=false;setBusy(false)}
  }
  async function leave(){
    if(!saved?.game.result||lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{
      if(!leaveId.current)leaveId.current=operationId()
      if(account&&!saved.closed)await api('table/leave',{data:{id:leaveId.current,room:saved.id}})
      leaveId.current=''
      if(actor.current!==account)return
      persistTable(null);refreshStats();open('play')
    }catch(reason){setError((reason as Error).message)}
    finally{lock.current=false;setBusy(false)}
  }

  async function resume() {
    if(!account){open('account');return}
    if (!saved) return
    try {
      const room = account && !saved.closed ? await api<SavedTable|null>('table') : saved
      if (actor.current!==account) return
      if (!room) {
        persistTable(null)
        refreshStats()
        open('play')
        setError('Комната закрыта администратором.')
        return
      }
      persistTable(room)
      showHand(room.game,true)
      open('table')
    } catch (reason) { setError((reason as Error).message) }
  }
  function quickStart(guided=false){
    if(!account){open('account');return}
    if(loadingTable||busy)return
    if(saved&&!saved.closed&&!window.confirm('Начать новый стол? Текущая комната закроется, фишки вернутся на баланс.'))return
    const setup=guided?{...siteDefaults.table,count:1,difficulty:'easy' as const,hints:true}:siteDefaults.table
    if(guided)learner.update({preferences:{...preferences,hints:true}})
    createId.current=operationId()
    void startRoom(setup,'',!!saved)
  }
  function toggleTableHints(){
    learner.update({preferences:{...preferences,hints:!hints}})
  }
  function createRoom(){
    if(!account){open('account');return}
    if(loadingTable)return
    if(saved){open('play');return}
    setDraft({...siteDefaults.table,pace:preferences.botPace??siteDefaults.table.pace,hints:preferences.hints??profile.hints})
    setRoomName('')
    createId.current=operationId()
    open('bots')
  }
  async function reviewHand(row:HandRecord){
    try {
      const game = row.replay ? await api<Game|null>('table/replay?id='+encodeURIComponent(row.id)) : null
      setArchive({row,game})
    } catch (reason) {setError((reason as Error).message)}
  }
  function continueLearning(){
    if(!profile.basicsDone){open('basics');return}
    if(!profile.combinationDone){open('combination');return}
    const next=lessons.findIndex((_,index)=>!done.includes(index))
    if(next>=0)chooseLesson(next)
    else open('reference')
  }
  const tableStats=atTable ? account ? stats?.stats : ordinaryStats(readLocal<HandRecord[]>('poker-guest-history',[]).filter(hand=>hand.kind==='practice')) : null
  const inHand=atTable&&!game.result
  return <>
    <Navigation active={(['table','play','bots'] as Page[]).includes(page)?'play'
      : (['learn','lesson','basics','combination'] as Page[]).includes(page)?'learn'
      : page==='admin'?'admin':page==='account'||page==='settings'||page==='news'||page==='reference'?page:null}
      home={()=>open('menu')} go={section=>{if(section!==page)open(section)}}
      profile={()=>{open('account');refreshStats()}}
      avatar={profile.avatar??'♠'} name={account??undefined} admin={learner.account?.role==='admin'}/>
    {newVersion&&<div className="app-content update-banner" role="status"><strong>Доступно обновление</strong>
      {inHand?<p>Закончите раздачу, чтобы обновить страницу.</p>:<button className="secondary" onClick={()=>location.reload()}>Обновить страницу</button>}</div>}
    {error&&<div className="app-content"><p className="local-error" role="alert">{error} {page==='table'&&<button className="secondary" onClick={()=>setError('')}>Продолжить</button>}</p></div>}
    {!account&&['play','bots','table','lesson'].includes(page)?<main className="app-content"><p>Проверяем вход…</p></main>:page==='menu'? <main className="app-content local-page studio-menu">
      <section className="home-banner">
        <div className="home-copy">
          <h1>Покер с нуля</h1>
          <p>Сыграйте с ботами, соберите друзей за общим столом или начните с уроков.</p>
          <div className="hero-actions"><button className="primary" disabled={busy} onClick={saved?resume:()=>quickStart()}>{saved?'Продолжить раздачу':'Играть с ботами'} <Icon name="arrow"/></button>
          <button className="secondary" disabled={busy} onClick={saved?()=>quickStart():createRoom}>{saved?'Новый быстрый стол':'Настроить стол'}</button></div>
        </div>
        <div className="home-deck" aria-hidden="true">
          <div className="home-card home-card-back"><span>Q</span><strong>♥</strong></div>
          <div className="home-card home-card-front"><span>A</span><strong>♠</strong></div>
          <ChipArt/>
        </div>
      </section>
      {saved?<SavedRoom table={saved}/>:account&&<div className="home-continue"><span>Продолжить с места остановки</span><button className="secondary" onClick={completedLessons<5?continueLearning:()=>{open('account');const last=stats?.history[0];if(last)void reviewHand(last)}}>{completedLessons<5?'Следующий урок':stats?.history.length?'Последняя раздача':'Раздачи в профиле'}</button></div>}
      <div className="home-doors mode-gallery">
        <button className="side-panel game-door" onClick={()=>open('play')}><span><strong>Игра с друзьями</strong><small>Создать комнату или войти по коду.</small></span><span className="door-art chips friend-chips" aria-hidden="true"><i/><i/></span></button>
        <button className="side-panel game-door" disabled={loadingTable} onClick={saved?resume:createRoom}><span><strong>Стол с ботами</strong><small>Сыграть в своём темпе.</small></span><DoorArt type="chips"/></button>
        <button className="side-panel game-door" onClick={()=>open('learn')}><span><strong>Обучение</strong><small>Разобрать правила и комбинации.</small></span><DoorArt type="cards"/></button>
      </div>
    </main> : page==='play'? <main className="app-content local-page dashboard"><div className="page-intro"><div><h1>Играть</h1><p>{account?'На балансе '+(stats?.balance.toLocaleString('ru-RU')??'…')+' фишек':'Гостевой стол с ботами'}</p></div></div>
      {saved?<SavedRoom table={saved} resume={resume} remove={saved.closed?undefined:deleteRoom} busy={busy}/>:<button className="primary" disabled={loadingTable} onClick={createRoom}>Играть с ботами</button>}
      {account&&<FriendLobby key={account} render={(room,play,next,roomBusy)=>{
        const shared=room.game!
        return <div className="shared-table">
          <section className="table-panel"><PokerTable game={shared} masked dealt={shared.players.length*2} revealed={shared.board.length} ending={4} pace={pace} motion={motion} avatar={profile.avatar} focusHand={markHand}/></section>
          {shared.result&&!room.host?<p role="status">Следующую раздачу начинает хозяин.</p>:<ActionPanel key={room.version} game={shared} onAct={play} next={next} nextLabel="Следующая раздача" plain={hints} teach={toggleTableHints} showHand={()=>setMarkHand(value=>!value)} busy={roomBusy}/>}
          {shared.result&&<ResultPanel game={shared} feedback=""/>}
          <TableDisclosure title="История ходов"><History game={shared}/></TableDisclosure>
          {hints&&!shared.result&&<TableDisclosure title="Подсказки"><Guide mode="practice" game={shared} lesson={0} feedback="" hints/></TableDisclosure>}
        </div>
      }}/>}
    </main> : page==='bots'?<BotSetup name={roomName} setName={setRoomName} table={tableDraft} update={setDraft} start={()=>void startRoom()} balance={account?stats?.balance??null:null} busy={busy} last={lastTable}/>
    : page==='learn'?<main className="app-content local-page dashboard"><div className="page-intro"><div><h1>Обучение</h1><p>Пройдено {completedLessons} из 5</p></div><button className="primary" onClick={continueLearning}>Продолжить обучение</button></div>
      {lessonWrap&&<section className="side-panel lesson-finish"><p>{profile.combinationDone?'Вы научились выбирать лучшие пять карт. Закрепите это за столом.':'Вы разобрались, как устроен стол. Закрепите это в первой раздаче.'}</p><button className="primary" onClick={()=>quickStart(true)}>Сыграть раздачу с подсказками</button></section>}
      <ol className="lesson-route">{[
        ['Вводный урок','Как устроен стол и что означают действия.','4 шага',profile.basicsDone,()=>open('basics')],
        [combinationTitle,'Выбор лучших пяти карт и сравнение рук.',combinationSteps+' шагов',profile.combinationDone,openCombination],
        ...lessons.map((item,index)=>[item.title,item.detail,'4 этапа ставок',done.includes(index),()=>chooseLesson(index)] as const)
      ].map(([title,detail,steps,complete,go],index)=><li key={String(title)}><button className="side-panel lesson-door" onClick={go as ()=>void}>
        <span className="icon-tile" aria-hidden="true">{complete?'✓':index+1}</span><span><strong>{String(title)}</strong><small>{String(detail)}</small></span><span className="lesson-meta">{String(steps)}<small>{complete?'Пройден':'Доступен'}</small></span>
      </button></li>)}</ol>
      <QuickTraining profile={account} play={()=>quickStart(true)}/>
      <button className="secondary" onClick={()=>open('reference')}>Комбинации и упражнения</button>
    </main>
    : page==='settings'?<SettingsPage syncError={learner.syncError} retry={()=>void learner.flush()} preferences={preferences} hints={preferences.hints??saved?.settings.hints??profile.hints} update={value=>learner.update({preferences:value})} reset={()=>learner.update({preferences:defaultPreferences,hints:true})}/>
    : page==='news'?<main className="app-content local-page"><div className="page-intro"><h1>Что нового</h1></div>
      {changes.map(entry=><section className="side-panel local-stack release" key={entry.version}><h2>{entry.version}</h2><ul>{entry.notes.map(note=><li key={note}>{note}</li>)}</ul></section>)}</main>
    : page==='account'&&archive?<main className="app-content local-page">
      {archive.game?<Replay game={archive.game} close={()=>setArchive(null)}/>:<section className="side-panel local-stack">
        <h1>Итог раздачи</h1><p>{new Date(archive.row.date).toLocaleString('ru-RU')} · {({win:'Победа',loss:'Поражение',split:'Делёж'})[archive.row.outcome]}</p>
        <p>Изменение стека: {archive.row.net>0?'+':''}{money(archive.row.net)} фишек. Соперники: {archive.row.opponents.join(', ')}.</p>
        <p>Для этой записи доступен итог без пошагового журнала.</p><button className="secondary" onClick={()=>setArchive(null)}>К профилю</button>
      </section>}
    </main>: page==='account'?<AccountPage onReplay={row=>void reviewHand(row)} learner={learner} onContinue={continueLearning} onReference={()=>open('reference')} summary={stats} saved={saved} roomBusy={busy} onResume={resume} onPlay={createRoom} roomLoading={loadingTable} nextLesson={!profile.basicsDone?'Вводный урок':!profile.combinationDone?combinationTitle:lessons.find((_,index)=>!done.includes(index))?.title}/>
    : page==='admin'?learner.account?.role==='admin'?<AdminPanel account={account!} onDefaults={reloadDefaults}/>:<p className="app-content">Нужны права администратора.</p>
    : page==='basics'?<Basics initialStep={profile.basicsDone?0:profile.basicsStep} onStep={basicsStep=>learner.update({basicsStep})}
        finish={()=>{learner.update({basicsDone:true,basicsStep:0});open('learn');setLessonWrap(true)}}/>
    : page==='combination'?<CombinationLesson progress={profile.combinationProgress} onProgress={combinationProgress=>learner.update({combinationProgress})}
        onDone={()=>{learner.update({combinationDone:true,combinationProgress:{step:0,furthest:0}});open('learn');setLessonWrap(true)}}/>
    : page==='reference'?<Reference/>
    : atTable ?
    <main className="app-content table-screen">
      <div className="page-intro">
        <div><div className="eyebrow"><span/> {mode === 'lesson' ? `УЧЕБНАЯ РАЗДАЧА ${lesson + 1} ИЗ ${lessons.length}` : 'БЕЗЛИМИТНЫЙ ТЕХАССКИЙ ХОЛДЕМ'}</div>
          <h1>{mode === 'lesson' ? lessons[lesson].title : saved?.name??'Стол с ботами'}</h1>
          <p>{mode === 'lesson' ? lessons[lesson].detail : 'Соперников за столом: ' + saved!.settings.count + ' · ' + difficulties[saved!.settings.difficulty]}</p></div>
        {mode==='practice' && ready && game.result
          ? <button className="secondary" disabled={busy} onClick={()=>void leave()}>{saved?.closed?'Выйти':account?'Вернуть фишки и выйти':'Закрыть комнату'}</button>
          : <button className="secondary" onClick={()=>open(mode==='lesson'?'learn':'play')}>{mode==='lesson'?'К обучению':'Пауза и выход'}</button>}
      </div>
      <div className="game-grid">
        <aside className="table-overview" aria-label="Статистика и обучение">
          <TableDisclosure title="Ваша статистика">
            <section className="side-panel table-statistics">
              {tableStats ? <dl>
                <div><dt>Раздачи</dt><dd>{money(tableStats.played)}</dd></div>
                <div><dt>Победы</dt><dd>{money(tableStats.won)}</dd></div>
                <div><dt>Доля побед</dt><dd>{tableStats.played?Math.round(tableStats.won/tableStats.played*100):0}%</dd></div>
                <div><dt>{stats?'Баланс':'Ваш стек'}</dt><dd>{money(stats?.balance??game.players[0].stack)}</dd></div>
              </dl> : <p>Загружаем статистику…</p>}
            </section>
          </TableDisclosure>
          <TableDisclosure title="Прогресс обучения">
            <section className="side-panel table-statistics">
              <p>{completedLessons} из 5 уроков</p>
              <progress max={5} value={completedLessons} aria-label="Прогресс обучения"/>
              <button className="secondary" onClick={()=>open('learn')}>К урокам</button>
            </section>
          </TableDisclosure>
        </aside>
        <div className="main-column">
          <section className="table-panel" aria-label="Покерный стол">
            <div className="table-header"><div><span className="table-live"/><strong>Игровой стол</strong><span className="table-round">Раздача {mode==='lesson'?1:round}</span></div><span className="blinds"><Icon name="chip" size={15}/> Блайнды <strong>{mode==='lesson'?'10 / 20':saved!.settings.small+' / '+saved!.settings.big}</strong></span></div>
            <PokerTable game={game} dealt={dealt} revealed={revealed} ending={motion?ending:game.result?4:0} pace={pace} motion={motion} avatar={profile.avatar}/>
            <ol className="street-track" aria-label="Этапы раздачи">{[...streets, 'showdown' as const].map((stage, index) => {
              const stageIndex = ready && game.result?.reason === 'showdown' ? 4 : revealed < 3 ? 0 : revealed - 2
              return <li key={stage} className={index === stageIndex ? 'current' : index < stageIndex ? 'past' : ''} aria-current={index === stageIndex ? 'step' : undefined}><span/>{stage === 'showdown' ? 'Вскрытие' : streetNames[stage]}</li>
            })}</ol>
          </section>
          {mode==='practice'&&saved?.closed&&<p role="status">Комната закрыта. Остаток стека возвращён на баланс.</p>}
          {mode==='practice'&&saved?.closeAfterHand&&!saved.closed&&<p role="status">Комната закроется после этой раздачи.</p>}
          {ready&&game.result&&<div className="table-finish"><ResultPanel game={game} feedback={feedback}/>
            {mode==='practice'&&hints&&<button className="secondary" onClick={()=>chooseLesson(0)}>Потренироваться на учебном стеке</button>}
            {mode==='lesson'&&lessonPassed&&<p>Вы дошли до вскрытия и сравнили руки. <button className="secondary" onClick={()=>quickStart(true)}>Сыграть раздачу с подсказками</button></p>}
          </div>}
          {!ready ? <div className="action-panel reveal-status" role="status">{dealt < dealTarget ? 'Раздаём личные карты…' : !cardsReady ? 'Открываем общие карты…' : 'Определяем победителя…'}</div> : <ActionPanel key={`${mode}-${lesson}-${round}-${game.history.length}`} game={game} onAct={playerAction} next={next} nextLabel={mode === 'lesson' ? (lessonPassed && lesson + 1 < lessons.length ? 'Следующий урок' : 'Повторить урок') : 'Следующая раздача'} plain={hints} teach={mode==='practice'?toggleTableHints:undefined} showHand={()=>setMarkHand(value=>!value)} busy={busy} replay={mode==='practice'&&game.result?()=>setShowReplay(true):undefined} canNext={mode==='lesson'||(!saved?.closed&&game.players[0].stack>0)}/>}
          {ready && mode==='practice' && game.result && showReplay && <Replay game={game} close={()=>setShowReplay(false)}/>}
          {ready && mode === 'lesson' && game.result && !lessonPassed && <p className="below-table">Цель урока — {lesson === 1 ? 'сделать рейз и бет, затем дойти до вскрытия.' : 'дойти до вскрытия.'}</p>}
        </div>
        <aside className="sidebar table-sidebar">
          <TableDisclosure title="История ходов">{ready?<History game={game}/>:<p className="table-history-wait">Раздача обновляется…</p>}</TableDisclosure>
          {ready && !game.result && hints && mode==='lesson' && <TableDisclosure title="Подсказки"><Guide mode={mode} game={game} lesson={lesson} feedback={feedback} hints={hints}/></TableDisclosure>}
          {mode === 'lesson' && <section className="side-panel lesson-list"><div className="side-heading"><span className="icon-tile"><Icon name="book"/></span><h2>План обучения</h2></div>
            <button onClick={openCombination}><span className="number">{combinationDone ? <Icon name="check" size={15}/> : 1}</span><span><strong>{combinationTitle}</strong><small>Пять карт и сравнение рук</small></span><Icon name="chevron" size={15}/></button>
            {lessons.map((item, index) => <button key={item.title} className={index === lesson ? 'chosen' : ''} aria-current={index === lesson ? 'step' : undefined} onClick={() => chooseLesson(index)}><span className="number">{done.includes(index) ? <Icon name="check" size={15}/> : index + 2}</span><span><strong>{item.title}</strong><small>{item.detail}</small></span><Icon name="chevron" size={15}/></button>)}
          </section>}

          {(mode === 'lesson' || (mode === 'practice' && hints)) && <Glossary/>}
        </aside>
      </div>
      {learner.syncError && <p className="below-table" role="status">{learner.syncError} <button className="secondary" onClick={() => void learner.flush()}>Повторить</button></p>}
    </main> : <main className="app-content"><p>Стол загружается…</p></main>}
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="footer-identity"><strong><span aria-hidden="true">♠</span> Покер с нуля</strong><small>Тренажёр на условные фишки</small></div>
        <nav aria-label="Ссылки в подвале">
          <button onClick={()=>open('learn')}>Обучение</button>
          <button onClick={()=>open('reference')}>Памятка</button>
          <button onClick={()=>open('news')}>Что нового</button>
        </nav>
        <small>Версия {version}</small>
      </div>
    </footer>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
