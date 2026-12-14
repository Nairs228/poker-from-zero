export const suits = ['♠', '♥', '♦', '♣'] as const
export type Suit = typeof suits[number]
export type Card = { rank: number; suit: Suit }

export const handNames = [
  'Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит', 'Флеш',
  'Фулл-хаус', 'Каре', 'Стрит-флеш',
]

export const rankText = (rank: number) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[rank] ?? String(rank))
export const cardKey = (card: Card) => rankText(card.rank) + card.suit

export function cards(value: string): Card[] {
  return value.trim().split(/\s+/).map(token => ({
    rank: ({ J: 11, Q: 12, K: 13, A: 14 } as Record<string, number>)[token.slice(0, -1)] ?? Number(token.slice(0, -1)),
    suit: token.slice(-1) as Suit,
  }))
}

export function deckShuffled(random = Math.random): Card[] {
  const deck = suits.flatMap(suit => Array.from({ length: 13 }, (_, index) => ({ rank: index + 2, suit })))
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

export type Hand = { category: number; ranks: number[]; cards: Card[] }

export function compareHands(a: Hand, b: Hand): number {
  if (a.category !== b.category) return a.category - b.category
  for (let i = 0; i < a.ranks.length; i++) {
    if (a.ranks[i] !== b.ranks[i]) return a.ranks[i] - b.ranks[i]
  }
  return 0
}

function fiveCardHand(cards: Card[]): Hand {
  const sorted = [...cards].sort((a, b) => b.rank - a.rank)
  const counts = new Map<number, Card[]>()
  for (const card of sorted) {
    const group = counts.get(card.rank)
    if (group) group.push(card)
    else counts.set(card.rank, [card])
  }
  const groups = [...counts.values()].sort((a, b) => b.length - a.length || b[0].rank - a[0].rank)
  const ranks = groups.map(group => group[0].rank)
  const flush = sorted.every(card => card.suit === sorted[0].suit)
  const wheel = ranks.join(',') === '14,5,4,3,2'
  const straight = ranks.length === 5 && (wheel || ranks[0] - ranks[4] === 4)
  if (straight) {
    return { category: flush ? 8 : 4, ranks: [wheel ? 5 : ranks[0]], cards: wheel ? [...sorted.slice(1), sorted[0]] : sorted }
  }
  const [first, second] = groups
  const category = first.length === 4 ? 7
    : first.length === 3 && second.length === 2 ? 6
    : flush ? 5
    : first.length === 3 ? 3
    : first.length === 2 && second.length === 2 ? 2
    : first.length === 2 ? 1 : 0
  return { category, ranks, cards: groups.flat() }
}

export function bestHand(cards: Card[]): Hand | null {
  if (cards.length < 5) return null
  let best: Hand | null = null
  function choose(start: number, picked: Card[]) {
    if (picked.length === 5) {
      const hand = fiveCardHand(picked)
      if (!best || compareHands(hand, best) > 0) best = hand
      return
    }
    for (let i = start; i <= cards.length - (5 - picked.length); i++) {
      choose(i + 1, [...picked, cards[i]])
    }
  }
  choose(0, [])
  return best
}

export function handName(hand: Hand): string {
  return hand.category === 8 && hand.ranks[0] === 14 ? 'Роял-флеш' : handNames[hand.category]
}
