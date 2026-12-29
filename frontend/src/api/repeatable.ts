import { isRead, pagePatience } from '../chat/whenBack.ts'

/** `again` is for a change that does the same when it is asked twice. It is repeated when its answer was lost. */
export type Repeatable = RequestInit & { again?: boolean }

// The owner waits before an open dialog, so this gives up sooner than a page does.
const savePatience = { patience: 20_000, tries: 3 }

/** How long to go on asking, or undefined for what may only be asked once. */
export const patienceFor = (options?: Repeatable) => isRead(options) ? pagePatience : options?.again ? savePatience : undefined
