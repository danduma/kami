import type { Amount } from '@kami/apps'
import { choiceTitle, day, daysUntil, t, type From, type Tone, useDefinition } from '@kami/apps/company'

export type Campaign = { name: string; state: 'idea' | 'planned' | 'running' | 'done'; channels?: string[]; starts?: string; ends?: string; goal?: string; audience?: string; message?: string; budget?: Amount; spent?: Amount; reached?: number; answers?: number; customers?: number; learned?: string; link?: string; from?: From; [key: string]: unknown }
export const stateNames: Record<string, string> = { idea: 'Idea', planned: 'Planned', running: 'Running', done: 'Done' }

/** Where a campaign stands. One that should have begun or ended says so. */
export function stateOf(value: Campaign): [string, Tone] {
  if (value.state === 'planned' && value.starts && daysUntil(value.starts) <= 0) return [t('Should be running'), 'warn']
  if (value.state === 'running' && value.ends && daysUntil(value.ends) < 0) return [t('Is over'), 'warn']
  return [t(stateNames[value.state] ?? value.state), value.state === 'running' ? 'good' : value.state === 'planned' ? 'accent' : 'plain']
}
export const when = (value: Campaign) => value.starts && value.ends ? `${day(value.starts, 'date')} – ${day(value.ends, 'date')}` : value.starts ? t('from {day}', { day: day(value.starts, 'within') }) : ''
export function useChannels() {
  const field = useDefinition('campaigns')?.fields.find(one => one.name === 'channels')
  return (value: Campaign) => (value.channels ?? []).map(one => choiceTitle(field, one)).join(', ')
}
