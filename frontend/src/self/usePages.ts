import { useEffect, useRef, useState } from 'react'
import { drafts } from '../chat/Composer'
import { platform, type Pages } from '../platform'

/** Which pages this window shows once Kami runs another version. A tab of the browser has the old ones until it is
 *  loaded again, which it does by itself unless files would be lost. The desktop app has pages of its own. */
export function usePages(running: string | undefined) {
  const first = useRef<string>(undefined), [old, setOld] = useState(false), [own, setOwn] = useState<Pages>()
  useEffect(() => {
    if (!running) return
    if (platform.pages) { void platform.pages.look().then(setOwn, () => {}); return }
    if (platform.desktop) return
    first.current ??= running
    if (first.current === running) { setOld(false); return }
    if (drafts.hasFiles()) setOld(true)
    else window.location.reload()
  }, [running])
  return { old, off: own === 'off', show: () => { if (platform.pages) void platform.pages.show(true); else window.location.reload() } }
}
