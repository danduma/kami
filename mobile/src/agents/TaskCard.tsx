import { memo, useEffect, useRef, useState } from 'react'
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import { AppWindow, Bot, Brain, CalendarDays, ChevronRight, FileText, Globe, Image as Picture, ListChecks, Mail, Plug, Square, Terminal, type LucideIcon } from 'lucide-react-native'
import { taskActive } from '../../../frontend/src/agents/AgentsManager'
import { taskLog, taskResult } from '../../../frontend/src/agents/taskLog'
import { currentStep, worded, type StepGroup, type StepIcon } from '../../../frontend/src/agents/toolSteps'
import { elapsed, taskFailure, taskLine, taskMinutes, taskPose, taskState, workerText } from '../../../frontend/src/agents/text'
import { useAgents, useNow, useTask, useTaskDetail, useTeam } from '../../../frontend/src/agents/useAgents'
import type { AgentTask, AgentTaskDetail } from '../../../frontend/src/api/agentCalls'
import type { Character } from '../../../frontend/src/bots/bits'
import { Bit, useChief } from '../Bit'
import { useRequestPlace } from '../cards/requests'
import { reason } from '../connections/shared'
import { x } from '../extensions/shared'
import { useLocale } from '../locale'
import { MarkdownText } from '../MarkdownText'
import { Appear, useSpring } from '../motion'
import { edge, Hint, IconButton, ink, muted, s } from '../ui'

/** What a task does now and for how long it has been at it. */
export function TaskStatus({ task }: { task: AgentTask }) {
  const { t } = useLocale(), active = taskActive(task), now = useNow(active)
  return <Text style={s.meta}>{taskState(task, t)}{active && task.since ? ' · ' + elapsed(now - Date.parse(task.since)) : ''}</Text>
}

/** One task of the coding agents: one line in the chat, and everything about it on request. The owner
 *  tells Kami what should change. `said` are the words that announced it, once the answer has taken their place.
 *  `inside` a message, that message tells the chat where the task is. */
export const TaskCard = memo(function TaskCard({ id, said, inside }: { id: string; said?: string; inside?: boolean }) {
  const { t, language } = useLocale(), manager = useAgents(), task = useTask(id), looks = useTeam(task), placed = useRequestPlace(inside ? undefined : id)
  const [open, setOpen] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState('')
  const alive = useRef(true), active = !!task && taskActive(task), now = useNow(active), working = useSpring(active), turned = useSpring(open)
  // What was there from the start is history and does not move in.
  const first = useRef<string>(undefined)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  if (!task) return null
  const failure = taskFailure(task, t, language), job = t(task.task.job), line = taskLine(task, task.step ? currentStep(task.step, t) : '', t), minutes = taskMinutes(task, now, language)
  first.current ??= line
  async function stop() {
    setStopping(true); setError('')
    try { await manager!.stopTask(id) }
    catch (failure) { if (alive.current) setError(reason(failure, t('The task could not be stopped. Try again.'))) }
    finally { if (alive.current) setStopping(false) }
  }
  return <View onLayout={placed}>
    <View style={styles.line}>
      <Pressable testID={'task-' + id} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={[active && job, line, minutes].filter(Boolean).join(', ')} accessibilityHint={t(open ? 'Hide the work' : task.state === 'completed' ? 'Show the result' : 'Show the work')}
        onPress={() => setOpen(!open)} style={({ pressed }) => [styles.main, active && styles.fill, pressed && s.pressed]}>
        {/* The agent is large while it works, and settles into the line when it is done. */}
        <Animated.View style={[!active && styles.settled, { transform: [{ scale: working.interpolate({ inputRange: [0, 1], outputRange: [.68, 1] }) }] }]}><Bit look={looks[0]} state={taskPose[task.state]} size={32} still={!active} /></Animated.View>
        <Appear key={line} as="step" still={line === first.current} style={styles.words}><Text numberOfLines={1} style={active ? styles.doing : styles.done}>{line}</Text></Appear>
        {!!minutes && <Text style={styles.time}>{minutes}</Text>}
        {(!active || open) && <Animated.View style={{ transform: [{ rotate: turned.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }}><ChevronRight size={15} color={muted} /></Animated.View>}
      </Pressable>
      {active && <IconButton label={t(stopping ? 'Stopping…' : 'Stop')} disabled={stopping} onPress={() => void stop()}><Square size={13} color={muted} fill={muted} /></IconButton>}
    </View>
    {task.questions?.map(question => <Text key={question.id} style={[s.body, styles.under]}>{question.title}</Text>)}
    {!!failure && <Text selectable style={[s.body, styles.under]}>{failure}</Text>}
    {!!error && <Hint error>{error}</Hint>}
    {open && <Appear style={styles.opened}>
      <View style={styles.now}><Text style={x.title}>{task.task.description}</Text><TaskStatus task={task} />{task.agent && <Text style={styles.small}>{workerText(task.agent)}</Text>}</View>
      {!!said && <Text selectable style={s.body}>{said}</Text>}
      {!!task.helpers?.length && <View accessibilityLabel={t('Helpers')} style={styles.helpers}>
        {task.helpers.map((helper, index) => <Helper key={helper.task.id} task={helper} look={looks[index + 1]} />)}
      </View>}
      <TaskLog id={id} />
    </Appear>}
  </View>
})

function Helper({ task, look }: { task: AgentTask; look: Character }) {
  const { t } = useLocale(), active = taskActive(task)
  return <View style={[s.row, styles.helper]}>
    <Bit look={look} state={taskPose[task.state]} size={30} still={!active} />
    <View style={styles.fill}><Text style={x.title}>{t(task.task.job)}</Text><TaskStatus task={task} />
      {active && !!task.step && <Text numberOfLines={2} style={styles.step}>{currentStep(task.step!, t)}</Text>}
      {task.agent && <Text style={styles.small}>{workerText(task.agent)}</Text>}</View>
  </View>
}

function TaskLog({ id }: { id: string }) {
  const { t } = useLocale(), { called } = useChief(), detail = useTaskDetail(id)
  if (!detail) return <Hint>{t('Loading…')}</Hint>
  const result = taskResult(detail.result?.content), log = worded(taskLog(detail.messages ?? [], result), t)
  return <View style={styles.log}>
    {!!result && <View style={styles.part}><Heading text={t('Result')} /><MarkdownText text={result} /></View>}
    {!!detail.talk?.length && <Talk talk={detail.talk} />}
    {log.length > 0 && <View style={styles.part}><Heading text={t('Log')} />{log.map((entry, index) => entry.by === 'tool' ? <Did key={index} step={entry} />
      : <View key={index}>{entry.by === 'kami' && <Text style={styles.small}>{called}</Text>}<MarkdownText text={entry.text} /></View>)}</View>}
    {!!detail.changed?.length && <View style={styles.part}><Heading text={t('Changed files')} />{detail.changed.map(file => <Text key={file} selectable style={s.meta}>{file}</Text>)}</View>}
    <Hint error>{detail.changedError}</Hint>
    {!result && !detail.talk?.length && !log.length && <Hint>{t('Nothing to show yet.')}</Hint>}
  </View>
}

const stepIcons: Record<StepIcon, LucideIcon> = { agents: Bot, app: AppWindow, calendar: CalendarDays, command: Terminal, files: FileText, image: Picture, mail: Mail, memory: Brain, plan: ListChecks, service: Plug, web: Globe }
function Did({ step: { icon, title, details, code, count } }: { step: StepGroup }) {
  const Icon = stepIcons[icon]
  return <View style={styles.did}><View style={styles.didIcon}><Icon size={15} color={muted} /></View><View style={[styles.fill, styles.now]}>
    <Text style={styles.step}>{title}{count ? ' · ' + count : ''}</Text>
    {details.map(detail => <Text key={detail} selectable numberOfLines={3} style={[styles.detail, code && styles.code]}>{detail}</Text>)}
  </View></View>
}

function Talk({ talk }: { talk: NonNullable<AgentTaskDetail['talk']> }) {
  const { t, language } = useLocale()
  return <View style={styles.part}><Heading text={t('Messages between agents')} />{talk.map((item, index) => <View key={index}>
    <Text style={styles.small}>{[t('{from} to {to}', { from: t(item.fromName), to: t(item.toName) }), new Date(item.at).toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' }), item.state === 'failed' && t('Not delivered')].filter(Boolean).join(' · ')}</Text>
    <Text selectable style={s.body}>{item.text}</Text>
  </View>)}</View>
}
function Heading({ text }: { text: string }) { return <Text accessibilityRole="header" style={s.caption}>{text}</Text> }

const styles = StyleSheet.create({
  fill: { flex: 1 }, now: { gap: 3 }, step: { color: ink, fontSize: 14, lineHeight: 20 }, small: { color: muted, fontSize: 12, lineHeight: 17 },
  helpers: { gap: 10 }, helper: { alignItems: 'flex-start' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 }, main: { flexShrink: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center' }, words: { flexShrink: 1, marginLeft: 10 },
  doing: { color: ink, fontSize: 15, lineHeight: 21, fontWeight: '500' }, done: { color: muted, fontSize: 14, lineHeight: 20, marginRight: 4 }, time: { color: muted, fontSize: 14, marginLeft: 9, marginRight: 4 },
  settled: { marginLeft: -5, marginRight: -8 }, under: { marginLeft: 42, marginBottom: 6 },
  opened: { gap: 14, marginTop: 4, padding: 14, borderRadius: 20, backgroundColor: '#f6f6f7' },
  log: { gap: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge }, part: { gap: 8 },
  did: { flexDirection: 'row', gap: 10 }, didIcon: { paddingTop: 3 }, detail: { color: muted, fontSize: 13, lineHeight: 19 }, code: { fontSize: 12, lineHeight: 18, fontFamily: 'monospace' },
})
