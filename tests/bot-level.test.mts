import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { cards } from '../src/cards.ts'
import { startHand } from '../src/engine.ts'
import { playBot } from '../src/training.ts'
test('the harder bot raises a strong hand in a spot where an easy bot calls', () => {
  const game = startHand([{name:'Player',stack:1000},{name:'Bot',stack:1000}],0,cards('2♣ A♠ 7♦ A♥'))
  assert.equal(playBot(game,1,()=>0.23,'careful','easy').history.at(-1)?.kind,'call')
  assert.equal(playBot(game,1,()=>0.23,'careful','hard').history.at(-1)?.kind,'raise')
})
