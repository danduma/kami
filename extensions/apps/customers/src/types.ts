import type { Amount } from '@kami/apps'
import type { From, Tone } from '@kami/apps/company'

export type Party = { name: string; kind?: string; roles?: string[]; email?: string[]; phone?: string[]; firm?: string; jobTitle?: string; address?: { city?: string }; archived?: boolean; joinedInto?: string; note?: string; from?: From; [key: string]: unknown }
export type Deal = { title: string; party?: string; stage: string; worth?: Amount; nextStep?: string; nextOn?: string; quote?: string; closedOn?: string; lostWhy?: string; lines?: Record<string, unknown>[]; from?: From; [key: string]: unknown }
export type Touch = { kind: string; at: string; party?: string; title?: string; text?: string; direction?: string; deal?: string; by?: string; [key: string]: unknown }
export type Paper = { kind: string; number?: string; state?: string; party?: string; partyName?: string; issued?: string; due?: string; gross?: Amount; open?: Amount; title?: string; [key: string]: unknown }
export type Case = { title: string; state: string; receivedAt?: string; [key: string]: unknown }

export const stages = ['new', 'talking', 'offer'] as const
export const stageName: Record<string, string> = { new: 'New', talking: 'Talking', offer: 'Offer sent', won: 'Won', lost: 'Lost' }
export const stageTone: Record<string, Tone> = { new: 'accent', talking: 'accent', offer: 'warn', won: 'good', lost: 'plain' }
