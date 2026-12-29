import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, Image, Keyboard, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MessageCircle, Share2, X } from 'lucide-react-native'
import { StatusBar } from 'expo-status-bar'
import { WebView } from 'react-native-webview'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { documentContent, documentMessage, previewOf } from '../../frontend/src/documents/documents'
import { editorPage, type PageMessage, type PageText } from '../../frontend/src/documents/editor/pageMessages'
import { editorWords } from '../../frontend/src/documents/editor/words'
import { openDocument, opensHere, useOpenedDocument, type OpenedDocument } from '../../frontend/src/documents/open'
import { documentTitle, savingLabel, type SavedText } from '../../frontend/src/documents/text'
import { useDocumentText } from '../../frontend/src/documents/useDocumentText'
import type { Controller } from './api'
import { FileIcon } from './FileIcon'
import { shareDownload, type RemoteFile } from './library'
import { useLocale } from './locale'
import { MarkdownText } from './MarkdownText'
import { accentPaint, dark } from './theme'
import { Button, edge, Hint, IconButton, ink, muted, s, useReducedMotion, glass } from './ui'

const awake = () => AppState.currentState === 'active'
// The names of the editor's own style sheet. The theme turns them around where it is dark.
const colors = {
  canvas: '#fff', ink, muted, quiet: '#92929d', line: edge, 'line-strong': '#d8d8e1', 'surface-2': '#f3f3f6', 'surface-hover': '#efeff3',
  accent: accentPaint?.accent ?? '#7863be', 'accent-soft': accentPaint?.soft ?? '#f0ebfc', focus: accentPaint?.accent ?? '#8d75d1', 'button-ink': '#202024', 'button-text': '#fff',
}

/** In a chat: something that Kami made. It opens here, and lies in Documents. */
export function DocumentCard({ document, file, description }: { document: OpenedDocument; file: RemoteFile; description?: string }) {
  const { t } = useLocale(), reduced = useReducedMotion(), here = opensHere(document)
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  async function press() {
    if (here) { openDocument(document); return }
    setBusy(true); setFailed(false)
    try { await shareDownload(file.uri, file.headers, document.name) } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={t('Open') + ' ' + documentTitle(document.name)} disabled={busy} onPress={() => void press()}
    style={({ pressed }) => [styles.card, pressed && { opacity: .94, transform: [{ scale: reduced ? 1 : .985 }] }]}>
    <FileIcon name={document.name} size={34} />
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}><Text numberOfLines={2} style={styles.cardTitle}>{documentTitle(document.name)}</Text>
      <Text numberOfLines={2} style={styles.detail}>{failed ? t('File unavailable.') : description || t('Saved in Documents')}</Text></View>
    <View style={styles.open}>{busy ? <ActivityIndicator size="small" color={muted} /> : <Text style={styles.openText}>{t('Open')}</Text>}</View>
  </Pressable>
}

/** The one place where documents open, over the chat or the list that they were opened from. */
export function DocumentHost({ api, ask }: { api: Controller; ask: (text: string) => void }) {
  const opened = useOpenedDocument()
  useEffect(() => () => openDocument(), [api])
  return opened && <DocumentViewer key={opened.id} api={api} item={opened} ask={ask} />
}

type Leave = { current: () => Promise<boolean> }
function DocumentViewer({ api, item, ask }: { api: Controller; item: OpenedDocument; ask: (text: string) => void }) {
  const { t } = useLocale(), inset = useSafeAreaInsets(), reduced = useReducedMotion()
  const leave = useRef<Leave['current']>(async () => true)
  const [status, setStatus] = useState(''), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false)
  const kind = previewOf(item), [typing, setTyping] = useState(false)
  useEffect(() => { const listeners = [Keyboard.addListener('keyboardDidShow', () => setTyping(true)), Keyboard.addListener('keyboardDidHide', () => setTyping(false))]; return () => listeners.forEach(listener => listener.remove()) }, [])
  const close = async () => { if (await leave.current()) openDocument() }
  const share = async () => {
    setBusy(true); setFailed(false)
    try { await leave.current(); await shareDownload(api.profile.server + documentContent(item.id), api.headers, item.name) } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <Modal visible animationType={reduced ? 'none' : 'slide'} onRequestClose={() => void close()} supportedOrientations={['portrait', 'landscape']}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: '#fff', paddingTop: inset.top }}>
      <View style={styles.head}>
        <IconButton label={t('Close')} onPress={() => void close()}><X size={22} color={ink} /></IconButton>
        <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} accessibilityRole="header" style={styles.title}>{documentTitle(item.name)}</Text>
          {!!(failed || status) && <Text numberOfLines={1} accessibilityLiveRegion="polite" style={styles.status}>{failed ? t('File unavailable.') : status}</Text>}</View>
        <IconButton label={t('Discuss')} onPress={() => void leave.current().then(left => { if (left) { openDocument(); ask(documentMessage({ ...item, updatedAt: 0 })) } })}><MessageCircle size={20} color={ink} /></IconButton>
        <IconButton label={t('Share')} disabled={busy} onPress={() => void share()}><Share2 size={20} color={ink} /></IconButton>
      </View>
      <View style={{ flex: 1, paddingBottom: typing ? 0 : inset.bottom }}>
        {kind === 'markdown' ? <Written api={api} item={item} leave={leave} onStatus={setStatus} /> : <Shown api={api} item={item} image={kind === 'image'} />}
      </View>
    </KeyboardAvoidingView>
  </Modal>
}

/** The text is read and saved here. The page only shows it, and says what was written. */
function Written({ api, item, leave, onStatus }: { api: Controller; item: OpenedDocument; leave: Leave; onStatus: (status: string) => void }) {
  const { t, language } = useLocale(), web = useRef<WebView<{}>>(null)
  const call = useCallback((path: string, body?: { version: string; text: string }) => api.request<SavedText>(path, body && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), [api])
  const { document, state } = useDocumentText(item.id, call, awake)
  const [ready, setReady] = useState(false), [plain, setPlain] = useState(false), [wrote, setWrote] = useState(false), [stuck, setStuck] = useState(false)
  const words = useMemo(() => Object.fromEntries(editorWords.map(word => [word, t(word)])), [t])
  const flushed = useRef<() => void>(undefined)
  const run = (script: string) => web.current?.injectJavaScript(script + ';true;')
  // Only a text from the Host goes to the page, which has what was written in it.
  useEffect(() => {
    if (!ready || state.phase !== 'open') return
    const page: PageText = { text: document.get().text, load: state.load, words, colors, dark, language }
    run('kamiEditor.show(' + JSON.stringify(page).replace(/[\u2028\u2029]/g, end => end === '\u2028' ? '\\u2028' : '\\u2029') + ')')
  }, [ready, state.phase, state.load, words, language, document])
  leave.current = async () => {
    if (ready) await new Promise<void>(resolve => { const timer = setTimeout(resolve, 600); flushed.current = () => { clearTimeout(timer); resolve() }; run('kamiEditor.flush()') })
    const saved = await document.save()
    setStuck(!saved)
    return saved
  }
  useEffect(() => { if (state.saving === 'saved') setStuck(false); else setWrote(true) }, [state.saving])
  useEffect(() => onStatus(wrote ? t(savingLabel[state.saving]) : ''), [onStatus, t, wrote, state.saving])
  // Android can end an app that is out of sight.
  useEffect(() => { const listener = AppState.addEventListener('change', next => { if (next !== 'active') void leave.current() }); return () => listener.remove() }, [leave])
  function hear(data: string) {
    const message = JSON.parse(data) as PageMessage
    if (message.type === 'ready') setReady(true)
    else if (message.type === 'flushed') flushed.current?.()
    else if (message.type === 'text') document.write(message.text)
    else if (/^(https?:|mailto:)/i.test(message.href)) void Linking.openURL(message.href).catch(() => {})
  }
  if (state.phase === 'missing') return <View style={styles.note}><Hint error>{t('File unavailable.')}</Hint><Button label={t('Retry')} onPress={() => void document.retry()} /></View>
  const waiting = state.phase === 'loading' || !ready
  return <View style={{ flex: 1 }}>
    {state.saving === 'changed' ? <Choice text={t('This document was changed while you were writing in it.')}><Button soft label={t('Use the other version')} onPress={() => document.keep('theirs')} /><Button soft label={t('Keep mine')} onPress={() => document.keep('mine')} /></Choice>
      : stuck && <Choice text={t('Your last changes are not saved.')}><Button soft label={t('Close anyway')} onPress={() => openDocument()} /><Button soft label={t('Retry')} onPress={() => void leave.current()} /></Choice>}
    {plain ? state.phase === 'open' && <ScrollView contentContainerStyle={{ padding: 20 }}><MarkdownText text={state.text} /></ScrollView>
      : <WebView<{}> ref={web} source={{ uri: api.profile.server + editorPage }} originWhitelist={[api.profile.server]} onMessage={event => hear(event.nativeEvent.data)}
        // It shows this one page. Whatever else would open in it opens in the browser, by the message above.
        onShouldStartLoadWithRequest={request => request.url === api.profile.server + editorPage}
        // A Kami from before the editor, or no connection: it can still be read.
        onError={() => setPlain(true)} onHttpError={() => setPlain(true)} onContentProcessDidTerminate={() => { setReady(false); web.current?.reload() }} onRenderProcessGone={() => setPlain(true)}
        style={{ flex: 1, backgroundColor: '#fff', opacity: waiting ? 0 : 1 }} keyboardDisplayRequiresUserAction={false} hideKeyboardAccessoryView setSupportMultipleWindows={false} webviewDebuggingEnabled={__DEV__} />}
    {waiting && !plain && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center' }]}><ActivityIndicator color={muted} /></View>}
  </View>
}
function Choice({ text, children }: { text: string; children: ReactNode }) {
  return <View accessibilityRole="alert" style={styles.choice}><Text style={{ color: ink, fontSize: 15, lineHeight: 21 }}>{text}</Text><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View></View>
}

/** A picture, or a text that is only read. */
function Shown({ api, item, image }: { api: Controller; item: OpenedDocument; image: boolean }) {
  const { t } = useLocale(), uri = api.profile.server + documentContent(item.id)
  const [text, setText] = useState<string>(), [failed, setFailed] = useState(false)
  useEffect(() => {
    if (image) return
    const call = new AbortController()
    void fetch(uri, { headers: api.headers, signal: call.signal }).then(async answer => { if (!answer.ok) throw Error(); setText(await answer.text()) }).catch(() => { if (!call.signal.aborted) setFailed(true) })
    return () => call.abort()
  }, [api, uri, image])
  if (failed) return <View style={styles.note}><Hint error>{t('File unavailable.')}</Hint></View>
  if (image) return <ScrollView maximumZoomScale={4} contentContainerStyle={{ flexGrow: 1 }}><Image accessibilityLabel={item.name} source={{ uri, headers: api.headers }} onError={() => setFailed(true)} resizeMode="contain" style={{ flex: 1, minHeight: 320 }} /></ScrollView>
  return text === undefined ? <ActivityIndicator style={{ marginTop: 40 }} color={muted} /> : <ScrollView contentContainerStyle={{ padding: 20 }}><Text selectable style={{ color: ink, fontSize: 14, lineHeight: 21, fontFamily: 'monospace' }}>{text}</Text></ScrollView>
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, width: '100%', maxWidth: 420, minHeight: 68, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: edge, backgroundColor: glass },
  cardTitle: { color: ink, fontSize: 16, lineHeight: 21, fontWeight: '600' }, detail: { color: muted, fontSize: 14, lineHeight: 19 },
  open: { minWidth: 62, height: 38, paddingHorizontal: 15, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f1f4' }, openText: { color: ink, fontSize: 15, fontWeight: '600' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 56, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: edge },
  title: { color: ink, fontSize: 17, lineHeight: 22, fontWeight: '600' }, status: { ...s.meta },
  choice: { gap: 10, paddingHorizontal: 18, paddingVertical: 12, backgroundColor: '#f0ebfc' }, note: { padding: 24, gap: 14, alignItems: 'flex-start' },
})
