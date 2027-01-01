import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Maximize2 } from 'lucide-react-native'
import { useAppCache, useCachedApp } from '../../../frontend/src/apps/cacheContext'
import { useLiveWidget } from '../../../frontend/src/apps/liveWidgets'
import { AppShell } from '../../../frontend/src/apps/shell'
import { shellText } from '../../../frontend/src/apps/shellText'
import { appChat, useWidgetProblem, WidgetContext, WidgetHeights, widgetSize, type WidgetEvents, type WidgetProblem } from '../../../frontend/src/apps/widgetHost'
import { appIcon } from '../appIcons'
import { widgetHeightStore } from '../appStorage'
import { useLocale } from '../locale'
import { LiveContext } from '../motion'
import { Hint, IconButton, ink, line, muted, s } from '../ui'
import { useVideoVisibility } from '../VideoViewport'
import { KeepSwipeContext } from '../WorkspaceGestures'
import { CachedDocument, useLocalBuild } from './CachedDocument'
import { useShell } from './ShellView'
import { holdLastView } from '../../modules/last-view'

export const widgetHeights = new WidgetHeights(widgetHeightStore.read(), widgetHeightStore.write)

/** The field in a widget that the owner writes in, from the top of the page, or nothing when they left it. */
export type WidgetField = { page: ComponentRef<typeof View>; top: number; bottom: number }
/** Tells the chat, which keeps the field above the keyboard. `widget` is the page's shell, the same each time. */
export const WidgetFieldContext = createContext<(widget: AppShell, field?: WidgetField) => void>(() => {})

/** An app that runs inside a chat. Its card may be Kami's own, which then draws the frame around it: `flush`. */
export function AppWidget({ app: id, input, chat, place, flush = false, onSaving, onProblem }: WidgetEvents & {
  app: string
  input?: unknown
  /** The chat of its tools and approvals. Left out, it is the chat around it. */
  chat?: string
  /** Names this widget among all, to keep its height. */
  place: string
  flush?: boolean
}) {
  const host = useContext(WidgetContext)
  if (!host) throw Error('Widget provider is required')
  const { t, language } = useLocale(), cache = useAppCache(), { view, error } = useCachedApp(id), local = useLocalBuild(id)
  const deleted = cache.isDeleted(id), named = useRef('')
  if (view) named.current = view.app.title // A deleted app keeps its name here.
  const title = named.current || t('App'), Icon = appIcon(view?.app.type, view?.presentation?.icon)
  const shell = useMemo(() => new AppShell(), []), state = useShell(shell)
  const root = useRef<ComponentRef<typeof View>>(null), page = useRef<ComponentRef<typeof View>>(null)
  const { near } = useVideoVisibility(root)
  // What the owner writes stays: a new build waits until the field is left and all is saved.
  const busy = Boolean(state.focus || state.saving)
  // Its page comes in with a little motion while the widget is new in the chat, and is simply there when it starts again.
  const [arrived] = useState(useContext(LiveContext)), opened = useRef(false)
  useEffect(() => { if (state.ready) opened.current = true }, [state.ready])
  const live = useLiveWidget(shell, near || busy) && !deleted
  // A widget in sight belongs to what the app opens with.
  const drawn = state.ready || deleted || !near
  useEffect(() => drawn ? undefined : holdLastView(), [drawn])

  const from = { chat: chat ?? host.chat, input }
  shell.chat = appChat({ ...host, chat: from.chat }, Boolean(view?.app.market))
  shell.expand = () => host.open(id, from)

  const field = useContext(WidgetFieldContext)
  useEffect(() => { field(shell, state.focus && page.current ? { page: page.current, ...state.focus } : undefined) }, [field, shell, state.focus])
  useEffect(() => () => field(shell), [field, shell])

  // The keyboard does not count: it would make the widget smaller while somebody writes in it.
  const inset = useSafeAreaInsets(), chatHeight = useWindowDimensions().height - inset.top - inset.bottom
  useEffect(() => { if (state.height) widgetHeights.set(place, state.height) }, [place, state.height])
  const { height, cut } = widgetSize(state.height, widgetHeights.get(place), view?.presentation, chatHeight)
  const [stopped, setStopped] = useState<string>()
  const failed = useWidgetProblem(state, { error: error || Boolean(local.error), view: local.folder && view }, deleted)
  const problem = useMemo<WidgetProblem | undefined>(() => stopped ? { message: 'app_stopped', detail: stopped } : failed, [stopped, failed])
  useEffect(() => { onProblem?.(problem) }, [problem])
  useEffect(() => { if (state.saving !== undefined) onSaving?.(state.saving) }, [state.saving])
  // A sideways swipe belongs to the page. On the header it answers the message or opens the list of chats.
  const keepSwipe = useContext(KeepSwipeContext)

  return <View ref={root} collapsable={false} accessibilityLabel={title} style={[styles.widget, flush && styles.flush]}>
    <View style={styles.header}>
      <Icon size={17} color={view?.presentation?.accent ?? muted} strokeWidth={1.7} />
      <Text numberOfLines={1} style={styles.title}>{title}</Text>
      {!deleted && <IconButton label={shellText(language, 'expand')} onPress={shell.expand}><Maximize2 size={17} color={muted} strokeWidth={1.7} /></IconButton>}
    </View>
    {deleted ? <View style={styles.note}><Hint>{shellText(language, 'deleted')}</Hint></View>
      : <View ref={page} collapsable={false} onTouchStart={keepSwipe} style={{ minHeight: stopped ? 0 : height }}>
        {live && <CachedDocument id={id} title={title} held={busy} paused={!near} shell={shell} place="chat" height={height} input={input} fresh={arrived && !opened.current} onStopped={setStopped} />}
      </View>}
    {cut && !deleted && <Pressable accessibilityRole="button" onPress={shell.expand} style={({ pressed }) => [styles.all, pressed && s.pressed]}><Text style={styles.allText}>{shellText(language, 'showAll')}</Text></Pressable>}
  </View>
}

const styles = StyleSheet.create({
  widget: { width: '100%', maxWidth: 560, alignSelf: 'flex-start', overflow: 'hidden', borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: '#fff' },
  flush: { maxWidth: undefined, borderRadius: 0, borderWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 44, paddingLeft: 14, paddingRight: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: line, backgroundColor: '#f7f7f8' },
  title: { flex: 1, color: ink, fontSize: 14, fontWeight: '600' },
  note: { padding: 14 },
  all: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line, backgroundColor: '#f7f7f8' },
  allText: { color: ink, fontSize: 14, fontWeight: '500' },
})
