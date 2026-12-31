import { useEffect, useState, type CSSProperties } from 'react'
import { useLocale } from '../locale'
import './skeleton.css'

/** A grey bar where something will stand. `w` is any CSS width. */
export function Bone({ w, h = 11, r = 6 }: { w: string | number; h?: number; r?: number | string }) {
  return <span className="bone" style={{ width: w, height: h, borderRadius: r } as CSSProperties} />
}

const times = new Map<string, { begun: number; shown: number; left: number }>()
/** One that takes the place of another of its kind goes on where that one was, and does not come in anew. */
function useSkeleton(kind: string) {
  const [begun] = useState(() => { const now = performance.now(), last = times.get(kind); return last && (last.shown || now - last.left < 300) ? last.begun : now })
  const [delay] = useState(() => 120 - (performance.now() - begun))
  useEffect(() => {
    const time = times.get(kind) ?? { begun, shown: 0, left: 0 }
    times.set(kind, time); time.begun = begun; time.shown++
    return () => { time.shown--; time.left = performance.now() }
  }, [kind, begun])
  return { className: 'skeleton skeleton-' + kind, style: { animationDelay: Math.round(delay) + 'ms' }, role: 'status' }
}

const names = [[58, 71, 44, 63], [52, 76, 61, 48, 69, 40]]
/** The list of chats: the main chat, the topics and the side chats, before they are known. `main`: the main chat stands there already. */
export function ChatListSkeleton({ main }: { main?: boolean }) {
  const { t } = useLocale(), look = useSkeleton('list')
  return <div {...look}><span className="sr-only">{t('Loading…')}</span><div aria-hidden="true">
    {!main && <p className="skeleton-row"><Bone w={20} h={20} r="50%" /><Bone w="38%" /></p>}
    {names.map((widths, part) => <div key={part}><p className="skeleton-heading"><Bone w={part ? 62 : 44} h={9} /></p>
      {widths.map((width, row) => <p key={row} className="skeleton-row"><Bone w={16} h={16} r={5} /><Bone w={width + '%'} /></p>)}</div>)}
  </div></div>
}

/** A chat before its messages are known. It ends at the message box, like a chat does. */
export function ChatSkeleton() {
  const { t } = useLocale(), look = useSkeleton('chat')
  return <div {...look}><span className="sr-only">{t('Loading chat…')}</span><div aria-hidden="true">
    <p className="skeleton-mine"><Bone w="46%" h={42} r="11px 11px 3px 11px" /></p>
    <p className="skeleton-text"><Bone w="92%" /><Bone w="97%" /><Bone w="88%" /><Bone w="54%" /></p>
    <p className="skeleton-mine"><Bone w="31%" h={42} r="11px 11px 3px 11px" /></p>
    <p className="skeleton-text"><Bone w="90%" /><Bone w="95%" /><Bone w="63%" /></p>
  </div></div>
}

/** Rows of a list or a page before they are known. */
export function RowsSkeleton({ rows = 5, label = 'Loading…' }: { rows?: number; label?: string }) {
  const { t } = useLocale(), look = useSkeleton('rows')
  return <div {...look}><span className="sr-only">{t(label)}</span><div aria-hidden="true">
    {Array.from({ length: rows }, (_, row) => <p key={row}><Bone w={30} h={30} r={8} /><span><Bone w={[46, 58, 38, 52, 43][row % 5] + '%'} /><Bone w={[72, 61, 80, 55, 68][row % 5] + '%'} h={9} /></span></p>)}
  </div></div>
}
