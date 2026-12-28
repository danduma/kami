import { useEffect, useState } from 'react'
import { App } from '../App'
import { useLocale } from '../locale'
import { Page, separate } from '../layout/Page'
import { configure } from './platform'
import './desktop.css'

const QuickWindow = separate(() => import('../quick/QuickWindow').then(module => module.QuickWindow))
/** The pages that another window of Kami may show here. */
const pages = /^\/(?:(?:chat|apps)\/[\da-f-]{36}|settings\/[a-z-]+|tasks|goals|memory)?$/i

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
      if (command.type === 'navigate' && pages.test(command.path ?? '-')) {
        window.dispatchEvent(new CustomEvent('kami:open-chat', { detail: { path: command.path, account: command.account, text: command.text } }))
      }
    })
  }, [desktop])
  if (desktop.quick && location.pathname === '/quick') return ready ? <Page name="quick"><QuickWindow desktop={desktop} shell={desktop.quick} /></Page> : null
  return <>
    <div className="desktop-strip" />
    {ready ? <App /> : <main className="account-page">{error && <p role="alert">{t(error)}</p>}</main>}
  </>
}
