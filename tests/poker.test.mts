import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bestHand, cards, compareHands, deckShuffled, handName } from '../src/cards.ts'
import { act, legalActions, startHand, type Action, type Game } from '../src/engine.ts'
import { lessons, newLesson, playBot, playLessonBot } from '../src/training.ts'

const stacks = (...amounts: number[]) => amounts.map((stack, index) => ({ stack, name: String(index) }))
const move = (game: Game, action: Action) => act(game, game.turn!, action)

function assertChips(game: Game, total: number) {
  const chips = game.players.reduce((sum, player) => sum + player.stack + (game.result ? 0 : player.committed), 0)
  assert.equal(chips, total)
}

test('A–2–3–4–5 is a five-high straight', () => {
  const wheel = bestHand(cards('A♠ 2♦ 3♣ 4♥ 5♠ K♠ 9♥'))!
  const six = bestHand(cards('2♠ 3♦ 4♣ 5♥ 6♠ A♥ 9♦'))!
  assert.equal(handName(wheel), 'Стрит')
  assert.deepEqual(wheel.ranks, [5])
  assert.ok(compareHands(six, wheel) > 0)
})

test('same pair is decided by the first differing kicker', () => {
  const board = 'K♣ 9♦ 9♣ 5♠ 2♥'
  assert.ok(compareHands(bestHand(cards(board + ' A♣ 7♣'))!, bestHand(cards(board + ' Q♦ J♠'))!) > 0)
})

test('a shared royal flush splits the pot, including an odd chip left of the dealer', () => {
  const deck = cards('9♣ 8♣ 3♦ 2♣ 4♣ 3♣ K♣ Q♦ J♦ 10♦ K♥ K♦ Q♥ A♦')
  let game = startHand(stacks(40, 100, 100), -1, deck, 11)
  game = move(game, { kind: 'call' })
  game = move(game, { kind: 'call' })
  while (game.turn !== null) game = move(game, { kind: 'check' })
  assert.equal(game.result?.reason, 'showdown')
  assert.deepEqual(game.result?.pots[0].awards, [{ seat: 1, amount: 11 }, { seat: 2, amount: 11 }, { seat: 0, amount: 11 }])
  assert.ok(game.result?.hands.every(hand => hand && hand.cards.every(card => game.board.includes(card))))
  assertChips(game, 240)

  let odd = startHand(stacks(100, 100, 100), -1, deck, 11)
  odd = move(odd, { kind: 'call' })
  odd = move(odd, { kind: 'fold' })
  // The small blind put in 5. Two tied hands split 27.
  while (odd.turn !== null) odd = move(odd, { kind: 'check' })
  assert.deepEqual(odd.result?.pots[0].awards, [{ seat: 2, amount: 14 }, { seat: 0, amount: 13 }])
  assertChips(odd, 300)
})

test('short all-in allows the unacted player to raise but does not reopen for earlier actors', () => {
  let game = startHand(stacks(300, 75, 300, 300))
  assert.equal(game.turn, 3)
  assert.throws(() => act(game, 0, { kind: 'call' }))
  assert.throws(() => move(game, { kind: 'check' }))
  assert.throws(() => move(game, { kind: 'raise', to: 39 }))
  game = move(game, { kind: 'raise', to: 60 })
  game = move(game, { kind: 'call' })
  assert.deepEqual(legalActions(game, 1)?.wager, { kind: 'raise', min: 75, max: 75 })
  game = move(game, { kind: 'raise', to: 75 })
  assert.deepEqual(legalActions(game, 2)?.wager, { kind: 'raise', min: 115, max: 300 })
  game = move(game, { kind: 'call' })
  assert.equal(legalActions(game, 3)?.call, 15)
  assert.equal(legalActions(game, 3)?.wager, null)
  assert.throws(() => move(game, { kind: 'raise', to: 115 }))
  assertChips(game, 975)
})

test('cumulative short all-ins can reopen a full raise', () => {
  let game = startHand(stacks(75, 105, 300, 300))
  game = move(game, { kind: 'raise', to: 60 })
  game = move(game, { kind: 'raise', to: 75 })
  game = move(game, { kind: 'raise', to: 105 })
  game = move(game, { kind: 'call' })
  assert.deepEqual(legalActions(game, 3)?.wager, { kind: 'raise', min: 145, max: 300 })
})

test('main and side pots go to different winners and uncalled chips are returned', () => {
  // Deal from seat 1, then 2, then 0. Seat 0 has aces, 1 kings, 2 queens.
  const deck = cards('K♦ Q♦ A♠ K♣ Q♣ A♥ 2♣ 4♠ 8♥ 9♣ 5♠ 10♠ 5♦ 3♣')
  let game = startHand(stacks(50, 100, 200), -1, deck)
  game = move(game, { kind: 'raise', to: 50 })
  assertChips(game, 350)
  game = move(game, { kind: 'raise', to: 100 })
  game = move(game, { kind: 'call' })
  assert.deepEqual(game.result?.pots.map(pot => [pot.amount, pot.winners]), [[150, [0]], [100, [1]]])
  assert.deepEqual(game.players.map(player => player.stack), [150, 100, 100])
  assertChips(game, 350)

  game = startHand(stacks(50, 100, 200), -1, deck)
  game = move(game, { kind: 'raise', to: 50 })
  game = move(game, { kind: 'call' })
  game = move(game, { kind: 'raise', to: 200 })
  game = move(game, { kind: 'call' })
  assert.ok(game.history.some(event => event.kind === 'refund' && event.amount === 100 && event.seat === 2))
  assert.deepEqual(game.result?.pots.map(pot => pot.amount), [150, 100])
  assertChips(game, 350)
})

test('heads-up dealer posts the small blind and acts first preflop', () => {
  let game = startHand(stacks(100, 100), -1)
  assert.equal(game.dealer, 0)
  assert.equal(game.small, 0)
  assert.equal(game.turn, 0)
  game = move(game, { kind: 'call' })
  game = move(game, { kind: 'check' })
  assert.equal(game.turn, 1)
  game = startHand(stacks(100, 100), game.dealer)
  assert.equal(game.dealer, 1)
  game = move(game, { kind: 'fold' })
  assert.deepEqual(game.result?.hands, [null, null])
  assert.equal(game.result?.reason, 'folds')
  assertChips(game, 200)
})

test('all scripted lessons reach a showdown and preserve their chips', () => {
  for (let lesson = 0; lesson < lessons.length; lesson++) {
    let game = newLesson(lesson)
    while (game.turn !== null) {
      if (game.turn !== 0) game = playLessonBot(game, game.turn, lesson)
      else {
        const legal = legalActions(game, 0)!
        const wager = legal.wager
        game = move(game, lesson === 1 && wager && ['preflop', 'flop'].includes(game.street)
          ? { kind: wager.kind, to: wager.min }
          : { kind: legal.check ? 'check' : 'call' })
      }
      assertChips(game, 4000)
    }
    assert.equal(game.result?.reason, 'showdown')
    if (lesson === 1) assert.ok(game.history.some(event => event.kind === 'bet' && event.seat === 0))
  }
})

test('chips are conserved during varied legal play and over successive deals', () => {
  let seed = 41
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  for (let run = 0; run < 50; run++) {
    let seats = stacks(55, 126, 234, 350)
    let dealer = -1
    for (let round = 0; round < 12 && seats.filter(player => player.stack > 0).length > 1; round++) {
      let game = startHand(seats, dealer, deckShuffled(random))
      dealer = game.dealer
      let turns = 0
      while (game.turn !== null) {
        const legal = legalActions(game, game.turn)!
        const roll = random()
        if (roll < .55 && game.turn > 0) game = playBot(game, game.turn, random)
        else if (roll < .17) game = move(game, { kind: 'fold' })
        else if (roll > .83 && legal.wager) game = move(game, { kind: legal.wager.kind, to: roll > .94 ? legal.wager.max : legal.wager.min })
        else game = move(game, { kind: legal.check ? 'check' : 'call' })
        assertChips(game, 765)
        assert.ok(++turns < 120)
      }
      seats = game.players
    }
  }
})
