import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { AgentTask } from '../api/agentCalls'
import { useChief } from '../bots/chief'
import { teamLooks } from '../bots/looks'
import type { AgentsManager, AgentsOverview, TasksOverview } from './AgentsManager'

/** Absent where a page is shown without a Host. */
export const AgentsContext = createContext<AgentsManager | undefined>(undefined)
export const useAgents = () => useContext(AgentsContext)

function useValue<T>(key: string, read: (manager: AgentsManager) => T) {
  const manager = useAgents()
  return useSyncExternalStore(useCallback(changed => manager?.subscribe(key, changed) ?? (() => {}), [manager, key]), () => manager && read(manager))
}
const noAccounts: AgentsOverview = { loaded: false, problem: '', clis: [], accounts: [] }
const noTasks: TasksOverview = { loaded: false, problem: '', rows: [] }
export const useAccounts = () => useValue('accounts', manager => manager.overview) ?? noAccounts
export const useAccount = (id: string) => useValue('account/' + id, manager => manager.account(id))
export const useSignIn = (id: string) => useValue('sign-in/' + id, manager => manager.signIn(id))
export const useTasks = () => useValue('tasks', manager => manager.tasks) ?? noTasks
export const useTask = (id: string) => useValue('task/' + id, manager => manager.task(id))
/** What to read for a task, or for the one piece of its work that is shown. */
export const pieceId = ({ task, work }: AgentTask) => work ? task.id + '/' + work : task.id
/** Reads the log while the component shows it. */
export function useTaskDetail(id: string) {
  const manager = useAgents()
  useEffect(() => manager?.openTask(id), [manager, id])
  return useValue('detail/' + id, manager => manager.detail(id))
}

/** The full output of a task or a helper, read while the component shows it. */
export function useTaskLog(id: string, active: boolean) {
  const manager = useAgents()!, log = useMemo(() => manager.log(id), [manager, id])
  // Read once more when the task ends, for its last words.
  useEffect(() => log.open(), [log, active])
  return { log, view: useSyncExternalStore(log.subscribe, log.get) }
}

/** The bots of a task, its orchestrator first. */
export function useTeam(task?: AgentTask) {
  const { look } = useChief(), key = task && [task, ...task.helpers ?? []].map(item => item.task.id + ' ' + item.task.job).join('\n')
  return useMemo(() => task ? teamLooks([task, ...task.helpers ?? []].map(({ task: { id, job } }) => ({ id, job })), look.colour) : [], [key, look.colour])
}

/** The time, once a second while it is needed. */
export function useNow(ticking: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    // The phone has no document, and pauses its timers itself.
    const timer = setInterval(() => { if (!globalThis.document?.hidden) setNow(Date.now()) }, 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}
