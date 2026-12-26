import { useEffect, useRef, useState } from 'react'
import type { feedbackApi, Verdict } from './feedback'

type Calls = ReturnType<typeof feedbackApi>

/** The form for one message. It starts with what was said about it before. */
export function useFeedback(calls: Calls, chat: string, message: string) {
  const [verdict, setVerdict] = useState<Verdict>(), [note, setNote] = useState(''), [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const touched = useRef(false)
  useEffect(() => {
    let open = true
    // Without the earlier answer the form still works, and saving replaces it.
    calls.find(chat, message).then(earlier => {
      if (!open || !earlier) return
      setSaved(true)
      if (!touched.current) { setVerdict(earlier.verdict); setNote(earlier.note ?? '') }
    }, () => {})
    return () => { open = false }
  }, [calls, chat, message])
  async function send(done: () => void, work: () => Promise<void>) {
    setBusy(true); setProblem('')
    try { await work(); done() } catch { setBusy(false); setProblem('Could not save your feedback. Try again.') }
  }
  return {
    verdict, note, saved, busy, problem,
    choose: (value: Verdict) => { touched.current = true; setVerdict(value) },
    write: (value: string) => { touched.current = true; setNote(value) },
    save: (done: () => void) => { if (verdict && !busy) void send(done, () => calls.save(chat, message, verdict, note)) },
    takeBack: (done: () => void) => { if (!busy) void send(done, () => calls.takeBack(chat, message)) },
  }
}

/** Everything that the owner said, for the settings. */
export function useFeedbackList(calls: Calls) {
  const [items, setItems] = useState<Awaited<ReturnType<Calls['list']>>>(), [problem, setProblem] = useState(''), [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let open = true
    setProblem('')
    calls.list().then(found => { if (open) setItems(found) }, () => { if (open) setProblem('Could not load your feedback.') })
    return () => { open = false }
  }, [calls, attempt])
  return {
    items, problem, retry: () => setAttempt(value => value + 1),
    async remove(chat: string, message: string) {
      setProblem('')
      try { await calls.takeBack(chat, message); setItems(rows => rows?.filter(row => row.sessionId !== chat || row.messageId !== message)) }
      catch { setProblem('Could not save your feedback. Try again.') }
    },
  }
}
