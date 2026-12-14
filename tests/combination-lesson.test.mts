import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bestHand, compareHands, handName } from '../src/cards.ts'
import { examples, matchups, opening } from '../src/combination-examples.ts'

test('the card lesson introduces valid pairs, a straight and a flush, with two, one and zero private cards', () => {
  assert.equal(bestHand(opening.privateCards), null)
  const expected = [['Пара', 2], ['Две пары', 2], ['Две пары', 2], ['Стрит', 1], ['Флеш', 0]]
  assert.deepEqual(examples.map(example => {
    const hand = bestHand([...example.privateCards, ...example.board])!
    return [handName(hand), hand.cards.filter(card => example.privateCards.includes(card)).length]
  }), expected)
  assert.deepEqual(examples.slice(0, 3).map(example => example.board.length), [3, 4, 5])
  const turn = examples[1]
  assert.ok(compareHands(bestHand([...turn.privateCards, ...turn.board.slice(0, 3)])!, bestHand([...turn.privateCards, ...turn.board])!) < 0)
})

test('the three comparison puzzles agree with the poker evaluator', () => {
  assert.deepEqual(matchups.map(({ board, first, second }) => {
    const mine = bestHand([...board, ...first])!
    const theirs = bestHand([...board, ...second])!
    return [mine.category, theirs.category, Math.sign(compareHands(mine, theirs))]
  }), [[2, 5, -1], [1, 1, 1], [5, 5, 0]])
  assert.deepEqual(matchups.map(matchup => matchup.answer), [1, 0, 2])
})
