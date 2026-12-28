export type Seen = { /** Something was said there. */ talked: boolean; /** When the window last went. */ hidden?: number }

/** For this long one can look something up elsewhere and come back to the same answer. */
const stays = 10 * 60_000
/** Whether the window begins anew when it is called, or goes on with what was said there. */
export const startsAnew = ({ talked, hidden }: Seen, now: number) => !talked || hidden === undefined || now - hidden > stays
