import { useEffect, useState } from 'react'
import { APIError, request } from '../api/controller'
import { loadEvery, loadPath, loadRows, loadState, loadTitle, loadWork, type ServerLoad as Load } from '../kami/load'
import { Bone } from '../layout/Skeleton'
import { useLocale } from '../locale'

/** How busy the computer is that Kami runs on, read while it can be seen. A server that does not tell has no such part. */
export function ServerLoad({ userId, shown }: { userId: string; shown: boolean }) {
  const { language } = useLocale(), [load, setLoad] = useState<Load | null>()
  useEffect(() => {
    if (!shown) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      if (!document.hidden) {
        try {
          const next = await request<Load>(loadPath, { signal: abort.signal }, userId)
          if (!next?.memory) { setLoad(null); return }
          setLoad(next)
        }
        catch (error) { if (error instanceof APIError && error.status === 404) { setLoad(null); return } }
      }
      if (!abort.signal.aborted) timer = setTimeout(read, loadEvery)
    }
    void read()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [userId, shown])
  if (load === null) return null
  return <section className="server-load"><header><h3>{loadTitle(language)}</h3></header>
    {!load ? <div className="server-meters" aria-hidden="true">{[0, 1, 2].map(row => <div key={row}><Bone w={64} h={9} /><Bone w="100%" h={4} /></div>)}</div> : <>
      <p className={'server-state ' + load.state}><i aria-hidden="true" />{loadState(language, load)}</p>
      <dl className="server-meters">{loadRows(load, language).map(row => <div key={row.key} className={row.tight ? 'tight' : undefined}>
        <dt>{row.label}</dt><dd>{row.text}</dd><span className="server-meter" aria-hidden="true"><i style={{ width: Math.max(2, row.share * 100) + '%' }} /></span></div>)}</dl>
      {load.work.length > 0 && <p className="server-work">{loadWork(load, language).map(row => row.label + ' ' + row.text).join(' · ')}</p>}
    </>}
  </section>
}
