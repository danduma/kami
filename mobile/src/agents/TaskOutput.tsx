import { memo, useEffect, useMemo, useState } from 'react'
import { FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Check, CircleAlert, CircleSlash, Copy } from 'lucide-react-native'
import { taskActive } from '../../../frontend/src/agents/AgentsManager'
import { outputView, preview, type FileChange } from '../../../frontend/src/agents/outputText'
import type { TaskLog } from '../../../frontend/src/agents/TaskLog'
import { useTaskLog } from '../../../frontend/src/agents/useAgents'
import type { AgentLogEntry, AgentTask } from '../../../frontend/src/api/agentCalls'
import { useLocale } from '../locale'
import { MarkdownText } from '../MarkdownText'
import { danger, IconButton, ink, line, muted, s, Sheet, success, glass } from '../ui'
import { activityIcons, Turning } from './activityIcons'

/** Everything that an agent said and did, with what its commands printed. */
export function TaskOutput({ task, close }: { task: AgentTask; close: () => void }) {
  const { t } = useLocale(), active = taskActive(task), { log, view } = useTaskLog(task.task.id, active)
  // The list is upside down: it opens at the end and stays there while the agent works.
  const entries = useMemo(() => [...view.entries].reverse(), [view.entries])
  const older = view.older !== 'none' && <More label={view.older === 'loading' ? 'Loading…' : view.older === 'failed' ? 'Try again' : 'Show earlier'} disabled={view.older === 'loading'} onPress={() => void log.older()} />
  const note = view.failed ? <View style={styles.note}><Text accessibilityLiveRegion="polite" style={s.hint}>{t('Could not load the output.')}</Text><More label="Try again" onPress={() => void log.read()} /></View>
    : !entries.length ? <View style={styles.note}><Text style={s.hint}>{t(view.loaded ? 'Nothing yet.' : 'Loading…')}</Text></View>
      : active ? <View style={styles.note}><Turning /><Text style={s.hint}>{t('Working')}</Text></View> : null
  return <Sheet title={t('Full output')} onClose={close}>
    <Text numberOfLines={1} style={[s.meta, styles.about]}>{task.task.description}</Text>
    <FlatList testID="task-output" inverted data={entries} keyExtractor={entry => String(entry.seq)} style={styles.list} contentContainerStyle={styles.entries}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 40 }} onEndReachedThreshold={.6} onEndReached={() => { if (view.older === 'more') void log.older() }}
      ListHeaderComponent={note ?? undefined} ListFooterComponent={older || undefined}
      renderItem={({ item }) => item.kind === 'said' ? <Said entry={item} log={log} /> : <Tool entry={item} active={active} log={log} />} />
  </Sheet>
}

function More({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  const { t } = useLocale()
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.more, pressed && s.pressed]}><Text style={styles.moreText}>{t(label)}</Text></Pressable>
}

/** Shows a long entry whole, for which the Host has to send the rest of it. */
function useWhole(entry: AgentLogEntry, log: TaskLog) {
  const [open, setOpen] = useState(false), [state, setState] = useState<'' | 'loading' | 'failed'>('')
  async function show() {
    if (open) { setOpen(false); return }
    if (entry.cut) { setState('loading'); try { await log.getWhole(entry.seq) } catch { setState('failed'); return } }
    setState(''); setOpen(true)
  }
  const button = (hidden: boolean) => hidden || open ? <More label={state === 'loading' ? 'Loading…' : state === 'failed' ? 'Try again' : open ? 'Show less' : 'Show all'} disabled={state === 'loading'} onPress={() => void show()} /> : null
  return { open, button }
}

const Said = memo(function Said({ entry, log }: { entry: AgentLogEntry; log: TaskLog }) {
  const { button } = useWhole(entry, log)
  return <View><MarkdownText text={entry.text ?? ''} />{button(!!entry.cut)}</View>
})

const Tool = memo(function Tool({ entry, active, log }: { entry: AgentLogEntry; active: boolean; log: TaskLog }) {
  const { t } = useLocale(), view = useMemo(() => outputView(entry, active, t), [entry, active, t]), Icon = activityIcons[view.icon], { open, button } = useWhole(entry, log), failed = view.state === 'failed'
  const cut = <T,>(lines: T[], end = false) => open ? { shown: lines, hidden: 0 } : preview(lines, end)
  const text = view.command ?? view.asked ?? '', asked = cut(text.split('\n')), output = cut(view.output ? view.output.split('\n') : [], failed), changes = view.changes.map(change => ({ change, ...cut(change.lines) }))
  const hidden = !!entry.cut || asked.hidden + output.hidden + changes.reduce((sum, change) => sum + change.hidden, 0) > 0
  return <View style={styles.tool}>
    <View style={styles.head}><Icon size={14} color={muted} /><Text numberOfLines={1} style={styles.title}>{view.title}</Text>
      {view.state === 'running' ? <Turning /> : failed ? <><CircleAlert size={13} color={danger} /><Text style={[s.meta, { color: danger }]}>{t('Failed')}</Text></> : view.state === 'stopped' && <><CircleSlash size={13} color={muted} /><Text style={s.meta}>{t('Stopped')}</Text></>}
      <View style={styles.fill} /><CopyOutput text={[text, view.output].filter(Boolean).join('\n\n')} /></View>
    {!!text && <Text selectable style={[styles.code, styles.block]}>{view.command !== undefined && <Text style={styles.quiet}>$ </Text>}{asked.shown.join('\n')}</Text>}
    {changes.map(({ change, shown }, index) => <Change key={index} change={change} lines={shown} />)}
    {output.shown.length > 0 && <Text selectable style={[styles.code, styles.quiet, styles.block, styles.parted]}>{output.shown.join('\n')}</Text>}
    {button(hidden)}
  </View>
})

function Change({ change, lines }: { change: FileChange; lines: FileChange['lines'] }) {
  return <View style={styles.parted}>
    <Text style={[styles.code, styles.file]}>{change.name}{change.added > 0 && <Text style={styles.plus}>{'  +' + change.added}</Text>}{change.removed > 0 && <Text style={styles.minus}>{'  −' + change.removed}</Text>}</Text>
    <View style={styles.diff}>{lines.map(({ sign, text }, index) => <View key={index} style={[styles.diffLine, sign === '+' ? styles.added : sign === '-' && styles.removed]}>
      <Text style={[styles.code, styles.sign, sign === '+' ? styles.plus : sign === '-' && styles.minus]}>{sign === '@' ? '⋯' : sign === '-' ? '−' : sign}</Text><Text selectable style={[styles.code, styles.fill]}>{text}</Text></View>)}</View>
  </View>
}

function CopyOutput({ text }: { text: string }) {
  const { t } = useLocale(), [copied, setCopied] = useState(false)
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer) }, [copied])
  if (!text) return null
  return <IconButton label={t(copied ? 'Copied' : 'Copy')} onPress={() => { Clipboard.setStringAsync(text).then(() => setCopied(true), () => {}) }}>{copied ? <Check size={14} color={muted} /> : <Copy size={14} color={muted} />}</IconButton>
}

const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace'
const styles = StyleSheet.create({
  fill: { flex: 1 }, about: { marginBottom: 6 }, list: { flexGrow: 0, flexShrink: 1 }, entries: { gap: 12, paddingVertical: 10 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' }, moreText: { color: muted, fontSize: 14, fontWeight: '500' },
  tool: { overflow: 'hidden', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: glass },
  head: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingLeft: 12 }, title: { flexShrink: 1, color: ink, fontSize: 14, fontWeight: '500' },
  code: { color: ink, fontFamily: mono, fontSize: 12, lineHeight: 18 }, quiet: { color: muted }, block: { paddingHorizontal: 12, paddingBottom: 10 },
  parted: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line, paddingTop: 9 }, file: { paddingHorizontal: 12, fontWeight: '600' },
  diff: { paddingTop: 5, paddingBottom: 8 }, diffLine: { flexDirection: 'row', paddingHorizontal: 12 }, sign: { width: 16, color: muted },
  added: { backgroundColor: 'rgba(47,138,87,0.14)' }, removed: { backgroundColor: 'rgba(194,80,80,0.14)' }, plus: { color: success }, minus: { color: danger },
})
