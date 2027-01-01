/** The longer side of a small copy: in the chat, and on the whole screen. */
export type PictureSide = 640 | 1600

/** Asks the Host for a small copy of a picture. Kami's own pictures have a megabyte and more, which takes a minute on a bad line.
 *  What has no smaller copy comes as it is, also from an older Host. */
export const smallPicture = (url: string, side: PictureSide) => url + (url.includes('?') ? '&' : '?') + 'preview=' + side

// A browser has six connections to a server. Pictures on a bad line would hold them all, and the chat itself would wait for them.
const atOnce = 2
let running = 0
const waiting: (() => void)[] = []
/** Loads the pictures of a chat a few at a time. */
export async function inTurn<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (running < atOnce) running++
  else await new Promise<void>(resolve => waiting.push(resolve))
  try { signal?.throwIfAborted(); return await load() }
  finally { const next = waiting.shift(); if (next) next(); else running-- }
}
