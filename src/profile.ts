import type { Avatar, Preferences } from './preferences.ts'

export const styles = {
  careful: { name: 'Осторожный', detail: 'Чаще сдаётся при большой ставке и редко повышает.' },
  caller: { name: 'Часто уравнивает', detail: 'Охотно платит, чтобы увидеть следующую карту.' },
  raiser: { name: 'Часто повышает', detail: 'Чаще ставит первым и повышает ставки соперников.' },
}
export type BotStyle = keyof typeof styles
export type Pace = 'slow' | 'normal' | 'fast'
export type BotSettings = { styles: BotStyle[]; pace: Pace }
export const defaultBots: BotSettings = { styles: ['careful', 'raiser', 'caller'], pace: 'normal' }
export const teachingBots: BotSettings = { styles: ['careful', 'caller'], pace: 'slow' }
export const botDelay: Record<Pace, number> = { slow: 1900, normal: 1150, fast: 520 }
export type Profile = {
  avatar?: Avatar
  preferences?: Preferences
  lessons: number[]
  basicsDone: boolean
  basicsStep: number
  combinationDone: boolean
  combinationProgress: { step: number; furthest: number }
  hints: boolean
  bots: BotSettings
}
export const defaultProfile: Profile = {
  lessons: [], basicsDone: false, basicsStep: 0, combinationDone: false,
  combinationProgress: { step: 0, furthest: 0 }, hints: true, bots: defaultBots,
}
export type Account = { name: string; role: 'player' | 'admin'; profile: Profile }
export type ProfilePatch = Partial<Profile>

export function mergeProfile(saved: Profile, patch: ProfilePatch): Profile {
  const previous = saved.combinationProgress
  const proposed = patch.combinationProgress
  const combinationProgress = proposed && proposed.furthest >= previous.furthest ? proposed : previous
  return {
    ...saved, ...patch,
    lessons: [...new Set([...saved.lessons, ...(patch.lessons ?? [])])].sort(),
    basicsDone: saved.basicsDone || !!patch.basicsDone,
    basicsStep: Math.max(saved.basicsStep, patch.basicsStep ?? 0),
    combinationDone: saved.combinationDone || !!patch.combinationDone,
    combinationProgress,
  }
}
