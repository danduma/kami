import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentAccount, AgentAccountInput } from '../api/agentCalls'
import type { ModelSettings } from '../api/controller'
import { useAccounts, useAgents } from '../agents/useAgents'
import type { ModelRequest } from '../settings/modelOAuth'
import { useModelAuthorization } from '../settings/useModelAuthorization'
import { aiCalls, chatGPTOf, readyAI } from './ai'

/** What the setup knows of the owner's AIs, wherever they were added. */
export function useAI(send: ModelRequest) {
  const calls = useMemo(() => aiCalls(send), [send])
  const manager = useAgents(), overview = useAccounts()
  const [settings, setSettings] = useState<ModelSettings>(), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const refresh = useCallback(async () => {
    try { const next = await calls.settings(); if (alive.current) { setSettings(next); setProblem(value => value === unread ? '' : value) } }
    catch { if (alive.current) setProblem(unread) }
  }, [calls])
  useEffect(() => { void refresh() }, [refresh])
  const accounts = useMemo(() => overview.accounts.map(row => manager?.account(row.id)).filter((account): account is AgentAccount => Boolean(account)), [overview, manager])

  /** Runs one step at a time. `failure` is what the owner reads if it does not work. */
  const run = useCallback(async (work: () => Promise<unknown>, failure: string | ((error: unknown) => string)) => {
    setBusy(true); setProblem('')
    try { await work(); return true }
    catch (error) { if (alive.current) setProblem(typeof failure === 'string' ? failure : failure(error)); return false }
    finally { if (alive.current) setBusy(false) }
  }, [])

  const oauth = useModelAuthorization(send, () => { void refresh() })
  const chat = settings && chatGPTOf(settings), chatId = chat?.[0], unchosen = chat?.[1].connectionStatus === 'connected' && !chat[1].models.length
  const chooseModel = useCallback(() => run(async () => { await calls.chooseModel(chatId!); await refresh() }, 'ChatGPT is connected, but its models could not be loaded. Try again.'), [run, calls, chatId, refresh])
  useEffect(() => { if (unchosen) void chooseModel() }, [unchosen, chooseModel])
  async function signInToChatGPT() {
    if (unchosen) return chooseModel()
    return run(async () => {
      const id = await calls.chatGPT(settings ?? await calls.settings()), entry = oauth.entries.find(entry => entry.key === id)
      await (entry?.inFlight && entry.attemptId ? oauth.open(entry.attemptId) : oauth.start(id, 'chatgpt'))
      await refresh()
    }, 'Could not start the sign-in. Try again.')
  }
  /** Begins to sign an account in. Installing its program can take minutes, and goes on without this page. */
  const signIn = (input: AgentAccountInput, account?: AgentAccount) => run(async () => {
    const { cli: _cli, name: _name, ...login } = input
    await (account && !account.signedIn ? manager!.signInAgain(account.account.id, login) : manager!.addAccount(input))
  }, 'Could not start the sign-in. Try again.')

  const state = useMemo(() => readyAI(settings, accounts), [settings, accounts])
  return { calls, settings, accounts, state, problem, busy, run, refresh, oauth, signInToChatGPT, signIn, agents: Boolean(manager) && overview.problem !== 'unavailable' }
}
export type AI = ReturnType<typeof useAI>
const unread = 'Could not load model settings.'
