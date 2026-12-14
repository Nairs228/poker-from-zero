import type { Game } from './engine.ts'
import type { Pace } from './profile.ts'
export const difficulties = { easy: 'Лёгкий', medium: 'Средний', hard: 'Сложный' }
export type Difficulty = keyof typeof difficulties
export type TableSettings = { count: number; difficulty: Difficulty; pace: Pace; stack: number; small: number; big: number; hints: boolean }
export type Defaults = { balance: number; table: TableSettings }
export const defaults: Defaults = { balance: 10000, table: { count: 3, difficulty: 'medium', pace: 'normal', stack: 1000, small: 10, big: 20, hints: true } }
export const teachingTable: TableSettings = { ...defaults.table, count: 2, difficulty: 'easy', pace: 'slow' }
export type SavedTable = { id: string; name?: string; closed?: boolean; closeAfterHand?: { actor: string; reason: string }; settings: TableSettings; game: Game; hand: number; version: number; initial: number }
export type Outcome = 'win' | 'loss' | 'split'
export type HandRecord = { id: string; replay?:boolean|number; date: number; kind: 'practice' | 'lesson' | 'friends'; opponents: string[]; outcome: Outcome; net: number; difficulty: Difficulty | null }
export type Stats = { played: number; won: number; net: number }
export type LedgerItem = { id: string; date: number; delta: number; balance: number; reason: string; actor: string }
export type Summary = { balance: number; stats: Stats; lessons: Stats; history: HandRecord[]; historyCount?: number }
export type AdminProfile = { avatar?: string|null; name: string; role: 'player' | 'admin'; disabled: boolean; balance: number }
export type AuditItem = { date: number; actor: string; target: string; kind: string; reason: string }
export const ordinaryStats = (rows: HandRecord[]): Stats => ({
  played: rows.length, won: rows.filter(row => row.outcome === 'win').length, net: rows.reduce((sum, row) => sum + row.net, 0),
})
export function resultRecord(game: Game, id: string, initial: number, kind: HandRecord['kind'], difficulty: Difficulty | null): HandRecord {
  const wins = game.result!.pots.filter(pot => pot.winners.includes(0))
  const outcome = wins.some(pot => pot.winners.length === 1) ? 'win' : wins.length ? 'split' : 'loss'
  return { id, date: Date.now(), kind, difficulty, opponents: game.players.slice(1).map(player => player.name),
    outcome, net: game.players[0].stack - initial }
}
