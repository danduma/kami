import type { Kept } from '../../../frontend/src/kept'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronDown, ExternalLink } from 'lucide-react-native'
import { trusts } from '../../../frontend/src/connections/market'
import { refusal } from '../../../frontend/src/api/connectionCalls'
import { ApiError, type Controller } from '../api'
import { Fold, TextAction, x } from '../extensions/shared'
import { useLocale } from '../locale'
import { accent, edge, muted, Panel, s } from '../ui'

/** Services are asked to confirm new credentials before the Host answers. */
export const sender = (api: Controller) => <T,>(path: string, options?: RequestInit) => api.request<T>(path, options, 90_000)

/** Reads a page now and every few seconds, because its state changes on the Host. */
/** `kept` is where its last state lies, to begin with. */
export function usePolled<T>(load: (signal: AbortSignal) => Promise<T>, kept?: Kept<T>) {
  const [data, setData] = useState<T | undefined>(() => kept?.read()), [failed, setFailed] = useState(false), [version, setVersion] = useState(0)
  useEffect(() => {
    const call = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      if (AppState.currentState === 'active') {
        try { const next = await load(call.signal); if (!call.signal.aborted) { setData(next); kept?.write(next); setFailed(false) } }
        catch { if (!call.signal.aborted) setFailed(true) }
      }
      if (!call.signal.aborted) timer = setTimeout(() => { void run() }, 4000)
    }
    void run()
    return () => { call.abort(); clearTimeout(timer) }
  }, [load, version])
  return { data, failed, reload: useCallback(() => setVersion(value => value + 1), []) }
}

/** The reason a change was refused, as the Host or the service explains it. */
export const reason = (error: unknown, fallback: string) => refusal(error instanceof ApiError ? error.detail : undefined, fallback)

/** Runs one change at a time and keeps its error. */
export function useChange(reload: () => void) {
  const { t } = useLocale(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  async function change(work: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await work(); return true }
    catch (failure) { if (alive.current) setError(reason(failure, t('Could not save the change. Try again.'))); return false }
    finally { if (alive.current) setBusy(false); reload() }
  }
  return { busy, error, change }
}

/** `icon` is the service's logo, which people look for before its name. `tag` says where it comes from, and `action` stands beside it. */
export function Card({ title, tag, text, icon, open, onToggle, children, below, action }: { title: string; tag?: string; action?: ReactNode; text: string; icon?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; below?: ReactNode }) {
  return <Panel>
    <View style={s.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={tag ? tag + '. ' + text : text} accessibilityState={{ expanded: open }} onPress={onToggle} style={({ pressed }) => [s.row, { flex: 1, minHeight: 44 }, pressed && s.pressed]}>
      {icon && <View style={c.logo}>{icon}</View>}
      <View style={x.identity}><View style={c.name}><Text style={x.title}>{title}</Text>{!!tag && <Text style={c.tag}>{tag}</Text>}</View><Text style={s.meta}>{text}</Text></View>
      <ChevronDown size={16} color={muted} style={open ? { transform: [{ rotate: '180deg' }] } : undefined} />
    </Pressable>
    {action}
    </View>
    {below}
    {open && <View style={c.open}>{children}</View>}
  </Panel>
}

export function Link({ label, url }: { label: string; url: string }) {
  const { t } = useLocale()
  return <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(url).catch(() => {}) }} style={[s.row, { minHeight: 44 }]}><Text style={x.actionText}>{t(label)}</Text><ExternalLink size={15} color={accent} /></Pressable>
}

export function Steps({ steps, help }: { steps: string[]; help?: string }) {
  const { t } = useLocale()
  return <View style={{ gap: 8 }}>{steps.map((step, index) => <Text selectable key={step} style={s.meta}>{index + 1}. {t(step)}</Text>)}{help && <Link label="Open the setup page" url={help} />}</View>
}

/** The setup instructions of something that was added already. They are always there, because a mistake at the
 *  service often shows only later, and they are open until it has worked for the first time. */
export function SetupGuide({ open, children }: { open: boolean; children: ReactNode }) {
  return <Fold label="Connection setup" initial={open}>{children}</Fold>
}

/** What a plugin that did not come with Kami does with the account. */
export function Trust({ lines }: { lines?: string[] }) {
  const { t } = useLocale()
  if (!lines?.length) return null
  return <Fold label="What this plugin does with your account"><View style={{ gap: 6 }}>{trusts(lines).map(([what, detail]) => <Text selectable key={what + detail} style={s.meta}>{t(what)}: {t(detail)}</Text>)}</View></Fold>
}

export function Remove({ warning, busy, onRemove }: { warning: string; busy: boolean; onRemove: () => void }) {
  const { t } = useLocale()
  return <TextAction label="Remove" destructive disabled={busy} onPress={() => Alert.alert(t('Remove'), t(warning), [{ text: t('取消'), style: 'cancel' }, { text: t('Remove'), style: 'destructive', onPress: onRemove }])} />
}


const c = StyleSheet.create({ name: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 }, tag: { color: muted, fontSize: 11, lineHeight: 16, paddingHorizontal: 7, borderWidth: StyleSheet.hairlineWidth, borderColor: edge, borderRadius: 9 }, logo: { width: 36, height: 36, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: edge, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' }, open: { gap: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge } })
