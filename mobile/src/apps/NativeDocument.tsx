import { useEffect, useMemo, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { AppView, type AppViewHandle, type AppStart } from '../../modules/app-view'
import { appPath, handleAppMessage, isRecordMethod, type AppRequest } from '../../../frontend/src/apps/bridge'
import { bareCanvas, type AppLook } from '../../../frontend/src/apps/environment'
import type { AppStart as PageStart } from '../../../build/apps/sdk/shell'
import type { AppShell } from '../../../frontend/src/apps/shell'
import { useAppCache } from '../../../frontend/src/apps/cacheContext'
import { shellText } from '../../../frontend/src/apps/shellText'
import { Button, Hint } from '../ui'
import { useLocale } from '../locale'
import { usePhoneEnvironment } from './environment'
import { ShellView, useShell } from './ShellView'
import { nativeStartScript } from './nativeBridge'
import { useAppRecords } from './useAppRecords'

export function NativeDocument({ id, title, build, folder, html, request, paused, look, shell, place = 'page', height, input, fresh, onStopped }: { /** Its widget is new in the chat. */ fresh?: boolean; place?: PageStart['place']; /** In a chat the page has no height of its own. */ height?: number; /** What the app was opened with. A new value reaches the page as it runs. */ input?: unknown; /** Why the page does not run, or nothing when it does again. */ onStopped?: (reason?: string) => void; id: string; title: string; build: string; folder: string; html: string; request: AppRequest; paused: boolean; look?: AppLook; shell: AppShell }) {
  const view = useRef<AppViewHandle>(null), current = useRef<AppStart>({ appId: id, start: 0 })
  const replies = useRef<{ page: AppStart; text: string }[]>([])
  const [background, setBackground] = useState(AppState.currentState !== 'active')
  const lost = useRef(false)
  const [stopped, setStopped] = useState('')
  const { t, language } = useLocale(), cache = useAppCache()
  const environment = usePhoneEnvironment(look)
  const given = JSON.stringify(input ?? null), inChat = place === 'chat'
  const [first] = useState(fresh)
  const startScript = useMemo(() => nativeStartScript(html, environment, { place, fresh: first, input: JSON.parse(given) }), [html, environment, place, given])
  const asleep = paused || background
  const matches = (page: AppStart) => page.appId === id && current.current.appId === page.appId && current.current.start === page.start
  const tell = async (page: AppStart, text: string) => {
    if (!matches(page)) return
    const sent = await view.current?.postMessage(page.appId, page.start, text)
    if (!sent && matches(page)) replies.current.push({ page, text })
  }
  const recordStatus = useAppRecords(id, message => {
    void tell({ ...current.current }, JSON.stringify(message))
  })
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setBackground(state !== 'active'))
    return () => listener.remove()
  }, [])
  useEffect(() => {
    if (asleep) return
    const waiting = replies.current.splice(0)
    waiting.forEach(reply => { void tell(reply.page, reply.text) })
  }, [asleep])
  useEffect(() => cache.watchState(id, value => {
    void tell({ ...current.current }, JSON.stringify({ channel: 'kami-app-changed', value }))
  }), [cache, id])
  useEffect(() => { void tell({ ...current.current }, JSON.stringify({ channel: 'kami-app-environment', value: environment })) }, [environment])
  const { ready } = useShell(shell)
  useEffect(() => { if (ready) shell.input(JSON.parse(given)) }, [shell, ready, given])
  useEffect(() => { onStopped?.(stopped || undefined) }, [stopped])
  useEffect(() => {
    shell.send = message => { void tell({ ...current.current }, JSON.stringify(message)) }
    shell.goBack = async () => await view.current?.goBack() ?? false
    shell.report = problem => { void cache.request(appPath(id) + '/errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ build, ...problem }) }).catch(() => {}) }
    return () => { shell.send = shell.goBack = shell.report = undefined; shell.reset() }
  }, [shell, cache, id, build])
  // iOS may end the page of an app that is out of sight. It starts again when it is needed.
  useEffect(() => { if (!asleep && stopped === 'crashed' && lost.current) restart() }, [asleep, stopped])
  function restart() { lost.current = false; setStopped(''); shell.reset(); void view.current?.reload() }
  useEffect(() => () => { current.current = { appId: '', start: 0 }; replies.current = [] }, [])
  return <View style={inChat ? undefined : { flex: 1, backgroundColor: stopped ? undefined : bareCanvas }}>
    {/* The view stays while it is stopped, because only it can start again. */}
    <AppView ref={view} appId={id} folder={folder} allowed={[]} lockdown={false} paused={asleep} embedded={inChat} startScript={startScript}
      onStartShouldSetResponder={() => inChat}
      style={inChat ? { height: stopped ? 0 : height, backgroundColor: bareCanvas } : { flex: stopped ? 0 : 1 }}
      onReady={({ nativeEvent }) => {
        if (nativeEvent.appId !== id) return
        current.current = nativeEvent; replies.current = []; setStopped(''); shell.reset()
      }}
      onMessage={({ nativeEvent }) => {
        if (!matches(nativeEvent)) return
        let message: unknown
        try { message = JSON.parse(nativeEvent.data) } catch { return }
        const page = { appId: nativeEvent.appId, start: nativeEvent.start }
        const records = isRecordMethod(message)
        void handleAppMessage(message, id, records ? cache.pageRequest(id) : request, false, undefined, shell).then(reply => {
          if (reply) void tell(page, JSON.stringify(reply))
        })
      }}
      onStopped={({ nativeEvent }) => {
        if (nativeEvent.appId !== id) return
        // Kami ended with this app in front. In a chat it waits for a tap. On the full screen the owner has just opened it.
        if (nativeEvent.reason === 'closedKami' && !inChat) { restart(); return }
        lost.current = asleep; setStopped(nativeEvent.reason)
      }}
      onRefused={({ nativeEvent }) => {
        // Only an https address is offered to the owner. Other refusals need no answer.
        if (nativeEvent.what === 'navigation' && matches(nativeEvent)) try { void Promise.resolve(shell.open(nativeEvent.url)) } catch { /* Not a page Kami opens. */ }
      }} />
    {!stopped && <ShellView shell={shell} title={title} restart={restart} place={place} />}
    {recordStatus}
    {stopped === 'closedKami' && inChat ? <View style={{ alignItems: 'flex-start', padding: 12 }}>
      <Button label={shellText(language, 'open')} onPress={restart} />
    </View> : !!stopped && <View style={{ padding: 16 }}>
      <Hint error>{t('Could not open app.')}</Hint>
      <Button label={t('Retry')} onPress={restart} />
    </View>}
  </View>
}
