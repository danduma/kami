import { memo, useEffect, useRef, useState } from 'react'
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { BookOpenText, Bot, ChevronRight, Square, SquareTerminal } from 'lucide-react-native'
import Svg, { Path } from 'react-native-svg'
import { activities, doing, taskReport } from '../../../frontend/src/agents/activity'
import { taskActive } from '../../../frontend/src/agents/AgentsManager'
import { harnessIcons } from '../../../frontend/src/agents/harnessIcons'
import { recentSteps } from '../../../frontend/src/agents/outputText'
import { elapsed, taskFailure, taskLine, taskMinutes, taskPose, taskState, workerText } from '../../../frontend/src/agents/text'
import { pieceId, useAgents, useNow, useTask, useTaskDetail, useTeam } from '../../../frontend/src/agents/useAgents'
import type { AgentTask, AgentWorker } from '../../../frontend/src/api/agentCalls'
import { plainText } from '../../../frontend/src/chat/plainText'
import type { Character } from '../../../frontend/src/bots/bits'
import { Bit } from '../Bit'
import { reason } from '../connections/shared'
import { x } from '../extensions/shared'
import { useLocale } from '../locale'
import { MarkdownText } from '../MarkdownText'
import { Appear, useSpring } from '../motion'
import { useWordGround } from '../themes/look'
import { Hint, IconButton, ink, muted, s } from '../ui'
import { activityIcons, Turning } from './activityIcons'
import { TaskOutput } from './TaskOutput'

/** What a task does now and for how long it has been at it. */
export function TaskStatus({ task }: { task: AgentTask }) {
  const { t } = useLocale(), active = taskActive(task), now = useNow(active)
  const time = active && task.since ? elapsed(now - Date.parse(task.since)) : ''
  if (task.state === 'running') return <View accessible accessibilityLabel={[t('Working'), time].join(', ')} style={styles.running}><Turning />{!!time && <Text style={s.meta}>{time}</Text>}</View>
  return <Text style={s.meta}>{[taskState(task, t), time].filter(Boolean).join(' · ')}</Text>
}
/** The mark of the program that does the work. */
export function HarnessMark({ worker, size = 14 }: { worker: AgentWorker; size?: number }) {
  const mark = harnessIcons[worker.cli]
  return <View accessible accessibilityRole="image" accessibilityLabel={workerText(worker)}>{mark ? <Svg width={size} height={size} viewBox="0 0 24 24">{mark.paths.map((path, index) => <Path key={index} d={path} fill={muted} fillRule="evenodd" />)}</Svg> : <Bot size={size} color={muted} />}</View>
}

/** One task of the coding agents: one line in the chat, and everything about it on request. The owner
 *  tells Kami what should change. */
export const TaskCard = memo(function TaskCard({ id }: { id: string }) {
  const { t, language } = useLocale(), manager = useAgents(), task = useTask(id), looks = useTeam(task)
  const [open, setOpen] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState('')
  const ground = useWordGround(), alive = useRef(true), active = !!task && taskActive(task), now = useNow(active), working = useSpring(active), turned = useSpring(open)
  // What was there from the start is history and does not move in.
  const first = useRef<string>(undefined)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  if (!task) return null
  const failure = taskFailure(task, t, language), job = t(task.task.job), line = taskLine(task, doing(task, t), t), minutes = taskMinutes(task, now, language)
  first.current ??= line
  async function stop() {
    setStopping(true); setError('')
    try { await manager!.stopTask(task!.task.id) }
    catch (failure) { if (alive.current) setError(reason(failure, t('The task could not be stopped. Try again.'))) }
    finally { if (alive.current) setStopping(false) }
  }
  return <View style={ground}>
    <View style={styles.line}>
      <Pressable testID={'task-' + (task.past ? id : task.task.id)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={[active && job, line, minutes, task.agent && workerText(task.agent)].filter(Boolean).join(', ')} accessibilityHint={t(open ? 'Hide the work' : task.state === 'completed' ? 'Show the result' : 'Show the work')}
        onPress={() => setOpen(!open)} style={({ pressed }) => [styles.main, active && styles.fill, pressed && s.pressed]}>
        {/* The agent is large while it works, and settles into the line when it is done. */}
        <Animated.View style={[!active && styles.settled, { transform: [{ scale: working.interpolate({ inputRange: [0, 1], outputRange: [.68, 1] }) }] }]}><Bit look={looks[0]} state={taskPose[task.state]} size={32} still={!active} /></Animated.View>
        <Appear key={line} as="step" still={line === first.current} style={styles.words}><Text numberOfLines={1} style={active ? styles.doing : styles.done}>{line}</Text></Appear>
        {task.agent && <View style={styles.mark}><HarnessMark worker={task.agent} /></View>}
        {!!minutes && <Text style={styles.time}>{minutes}</Text>}
        {(!active || open) && <Animated.View style={{ transform: [{ rotate: turned.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }}><ChevronRight size={15} color={muted} /></Animated.View>}
      </Pressable>
      {active && <IconButton label={t(stopping ? 'Stopping…' : 'Stop')} disabled={stopping} onPress={() => void stop()}><Square size={13} color={muted} fill={muted} /></IconButton>}
    </View>
    {task.questions?.map(question => <Text key={question.id} style={[s.body, styles.under]}>{question.title}</Text>)}
    {!!failure && <Text selectable style={[s.body, styles.under]}>{failure}</Text>}
    {!!error && <Hint error>{error}</Hint>}
    {open && <Appear style={styles.opened}>
      {!!task.task.description && <Text style={x.title}>{task.task.description}</Text>}
      {!!task.helpers?.length && <View accessibilityLabel={t('Helpers')} style={styles.helpers}>
        {task.helpers.map((helper, index) => <Helper key={helper.task.id} task={helper} look={looks[index + 1]} />)}
      </View>}
      <Work task={task} />
    </Appear>}
  </View>
})

function Helper({ task, look }: { task: AgentTask; look: Character }) {
  const { t } = useLocale(), active = taskActive(task), [output, setOutput] = useState(false)
  return <View style={[s.row, styles.helper]}>
    <Bit look={look} state={taskPose[task.state]} size={30} still={!active} />
    <View style={[styles.fill, styles.now]}><View style={styles.running}><Text style={x.title}>{t(task.task.job)}</Text>{task.agent && <HarnessMark worker={task.agent} size={13} />}</View>
      <View style={styles.running}>{task.state === 'running' && <Turning />}<Text style={s.meta}>{task.state === 'running' ? doing(task, t) : taskState(task, t)}</Text></View></View>
    <IconButton label={t('Full output') + ': ' + t(task.task.job)} onPress={() => setOutput(true)}><SquareTerminal size={16} color={muted} /></IconButton>
    {output && <TaskOutput task={task} close={() => setOutput(false)} />}
  </View>
}

/** What the agent did, a line for each kind of thing. What it is at now turns. */
function Work({ task }: { task: AgentTask }) {
  const { t } = useLocale(), detail = useTaskDetail(pieceId(task)), [open, setOpen] = useState(false), [output, setOutput] = useState(false), turned = useSpring(open), active = taskActive(task)
  const rows = activities(task, detail ?? {}, active, t), report = taskReport(detail?.result?.content), recent = active ? recentSteps(detail?.steps, t) : []
  return <>
    {!!detail?.said && !report && <Text selectable numberOfLines={6} style={styles.step}>{plainText(detail.said)}</Text>}
    {rows.length > 0 && <View style={styles.rows}>{rows.map(({ key, icon, text, more, now }) => {
      const Icon = activityIcons[icon]
      return <View key={key} style={styles.did}><View style={styles.didIcon}>{now ? <Turning /> : <Icon size={15} color={muted} />}</View><Text style={[styles.step, styles.fill]}>{text}{!!more && <Text style={styles.more}>{' · ' + more}</Text>}</Text></View>
    })}</View>}
    {recent.length > 0 && <View accessibilityLabel={t('Latest steps')} style={styles.recent}>{recent.map(({ text, mono }, index) => <Text key={index} numberOfLines={1} style={[styles.recentStep, mono && styles.mono, index === recent.length - 1 && { color: ink }]}>{mono ? '$ ' + text : text}</Text>)}</View>}
    {!!report && <View><Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={{ top: 12, bottom: 12, right: 40 }} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.did, styles.report, pressed && s.pressed]}>
      <BookOpenText size={15} color={muted} /><Text style={styles.more}>{t('Full report')}</Text>
      <Animated.View style={[styles.turn, { transform: [{ rotate: turned.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }]}><ChevronRight size={14} color={muted} /></Animated.View></Pressable>
      {open && <Appear style={styles.reported}><MarkdownText text={report} /></Appear>}</View>}
    <Pressable testID={'output-' + task.task.id} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, right: 40 }} onPress={() => setOutput(true)} style={({ pressed }) => [styles.did, styles.report, pressed && s.pressed]}>
      <SquareTerminal size={15} color={muted} /><Text style={styles.more}>{t('Full output')}</Text><View style={styles.turn}><ChevronRight size={14} color={muted} /></View></Pressable>
    {output && <TaskOutput task={task} close={() => setOutput(false)} />}
  </>
}

const styles = StyleSheet.create({
  fill: { flex: 1 }, now: { gap: 3 }, step: { color: ink, fontSize: 15, lineHeight: 21 }, more: { color: muted, fontSize: 15, lineHeight: 21 }, mark: { marginHorizontal: 6 },
  running: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  helpers: { gap: 10 }, helper: { alignItems: 'flex-start' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 }, main: { flexShrink: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center' }, words: { flexShrink: 1, marginLeft: 10 },
  doing: { color: ink, fontSize: 15, lineHeight: 21, fontWeight: '500' }, done: { color: muted, fontSize: 14, lineHeight: 20, marginRight: 4 }, time: { color: muted, fontSize: 14, marginLeft: 9, marginRight: 4 },
  settled: { marginLeft: -5, marginRight: -8 }, under: { marginLeft: 42, marginBottom: 6 },
  opened: { gap: 14, marginTop: 4, padding: 14, borderRadius: 20, backgroundColor: '#f6f6f7' },
  recent: { gap: 3, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: '#eceef0' }, recentStep: { color: muted, fontSize: 13, lineHeight: 19 }, mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12 },
  rows: { gap: 10 }, did: { flexDirection: 'row', gap: 11 }, didIcon: { paddingTop: 3 }, report: { alignItems: 'center', alignSelf: 'flex-start' }, turn: { marginLeft: -6 }, reported: { marginTop: 10 },
})
