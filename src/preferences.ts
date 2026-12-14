import type { Pace } from './profile.ts'
export const avatars = ['♠','♦','♣','♥','✧','◈'] as const
export type Avatar = typeof avatars[number]
export type Preferences = { botPace: Pace|null; hints: boolean|null; cards: 'normal'|'large'; motion: Pace|'minimum' }
export const defaultPreferences: Preferences = { botPace:null,hints:null,cards:'normal',motion:'normal' }
export function parsePreferences(value: unknown): Preferences | undefined {
  if(!value||typeof value!=='object')return undefined
  const p=value as Record<string,unknown>
  const pace=(v:unknown): v is Pace => v==='slow'||v==='normal'||v==='fast'
  if(!(p.botPace===null||pace(p.botPace))||!(p.hints===null||typeof p.hints==='boolean')
    ||(p.cards!=='normal'&&p.cards!=='large')||!(p.motion==='minimum'||pace(p.motion))) return undefined
  return {botPace:p.botPace,hints:p.hints,cards:p.cards,motion:p.motion}
}
