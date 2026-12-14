import { bestHand, compareHands, deckShuffled, type Card, type Hand } from './cards.ts'

export const streets = ['preflop', 'flop', 'turn', 'river'] as const
export type Street = typeof streets[number]
export type ActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise'
export type Action = { kind: 'fold' | 'check' | 'call' } | { kind: 'bet' | 'raise'; to: number }
export type Player = {
  name: string
  stack: number
  hole: Card[]
  committed: number
  streetBet: number
  folded: boolean
  out: boolean
  actedAt: number | null
}
export type Event =
  | { kind: 'street'; street: Street }
  | { kind: ActionKind | 'small' | 'big' | 'refund'; seat: number; amount: number; to: number; allIn?: boolean }

export type Pot = { amount: number; eligible: number[]; winners: number[]; awards: { seat: number; amount: number }[] }
export type Result = { reason: 'folds' | 'showdown'; hands: (Hand | null)[]; pots: Pot[]; total: number }
export type Game = {
  players: Player[]
  dealer: number
  small: number
  big: number
  bigBlind: number
  deck: Card[]
  board: Card[]
  street: Street
  currentBet: number
  minRaise: number
  turn: number | null
  history: Event[]
  result: Result | null
}

const nextSeat = (length: number, after: number, matches: (seat: number) => boolean) => {
  for (let step = 1; step <= length; step++) {
    const seat = (after + step) % length
    if (matches(seat)) return seat
  }
  return null
}
const live = (player: Player) => !player.folded && !player.out
const canAct = (player: Player) => live(player) && player.stack > 0
export const potSize = (game: Game) => game.result?.total ?? game.players.reduce((sum, player) => sum + player.committed, 0)

export function startHand(seats: { name: string; stack: number }[], previousDealer = -1, deck = deckShuffled(), bigBlind = 20, smallBlind = Math.floor(bigBlind / 2)): Game {
  const funded = (seat: number) => seats[seat].stack > 0
  const count = seats.filter(seat => seat.stack > 0).length
  if (count < 2) throw new Error('Для раздачи нужны хотя бы два игрока с фишками')
  const dealer = nextSeat(seats.length, previousDealer, funded)!
  const small = count === 2 ? dealer : nextSeat(seats.length, dealer, funded)!
  const big = nextSeat(seats.length, small, funded)!
  const players = seats.map(({ name, stack }) => ({
    name, stack, hole: [], committed: 0, streetBet: 0, folded: false, out: stack === 0, actedAt: null,
  } satisfies Player)) as Player[]
  const game: Game = {
    players, dealer, small, big, bigBlind, deck: [...deck], board: [], street: 'preflop',
    currentBet: bigBlind, minRaise: bigBlind, turn: null, history: [{ kind: 'street', street: 'preflop' }], result: null,
  }
  for (let round = 0; round < 2; round++) {
    let seat = dealer
    for (let i = 0; i < count; i++) {
      seat = nextSeat(players.length, seat, funded)!
      players[seat].hole.push(draw(game))
    }
  }
  for (const [seat, kind, blind] of [[small, 'small', smallBlind], [big, 'big', bigBlind]] as const) {
    const amount = Math.min(players[seat].stack, blind)
    pay(players[seat], amount)
    game.history.push({ seat, kind, amount, to: amount, allIn: players[seat].stack === 0 })
  }
  advance(game, big)
  return game
}

function draw(game: Game): Card {
  const card = game.deck.shift()
  if (!card) throw new Error('В колоде закончились карты')
  return card
}

function pay(player: Player, amount: number) {
  player.stack -= amount
  player.committed += amount
  player.streetBet += amount
}

function priceToMatch(game: Game, seat: number): number {
  if (game.players.some((player, index) => index !== seat && canAct(player))) return game.currentBet
  return Math.max(0, ...game.players.filter((player, index) => index !== seat && live(player)).map(player => player.streetBet))
}

export function legalActions(game: Game, seat: number) {
  if (game.turn !== seat || game.result) return null
  const player = game.players[seat]
  const owed = Math.max(0, priceToMatch(game, seat) - player.streetBet)
  const maximum = player.stack + player.streetBet
  const minimum = game.currentBet + game.minRaise
  const reopened = player.actedAt === null || game.currentBet - player.actedAt >= game.minRaise
  const opponentCanAct = game.players.some((opponent, index) => index !== seat && canAct(opponent))
  const wager = reopened && opponentCanAct && maximum > game.currentBet
    ? { kind: game.currentBet === 0 ? 'bet' as const : 'raise' as const, min: Math.min(minimum, maximum), max: maximum }
    : null
  return { check: owed === 0, call: Math.min(player.stack, owed), owed, wager }
}

export function act(state: Game, seat: number, action: Action): Game {
  const legal = legalActions(state, seat)
  if (!legal) throw new Error('Сейчас ход другого игрока')
  const game = structuredClone(state)
  const player = game.players[seat]
  let amount = 0
  switch (action.kind) {
    case 'fold':
      player.folded = true
      break
    case 'check':
      if (!legal.check) throw new Error('Сначала нужно уравнять ставку')
      break
    case 'call':
      if (!legal.call) throw new Error('Нет ставки для колла')
      amount = legal.call
      break
    case 'bet':
    case 'raise': {
      const { wager } = legal
      if (!wager || wager.kind !== action.kind || !Number.isInteger(action.to) || action.to < wager.min || action.to > wager.max) {
        throw new Error('Недопустимый размер ставки')
      }
      amount = action.to - player.streetBet
      const increase = action.to - game.currentBet
      if (increase >= game.minRaise) game.minRaise = increase
      game.currentBet = action.to
      break
    }
    default:
      throw new Error('Неизвестный ход')
  }
  pay(player, amount)
  player.actedAt = game.currentBet
  game.history.push({ kind: action.kind, seat, amount, to: player.streetBet, allIn: player.stack === 0 })
  advance(game, seat)
  return game
}

function refundUncalled(game: Game) {
  const bets = game.players.map((player, seat) => ({ seat, bet: player.streetBet })).sort((a, b) => b.bet - a.bet)
  const amount = bets[0].bet - bets[1].bet
  if (amount <= 0) return
  const seat = bets[0].seat
  const player = game.players[seat]
  pay(player, -amount)
  game.history.push({ kind: 'refund', seat, amount, to: player.streetBet })
}

function advance(game: Game, after: number) {
  const remaining = game.players.filter(live)
  if (remaining.length === 1) {
    refundUncalled(game)
    settle(game, 'folds')
    return
  }
  const actionableCount = remaining.filter(canAct).length
  const pending = (seat: number) => {
    const player = game.players[seat]
    return canAct(player) && (player.streetBet < priceToMatch(game, seat) || (actionableCount > 1 && player.actedAt === null))
  }
  game.turn = nextSeat(game.players.length, after, pending)
  if (game.turn !== null) return
  refundUncalled(game)
  if (game.street === 'river') {
    settle(game, 'showdown')
    return
  }
  game.street = streets[streets.indexOf(game.street) + 1]
  draw(game)
  const count = game.street === 'flop' ? 3 : 1
  for (let i = 0; i < count; i++) game.board.push(draw(game))
  for (const player of game.players) {
    player.streetBet = 0
    player.actedAt = null
  }
  game.currentBet = 0
  game.minRaise = game.bigBlind
  game.history.push({ kind: 'street', street: game.street })
  advance(game, game.dealer)
}

function settle(game: Game, reason: Result['reason']) {
  const hands = game.players.map(player => live(player) && reason === 'showdown' ? bestHand([...game.board, ...player.hole]) : null)
  const surviving = game.players.flatMap((player, seat) => live(player) ? [seat] : [])
  const levels = [...new Set(game.players.map(player => player.committed))].filter(Boolean).sort((a, b) => a - b)
  let lower = 0
  const pots = levels.map(level => {
    const amount = (level - lower) * game.players.filter(player => player.committed >= level).length
    lower = level
    const eligible = reason === 'folds' ? surviving : surviving.filter(seat => game.players[seat].committed >= level)
    // Merge consecutive layers with the same contenders, including dead money.
    return { amount, eligible }
  }).reduce<{ amount: number; eligible: number[] }[]>((merged, pot) => {
    const previous = merged.at(-1)
    if (previous && previous.eligible.join() === pot.eligible.join()) previous.amount += pot.amount
    else merged.push(pot)
    return merged
  }, []).map(({ amount, eligible }) => {
    const order = Array.from({ length: game.players.length }, (_, i) => (game.dealer + i + 1) % game.players.length)
    const ranked = order.filter(seat => eligible.includes(seat))
    if (reason === 'showdown') ranked.sort((a, b) => compareHands(hands[b]!, hands[a]!))
    const winners = ranked.filter(seat => reason === 'folds' || compareHands(hands[seat]!, hands[ranked[0]]!) === 0)
    const awards = winners.map((seat, index) => ({
      seat, amount: Math.floor(amount / winners.length) + Number(index < amount % winners.length),
    }))
    for (const award of awards) game.players[award.seat].stack += award.amount
    return { amount, eligible, winners, awards }
  })
  game.turn = null
  game.result = { reason, hands, pots, total: pots.reduce((sum, pot) => sum + pot.amount, 0) }
}
