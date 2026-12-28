import { useMemo } from 'react'
import { ArrowLeft, Maximize2, MessageCircle } from 'lucide-react'
import { AppFrame } from '../apps/Apps'
import type { AppRequest } from '../apps/bridge'
import { useApps, useAppCache, useCachedApp } from '../apps/cacheContext'
import { changeText } from '../apps/changeText'
import { ShellButtons, useShell } from '../apps/ShellView'
import { AppShell } from '../apps/shell'
import { undoChange } from '../apps/useChange'
import { appChat, type AppFrom, type WidgetHost } from '../apps/widgetHost'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'

type Props = {
  id: string; from?: AppFrom; request: AppRequest; /** The chat that it was opened from. */ host?: Pick<WidgetHost, 'chat' | 'send' | 'fill'>
  onPage: () => void; /** Goes to the app's own chat, and may say something there. */ onTalk: (chat: string, text?: string) => void
}
/** An app that runs beside the chat. Everything about it is on its page. */
export default function AppPane({ id, from, request, host, onPage, onTalk }: Props) {
  const { t, language } = useLocale(), cache = useAppCache(), rows = useApps().rows, row = rows?.find(row => row.id === id), app = useCachedApp(id).view?.app ?? row
  const shell = useMemo(() => new AppShell(), []), page = useShell(shell), chat = row?.chat ?? app?.chat
  shell.chat = host && appChat(host, Boolean(app?.market))
  shell.fix = chat ? () => { onTalk(chat, changeText(language, 'fixRequest')); shell.clear('problem') } : undefined
  shell.undo = row?.undo ? () => { void undoChange(cache, row).then(note => shell.handle('ui.message', { text: changeText(language, note) })) } : undefined
  return <div className="app-pane">
    <header>{page.back && <button type="button" className="icon-button" aria-label={t('Back')} title={t('Back')} onClick={() => void shell.back()}><ArrowLeft size={17} /></button>}
      <strong>{page.title}</strong><ShellButtons shell={shell} />
      {chat && host?.chat !== chat && <button type="button" className="icon-button" aria-label={changeText(language, 'change')} title={changeText(language, 'change')} onClick={() => onTalk(chat)}><MessageCircle size={17} /></button>}
      <button type="button" className="icon-button" aria-label={deskText(language, 'fullPage')} title={deskText(language, 'fullPage')} onClick={onPage}><Maximize2 size={16} /></button></header>
    <div className="app-view"><AppFrame id={id} title={app?.title ?? ''} request={request} t={t} shell={shell} input={from?.input} /></div>
  </div>
}
