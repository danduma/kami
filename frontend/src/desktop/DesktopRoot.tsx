import { useEffect, useState } from 'react'
import { App } from '../App'
import { useLocale } from '../locale'
import { configure } from './platform'
import './desktop.css'

export function DesktopRoot({ desktop }: { desktop: NonNullable<Window['desktop']> }) {
  const { t } = useLocale()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    document.documentElement.dataset.platform = desktop.platform
    void desktop.configuration().then(value => {
      configure(value)
      setReady(true)
    }, () => setError('Could not load desktop settings.'))
    return desktop.onCommand(command => {
      if (command.type === 'new-chat') window.dispatchEvent(new Event('desktop:new-chat'))
      if (command.type === 'resume') window.dispatchEvent(new Event('desktop:resume'))
      if (command.type === 'navigate' && /^\/chat\/[\da-f-]{36}$/i.test(command.path || '')) {
        window.dispatchEvent(new CustomEvent('kami:open-chat', { detail: { path: command.path, account: command.account } }))
      }
    })
  }, [desktop])
  return <>
    <div className="desktop-titlebar"><span className="desktop-app-name">Kami</span></div>
    <div className="desktop-content">{ready ? <App /> : <main className="account-page">{error && <p role="alert">{t(error)}</p>}</main>}</div>
  </>
}
