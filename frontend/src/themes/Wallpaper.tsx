import { useEffect, useState, type CSSProperties } from 'react'
import { fetchThemePicture } from '../api/controller'
import type { Drawn } from './useChatThemes'

// Kept while the page is open. Another version of a picture has another address.
const pictures = new Map<string, Promise<string>>(), ready = new Map<string, string>()
function load(userId: string, path: string) {
  const key = userId + path, known = pictures.get(key)
  if (known) return known
  const loading = fetchThemePicture(userId, path).then(blob => { const url = URL.createObjectURL(blob); ready.set(key, url); return url })
  pictures.set(key, loading)
  loading.catch(() => pictures.delete(key))
  return loading
}
function usePicture(userId: string, path?: string) {
  const [loaded, setLoaded] = useState<{ path: string; url: string }>()
  useEffect(() => {
    if (!path || ready.has(userId + path)) return
    let stale = false
    load(userId, path).then(url => { if (!stale) setLoaded({ path, url }) }).catch(() => { /* The colour alone is a look too. */ })
    return () => { stale = true }
  }, [userId, path])
  return path ? ready.get(userId + path) ?? (loaded?.path === path ? loaded.url : undefined) : undefined
}

/** What lies behind a chat, or in the small picture of a theme. It fills the element around it. */
export function Wallpaper({ look, userId, dark }: { look: Drawn; userId: string; dark: boolean }) {
  const { theme, paint } = look, night = dark ? theme?.darkPicture : undefined
  const url = usePicture(userId, night ?? theme?.picture)
  return <div className="chat-wallpaper" aria-hidden="true" style={{ background: `linear-gradient(160deg,${paint.ground[0]},${paint.ground[1]})` }}>
    {theme && url && <i key={url} className={theme.fit + (dark && !night && theme.fit === 'cover' ? ' dimmed' : '')} style={theme.fit === 'tile'
      ? { '--picture': `url("${url}")`, background: paint.ink, '--shown': paint.inkOpacity } as CSSProperties : { backgroundImage: `url("${url}")` }} />}
  </div>
}

/** The colours that a themed chat uses in place of those of the app. */
export const lookStyle = ({ paint }: Drawn) => ({ '--bubble': paint.bubble, '--bubble-ink': paint.words, '--accent': paint.accent, '--focus': paint.accent, '--accent-soft': paint.soft, '--kami-bubble': paint.kami, '--canvas': paint.kami }) as CSSProperties
