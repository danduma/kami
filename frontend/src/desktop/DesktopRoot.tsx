import { useEffect, useRef, useState } from 'react'
import { answerQuestion, sendMessage } from '../api/controller'
import { App } from '../App'
import { useLocale } from '../locale'
import { Page, separate } from '../layout/Page'
import { platform } from '../platform'
import { savedAccounts } from '../savedAccount'
import { answerNotice, type NoticeAnswer } from './notices'
import { configure } from './platform'
import './desktop.css'

const QuickWindow = separate(() => import('../quick/QuickWindow').then(module => module.QuickWindow))
/** The pages that another window of Kami may show here. */
const pages = /^\/(?:(?:chat|apps)\/[\da-f-]{36}|settings\/[a-z-]+|tasks|goals|memory)?$/i

export function DesktopRoot({ desktop }: { desktop: NonNullable<Window['desktop']> }) {
  const { t } = useLocale()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const answer = useRef(async (_answer: NoticeAnswer) => {})
  answer.current = async given => {
    try {
      await answerNotice(given, { send: (user, chat, text, chosen, about) => sendMessage(user, chat, text, [], crypto.randomUUID(), chosen, about), answer: answerQuestion })
    } catch {
      // The words wait in the message box of the chat.
      window.dispatchEvent(new CustomEvent('kami:open-chat', { detail: { path: '/chat/' + given.chat, account: given.account, text: given.text } }))
      platform.onNotice?.({ sessionId: given.chat, text: t('The answer could not be sent. Try again.') }, given.account, savedAccounts().length > 1)
    }
  }
  useEffect(() => {
    document.documentElement.dataset.platform = desktop.platform
    void desktop.configuration().then(value => {
      configure(value)
      setReady(true)
    }, () => setError('Could not load desktop settings.'))
    return desktop.onCommand(command => {
      if (command.type === 'new-chat') window.dispatchEvent(new Event('desktop:new-chat'))
      if (command.type === 'resume') window.dispatchEvent(new Event('desktop:resume'))
      if (command.type === 'answer' && command.answer) void answer.current(command.answer)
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
