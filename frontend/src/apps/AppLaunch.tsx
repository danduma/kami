import { useEffect, useState } from 'react'
import { useLocale } from '../locale'
import { platform, type AppArrival } from '../platform'
import { shellText } from './shellText'

/** Stands in front of an app's page until it runs. The desktop app knows how much of the app has arrived. */
export function AppLaunch({ id, build, title }: { id: string; build: string; title: string }) {
  const { language } = useLocale(), [arrival, setArrival] = useState<AppArrival>()
  useEffect(() => build ? platform.apps?.follow(id, build, setArrival) : undefined, [id, build])
  const part = arrival?.total ? arrival.loaded / arrival.total : undefined
  return <div className="app-launch" role="status"><strong>{title}</strong>
    <span>{shellText(language, arrival?.waiting ? 'offline' : arrival ? 'arriving' : 'starting')}</span>
    {part !== undefined && <div className="app-launch-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><i style={{ transform: `scaleX(${part})` }} /></div>}
  </div>
}
