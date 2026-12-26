import { useEffect, useRef, useState } from 'react'
import { speechPath, speechProblem, type SpeechSettings, type SpeechSource } from '../chat/voiceStream'

/** The speech settings on screen, and what is being downloaded for them. */
export function useSpeech(request: <T>(path: string, options?: RequestInit) => Promise<T>) {
  const [value, setValue] = useState<SpeechSettings>(), [saved, setSaved] = useState<SpeechSource>(), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const send = useRef(request); send.current = request
  const downloading = Boolean(value?.models?.some(model => model.downloaded !== undefined))
  // News of models must not undo what the owner is choosing.
  const news = (next: SpeechSettings) => { setSaved(next.source); setValue(old => old ? { ...old, chatgpt: next.chatgpt, models: next.models } : next) }
  useEffect(() => {
    const life = new AbortController()
    void send.current<SpeechSettings>(speechPath + '/settings', { signal: life.signal }).then(news, () => { if (!life.signal.aborted) setMessage('Could not load speech settings.') })
    return () => life.abort()
  }, [])
  useEffect(() => {
    if (!downloading) return
    const timer = setTimeout(() => { void send.current<SpeechSettings>(speechPath + '/settings').then(news, () => setValue(old => old && { ...old })) }, 1000)
    return () => clearTimeout(timer)
  }, [downloading, value])
  async function change(path: string, options: RequestInit, problem: string, done: (next: SpeechSettings) => void) {
    setBusy(true); setMessage('')
    try { done(await send.current<SpeechSettings>(speechPath + path, options)) } catch (error) { setMessage(speechProblem(error, problem)) } finally { setBusy(false) }
  }
  const model = value?.models?.find(model => model.id === value.source)
  return {
    value, saved, message, busy, model, setValue,
    ready: !model || model.installed,
    needsChatGPT: value?.chatgpt === false && (value.source === 'chatgpt' || value.source === 'auto' && !value.models?.some(model => model.installed)),
    save: (apiKey: string) => change('/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: value?.source, localUrl: value?.localUrl, apiKey }) }, 'Could not save speech settings.', next => { setValue(next); setSaved(next.source); setMessage('Saved') }),
    download: (id: SpeechSource) => change('/models/' + id, { method: 'POST' }, 'Could not change the speech model. Try again.', news),
    remove: (id: SpeechSource) => change('/models/' + id, { method: 'DELETE' }, 'Could not change the speech model. Try again.', news),
  }
}
export const megabytes = (bytes: number) => Math.round(bytes / 1e6)
