import { defaultBots, type BotStyle } from './profile.ts'
import type { Difficulty } from './local-game.ts'
import { bestHand, cards, compareHands, handName, rankText, type Card, type Hand } from './cards.ts'
import { act, legalActions, potSize, startHand, type Action, type Game, type Street } from './engine.ts'

export const streetNames: Record<Street, string> = { preflop: 'Префлоп', flop: 'Флоп', turn: 'Тёрн', river: 'Ривер' }
export const streetNotes: Record<Street, string> = {
  preflop: 'У каждого две личные карты. В центре пока пусто. Два игрока уже внесли обязательные ставки: 10 и 20 фишек. Это блайнды. Первым ходит тот, кто сидит слева от игрока, внёсшего 20.',
  flop: 'В центре открылись сразу три общие карты. Теперь у вас есть пять карт для первой комбинации: две ваши и три общие. Ходы идут по кругу, начиная слева от метки D.',
  turn: 'Открылась четвёртая общая карта. Теперь у вас шесть карт на выбор. Для комбинации всё равно нужны ровно пять. Начинается новый круг ставок.',
  river: 'Открылась пятая общая карта. Начинается последний круг ставок. Если останутся хотя бы двое, они покажут карты и сравнят свои лучшие пятёрки.',
}

export const actionNames = { fold: 'Фолд', check: 'Чек', call: 'Колл', bet: 'Бет', raise: 'Рейз' }
export const actionNotes = {
  fold: 'Сбросить карты и выйти из раздачи.',
  check: 'Передать ход без ставки.',
  call: 'Уравнять текущую ставку.',
  bet: 'Сделать первую ставку на этой улице.',
  raise: 'Увеличить текущую ставку.',
}

export const seats = ['Вы', 'Мира', 'Лев', 'Ника'].map(name => ({ name, stack: 1000 }))

export const lessons = [
  {
    title: 'Первые ходы',
    detail: 'Блайнды и круги ставок',
    deck: 'Q♠ 8♥ A♠ K♦ 7♣ 6♥ J♦ 10♣ 2♣ A♥ 9♦ 4♠ 3♠ 2♦ 4♥ K♣',
    objective: 'Начните с «Колл 20», чтобы внести 20 фишек и остаться в игре. Когда ставка равна нулю, попробуйте «Чек», чтобы передать ход.',
  },
  {
    title: 'Ставка и рейз',
    detail: 'Как управлять размером банка',
    deck: 'Q♠ 8♥ K♠ A♦ 7♣ 6♥ K♦ Q♣ 2♣ K♥ 9♦ 4♠ 3♠ J♦ 4♥ 3♣',
    objective: 'Повышайте ставку кнопкой «Рейз». Когда в новом круге ставок до вас все передадут ход, попробуйте сделать первую ставку кнопкой «Бет».',
  },
  {
    title: 'До вскрытия',
    detail: 'Как сравнить две руки',
    deck: 'Q♠ 8♥ A♠ A♦ 7♣ 6♥ J♦ 10♣ 2♣ A♥ 9♦ 4♠ 3♠ 2♦ 4♥ K♣',
    objective: 'Уравнивайте ставки или передавайте ход. Когда игроки покажут карты, найдите дополнительную карту, которая решила исход при паре тузов у обоих игроков.',
  },
]

export function newLesson(index: number) {
  return startHand(seats, 0, cards(lessons[index].deck))
}

export function playLessonBot(game: Game, seat: number, lesson: number): Game {
  const legal = legalActions(game, seat)!
  const folds = lesson === 2 ? seat >= 2 : seat === 2
  const action: Action = folds && legal.call ? { kind: 'fold' }
    : legal.call ? { kind: 'call' } : { kind: 'check' }
  return act(game, seat, action)
}

type BotView = {
  hole: Card[]
  board: Card[]
  style: BotStyle
  legal: NonNullable<ReturnType<typeof legalActions>>
  pot: number
}

function chooseBotMove({ hole, board, style, legal, pot }: BotView, random: () => number, difficulty: Difficulty): Action {
  const hand = bestHand([...board, ...hole])
  const high = Math.max(...hole.map(card => card.rank))
  const low = Math.min(...hole.map(card => card.rank))
  const paired = high === low
  const preflop = paired ? 0.53 + high / 45 : (high + low) / 42 + (hole[0].suit === hole[1].suit ? 0.08 : 0)
  let strength = preflop
  if (hand) {
    const boardHand = bestHand(board)
    const playsBoard = boardHand && compareHands(boardHand, hand) === 0
    const usesPocketCard = hand.cards.some(card => hole.some(pocket => pocket.rank === card.rank && pocket.suit === card.suit))
    strength = playsBoard ? 0.25 : hand.category / 9 + (usesPocketCard ? 0.41 : 0.22)
  }
  const strategy = { easy: { aggression: 0.30, threshold: 0.87, tolerance: 0.94 }, medium: { aggression: 1, threshold: 0.75, tolerance: 1 }, hard: { aggression: 1.65, threshold: 0.64, tolerance: 0.86 } }[difficulty]
  const aggression = strategy.aggression * { careful: 0.18, raiser: 0.60, caller: 0.10 }[style]
  const tolerance = { careful: 0.36, raiser: 0.54, caller: 0.79 }[style]
  const pressure = legal.call / Math.max(1, pot + legal.call)
  if (legal.wager && strength + random() * 0.28 > strategy.threshold + pressure && random() < aggression) {
    const { kind, min, max } = legal.wager
    return { kind, to: Math.min(max, Math.max(min, min + Math.floor(pot * aggression / 2))) }
  }
  if (legal.check) return { kind: 'check' }
  return strength * tolerance * strategy.tolerance + random() * 0.14 >= pressure ? { kind: 'call' } : { kind: 'fold' }
}

export function playBot(game: Game, seat: number, random = Math.random, style: BotStyle = defaultBots.styles[seat - 1] ?? 'careful', difficulty: Difficulty = 'medium'): Game {
  const action = chooseBotMove({
    hole: game.players[seat].hole, board: game.board, style, legal: legalActions(game, seat)!, pot: potSize(game),
  }, random, difficulty)
  return act(game, seat, action)
}

export const sampleHands = [
  ['Роял-флеш', 'A♠ K♠ Q♠ J♠ 10♠', 'Стрит-флеш до туза.'],
  ['Стрит-флеш', '9♥ 8♥ 7♥ 6♥ 5♥', 'Пять карт подряд одной масти.'],
  ['Каре', 'Q♠ Q♥ Q♦ Q♣ 3♥', 'Четыре карты одного достоинства.'],
  ['Фулл-хаус', 'J♠ J♥ J♣ 4♦ 4♣', 'Тройка и пара.'],
  ['Флеш', 'A♦ J♦ 8♦ 6♦ 2♦', 'Пять карт одной масти.'],
  ['Стрит', 'A♣ 2♦ 3♠ 4♥ 5♦', 'Пять карт подряд. Здесь туз считается единицей.'],
  ['Тройка', '8♠ 8♦ 8♣ K♥ 5♦', 'Три карты одного достоинства.'],
  ['Две пары', 'K♣ K♥ 6♠ 6♦ J♣', 'Две пары карт разного достоинства.'],
  ['Пара', 'A♥ A♠ J♦ 8♣ 4♥', 'Две карты одного достоинства.'],
  ['Старшая карта', 'K♠ J♦ 8♣ 5♥ 2♦', 'При отсутствии комбинации сравнивают карты по старшинству.'],
]

export const quiz = [
  { board: 'K♣ 9♦ 9♣ 5♠ 2♥', first: 'A♣ 7♣', second: 'Q♦ J♠', answer: 0, why: 'У обоих пара девяток. Туз Миры старше дамы Льва. Туз — кикер, то есть дополнительная карта, решившая исход.' },
  { board: 'A♦ K♦ Q♦ J♦ 10♦', first: 'A♣ A♠', second: '9♦ 8♦', answer: 2, why: 'Роял-флеш целиком лежит на столе. Оба игрока используют эти пять карт и делят банк.' },
  { board: '2♣ 6♦ 9♦ 10♦ K♥', first: 'K♣ 6♠', second: 'A♦ 3♦', answer: 1, why: 'Две пары Миры уступают флешу Льва из пяти бубновых карт.' },
]

function nameComparison(winner: Hand, other: Hand) {
  if (winner.category !== other.category) return `Старшинство комбинаций: ${handName(winner).toLowerCase()} сильнее, чем ${handName(other).toLowerCase()}.`
  const difference = winner.ranks.findIndex((rank, index) => rank !== other.ranks[index])
  const kickerStarts = [0, 1, 2, 1, Infinity, 0, Infinity, 1, Infinity][winner.category]
  if (difference < 0) return ''
  const ranks = `${rankText(winner.ranks[difference])} старше ${rankText(other.ranks[difference])}`
  if (winner.category === 5 || winner.category === 0) return `Решающая карта: ${ranks}.`
  return difference >= kickerStarts ? `Победу решил кикер: ${ranks}.` : `Решило старшинство комбинации: ${ranks}.`
}

export function potExplanation(game: Game, pot: NonNullable<Game['result']>['pots'][number]) {
  const result = game.result!
  if (result.reason === 'folds') return 'Все соперники сбросили карты. Оставшийся игрок забирает банк, карты соперников остаются закрытыми.'
  if (pot.winners.length > 1) {
    const extra = pot.amount % pot.winners.length
    const oddChips = extra === 1 ? ' Оставшаяся фишка достаётся первому из победителей по часовой стрелке от дилера.'
      : extra > 1 ? ' Оставшиеся фишки распределяются по одной между победителями по часовой стрелке от дилера.' : ''
    return 'Лучшие пятикарточные руки равны. Игроки делят этот банк.' + oddChips
  }
  const winner = result.hands[pot.winners[0]]!
  const otherHands = pot.eligible.filter(seat => !pot.winners.includes(seat)).map(seat => result.hands[seat]!)
  const runnerUp = otherHands.sort((a, b) => compareHands(b, a))[0]
  return runnerUp ? nameComparison(winner, runnerUp) : 'Этот игрок остался единственным претендентом на банк.'
}
