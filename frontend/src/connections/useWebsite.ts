import { websiteText } from './websiteText'
import { useState } from 'react'
import { useConnectFlow } from './useConnectFlow'

export const schemes = ['Bearer', 'X-API-Key'] as const

export function useWebsite(callId: string, host: string, language: string) {
  const { flow, busy, failed, start, check, load } = useConnectFlow(callId)
  const [open, show] = useState(false)
  const [key, setKey] = useState('')
  const [scheme, select] = useState<typeof schemes[number]>('Bearer')
  const done = flow?.status === 'completed' || flow?.status === 'resuming'
  const matches = flow?.service === host
  const ready = matches && flow.step === 'credentials' && /^[!-~]{1,4096}$/.test(key.trim()) && !busy
  function close() { setKey(''); show(false) }
  async function connect() {
    if (!matches) return load()
    const next = await start()
    if (next?.service === host && next.status === 'setup' && next.step === 'credentials') show(true)
  }
  async function add() {
    if (!ready) return
    const next = await check('credentials', { host, key: key.trim(), auth: scheme.toLowerCase() })
    setKey('')
    if (next) close()
  }
  const copy = websiteText(language)
  return { copy, key, setKey, scheme, select, busy, ready, open: open && !done && matches, close, connect, add,
    error: failed || !!flow?.error || (!!flow && !matches), status: done ? flow.connectionId ? copy.connected : copy.removed : undefined }
}
