import { useEffect, useRef, useState } from 'react'
import { bestHand, cardKey, compareHands, handName, rankText, type Card } from './cards.ts'
import { examples, matchups, opening, type HandExample } from './combination-examples.ts'

export const combinationTitle = 'Как собрать комбинацию'
export const combinationSteps = 1 + examples.length + matchups.length
export type CombinationProgress = { step: number; furthest: number }
const suitNames = { '♥': 'черви', '♦': 'бубны', '♣': 'трефы', '♠': 'пики' }
const rankNames: Record<number, string> = { 11: 'Валет', 12: 'Дама', 13: 'Король', 14: 'Туз' }
const spokenCard = (card: Card) => (rankNames[card.rank] ?? rankText(card.rank)) + ', ' + suitNames[card.suit]
const emptySlots = (count: number) => Array.from({ length: count }, (_, i) =>
  <span key={i} className="card card-empty" aria-hidden="true">◇</span>)

function CardFace({ card }: { card: Card }) {
  return <><span>{rankText(card.rank)}</span><b>{card.suit}</b></>
}

function CardRow({ cards, highlight = false }: { cards: Card[]; highlight?: boolean }) {
  return <div className="study-cards">{cards.map(card => <span key={cardKey(card)} aria-label={spokenCard(card)} role="img"
    className={'card card-face ' + ('♥♦'.includes(card.suit) ? 'red' : '') + (highlight ? ' card-picked' : '')}><CardFace card={card}/></span>)}</div>
}

function BuildHand({ example, onSolved }: { example: HandExample; onSolved: () => void }) {
  const [picked, setPicked] = useState<Card[]>([])
  const [checked, setChecked] = useState(false)
  const available = [...example.privateCards, ...example.board]
  const chosen = checked ? bestHand(picked) : null
  const best = checked ? bestHand(available) : null
  const correct = !!chosen && !!best && compareHands(chosen, best) === 0

  function toggle(card: Card) {
    if (checked) return
    setPicked(previous => previous.includes(card) ? previous.filter(item => item !== card)
      : previous.length < 5 ? [...previous, card] : previous)
  }
  function check() {
    setChecked(true)
    if (compareHands(bestHand(picked)!, bestHand(available)!) === 0) onSolved()
  }
  function row(cards: Card[], label: string, placeholders = 0) {
    return <div className="study-group"><h3>{label}</h3>
      <div className="study-cards">{cards.map(card => {
        const selected = picked.includes(card)
        const mark = best && !correct ? (selected && !best.cards.includes(card) ? 'replace' : !selected && best.cards.includes(card) ? 'add' : '') : ''
        return <button type="button" key={cardKey(card)} className={['study-card', selected ? 'picked' : '', mark].join(' ')}
          aria-label={spokenCard(card) + (mark === 'replace' ? ', заменить' : mark === 'add' ? ', добавить' : '')}
          aria-pressed={selected} aria-disabled={checked || (!selected && picked.length >= 5)} onClick={() => toggle(card)}>
          <span className={'card card-face ' + ('♥♦'.includes(card.suit) ? 'red' : '')} aria-hidden="true"><CardFace card={card}/></span>
          <span className="study-card-mark" aria-hidden="true">{mark === 'replace' ? '×' : mark === 'add' ? '+' : selected ? '✓' : ''}</span>
        </button>
      })}{emptySlots(placeholders)}</div>
    </div>
  }

  return <>
    <div className="study-table">{row(example.privateCards, 'Ваши две карты')}{row(example.board, 'Общие карты', 5 - example.board.length)}</div>
    <div className="study-check">
      <strong role="status">Выбрано {picked.length} из 5</strong>
      {checked && !correct ? <button className="secondary" onClick={() => setChecked(false)}>Попробовать ещё раз</button>
        : <button className="primary" disabled={picked.length !== 5 || checked} onClick={check}>Проверить</button>}
    </div>
    {chosen && best && <div className="study-feedback" role="status">
      <strong>{correct ? 'Верно: ' + handName(best).toLowerCase() : 'Вы выбрали «' + handName(chosen).toLowerCase() + '». Можно собрать сильнее.'}</strong>
      <p>{example.why}</p>
      {!correct && <p><b>× Уберите</b> {picked.filter(card => !best.cards.includes(card)).map(cardKey).join(', ')}. <b>+ Добавьте</b> {best.cards.filter(card => !picked.includes(card)).map(cardKey).join(', ')}.</p>}
      {correct && <p>{example.personal}</p>}
    </div>}
  </>
}

function ComparePlayers({ matchup, onSolved }: { matchup: typeof matchups[number]; onSolved: () => void }) {
  const [answer, setAnswer] = useState<number | null>(null)
  const correct = answer === matchup.answer
  return <>
    <div className="study-table">
      <div className="study-group"><h3>Общие карты</h3><CardRow cards={matchup.board}/></div>
      <div className="study-opponents">{[matchup.first, matchup.second].map((pocket, index) => {
        const hand = answer === null ? null : bestHand([...matchup.board, ...pocket])!
        return <div className="study-group" key={index}><h3>{index === 0 ? 'Ваши две карты' : 'Карты соперника'}</h3>
          <CardRow cards={pocket}/>
          {hand && <><p>{matchup.answer === 2 ? 'Равная пятёрка' : matchup.answer === index ? 'Выигрышная пятёрка' : 'Лучшая пятёрка'} · {handName(hand)}</p><CardRow cards={hand.cards} highlight={matchup.answer === 2 || matchup.answer === index}/></>}
        </div>
      })}</div>
    </div>
    <div className="study-answers" aria-label="Кто победил?">
      {['Я', 'Соперник', 'Ничья'].map((label, index) => <button key={label} className="secondary"
        aria-pressed={answer === index} disabled={answer !== null} onClick={() => {
          setAnswer(index)
          if (index === matchup.answer) onSolved()
        }}>{label}</button>)}
    </div>
    {answer !== null && <div className="study-feedback" role="status"><strong>{correct ? 'Верно!' : 'Разберём этот результат'}</strong>
      <p>{matchup.why}</p>{!correct && <button className="secondary" onClick={() => setAnswer(null)}>Попробовать ещё раз</button>}
    </div>}
  </>
}

export function CombinationLesson({ progress, onProgress, onDone }: {
  progress: CombinationProgress
  onProgress: (progress: CombinationProgress) => void
  onDone: () => void
}) {
  const { step, furthest } = progress
  const example = examples[step - 1]
  const matchup = matchups[step - 1 - examples.length]
  const title = step === 0 ? 'Почему у меня две карты, если для комбинации нужно пять?'
    : example?.title ?? 'Кто победил?'
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [step])
  const solved = () => onProgress({ step, furthest: Math.max(furthest, step + 1) })
  return <main className="app-content study">
    <div className="page-intro"><div><div className="eyebrow"><span/> УРОК 1 · ШАГ {step + 1} ИЗ {combinationSteps}</div>
      <h1>{combinationTitle}</h1></div></div>
    <section className="side-panel study-step">
      <h2 tabIndex={-1} ref={heading}>{title}</h2>
      <p>{step === 0 ? opening.text : example?.text ?? matchup.text}</p>
      {step === 0 ? <div className="study-table">
        <div className="study-group"><h3>Ваши две карты</h3><CardRow cards={opening.privateCards}/></div>
        <div className="study-group"><h3>Общие карты пока закрыты</h3><div className="study-cards">{emptySlots(5)}</div></div>
      </div> : example ? <BuildHand key={step} example={example} onSolved={solved}/>
        : <ComparePlayers key={step} matchup={matchup} onSolved={solved}/>}
      <div className="basics-controls">
        {step > 0 && <button className="secondary" onClick={() => onProgress({ step: step - 1, furthest })}>Назад</button>}
        <button className="primary" disabled={step > 0 && furthest <= step} onClick={() => {
          if (step === combinationSteps - 1) onDone()
          else onProgress({ step: step + 1, furthest: Math.max(furthest, step + 1) })
        }}>{step === combinationSteps - 1 ? 'Завершить урок' : 'Дальше'}</button>
      </div>
    </section>
  </main>
}
