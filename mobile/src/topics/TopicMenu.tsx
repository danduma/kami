import { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { CalendarDays, Goal as GoalIcon, MessageCircle } from 'lucide-react-native'
import { useKnownApps } from '../../../frontend/src/apps/placesContext'
import { boardApi } from '../../../frontend/src/board/board'
import { byNextRun, scheduleGroup, scheduleNext, scheduleProblem, scheduleRule, scheduleTime } from '../../../frontend/src/tasks/schedules'
import { byTopic } from '../../../frontend/src/topics/filter'
import type { Topic } from '../../../frontend/src/topics/topic'
import { ApiError, type Controller, type Schedule } from '../api'
import { appIcon } from '../appIcons'
import { MenuRow } from '../apps/AppHistory'
import { useLocale } from '../locale'
import { danger, Hint, ink, s, Sheet, SheetScroll, Switch, glass } from '../ui'

export type TopicGo = { chat: (id: string) => void; goals: (topic: string) => void; tasks: (topic: string) => void; app: (id: string) => void }

/** Opens from the header of a topic's chats, and leads to what belongs to the topic. */
export function TopicSheet({ api, topic, chat, go, close }: { api: Controller; topic: Topic; chat: string; go: TopicGo; close: () => void }) {
  const { t } = useLocale(), apps = byTopic(useKnownApps(), topic.slug)
  const [goals, setGoals] = useState<number>(), [tasks, setTasks] = useState<Schedule[]>(), [failed, setFailed] = useState(false)
  const loadTasks = useCallback(() => api.schedules().then(page => setTasks(byTopic(page.tasks ?? [], topic.slug).filter(task => scheduleGroup(task) === 'upcoming').sort(byNextRun))), [api, topic.slug])
  // The topic is read again when a task of it changed.
  useEffect(() => {
    let shown = true
    const problem = () => { if (shown) setFailed(true) }
    boardApi((path, init) => api.request(path, init)).load().then(board => { if (shown) setGoals(byTopic(board.goals, topic.slug).filter(goal => !goal.done).length) }).catch(problem)
    loadTasks().catch(problem)
    return () => { shown = false }
  }, [api, topic, loadTasks])
  const count = (value?: number) => value === undefined ? '' : ' (' + value + ')'
  return <Sheet title={topic.title} onClose={close}>{afterClose => <SheetScroll>
    <Hint error>{failed ? t('Some of this could not be loaded.') : ''}</Hint>
    <View>
      {chat !== topic.sessionId && <MenuRow icon={MessageCircle} label={t('Chat of the topic')} onPress={() => afterClose(() => go.chat(topic.sessionId))} />}
      <MenuRow icon={GoalIcon} label={t('Goals') + count(goals)} onPress={() => afterClose(() => go.goals(topic.slug))} />
      {apps.map(app => <MenuRow key={app.id} icon={appIcon(app.type, app.presentation?.icon)} label={app.title + (app.tile ? ' · ' + app.tile : '')} onPress={() => afterClose(() => go.app(app.id))} />)}
      <MenuRow icon={CalendarDays} label={t('Scheduled tasks') + count(tasks?.length)} onPress={() => afterClose(() => go.tasks(topic.slug))} />
    </View>
    {tasks && (tasks.length ? tasks.map(task => <TaskSwitch key={task.record.id} api={api} task={task} reload={loadTasks} />) : <Hint>{t('No scheduled tasks yet. Tell Kami what to do here without being asked each time.')}</Hint>)}
  </SheetScroll>}</Sheet>
}

function TaskSwitch({ api, task, reload }: { api: Controller; task: Schedule; reload: () => Promise<void> }) {
  const { t, language } = useLocale(), last = task.lastResult
  // The switch shows what was chosen until the list from the Host says the same.
  const [chosen, setChosen] = useState<boolean>(), [problem, setProblem] = useState('')
  const active = chosen ?? task.status === 'active'
  async function change(active: boolean) {
    setChosen(active); setProblem('')
    try { await api.editSchedule(task.record.id, task.updatedAt ?? null, { active }) }
    catch (error) { setProblem(scheduleProblem(error instanceof ApiError ? error.code : undefined)) }
    await reload().catch(() => {}); setChosen(undefined)
  }
  return <View style={styles.task}>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={styles.title}>{task.record.title}</Text>
      <Text style={s.meta}>{[scheduleRule(task, language, t), scheduleNext(task, language, t)].join(' · ')}</Text>
      {!!task.problem && <Text accessibilityLiveRegion="polite" style={[s.meta, { color: danger }]}>{t('This task cannot run.')} {t(task.problem)}</Text>}
      <Text numberOfLines={4} style={s.meta}>{last ? [t('Last result'), t(last.outcome === 'failed' ? 'Failed' : 'Completed'), scheduleTime(last.at, language), last.error || last.text].filter(Boolean).join(' · ') : t('No result yet')}</Text>
      {!!problem && <Hint error>{t(problem)}</Hint>}
    </View>
    <Switch accessibilityLabel={t('Run this task: {name}', { name: task.record.title })} value={active} disabled={chosen !== undefined || !!task.problem || task.resting} onValueChange={on => void change(on)} />
  </View>
}

const styles = StyleSheet.create({
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: glass },
  title: { color: ink, fontSize: 16, lineHeight: 22, fontWeight: '500' },
})
