import type { Game } from './engine.ts'

export type FriendRoom = {
  inviteOrigin?: string
  code: string
  seats: { name: string; bot: boolean; connected: boolean }[]
  capacity: number
  host: boolean
  version: number
  game: Game | null
}
