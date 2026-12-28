import { useEffect, useState } from 'react'
import { useChief } from '../bots/ChiefContext'
import type { QuickKeys as Keys } from '../desktop/platform'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { pressedKeys, writtenKeys } from './keys'

/** The keys that open the quick window, in the desktop app only. A press of the button waits for new ones. */
export function QuickKeys() {
  const shell = window.desktop?.quick, mac = window.desktop?.platform === 'darwin'
  const { t, language } = useLocale(), { called } = useChief()
  const [keys, setKeys] = useState<Keys>(), [listening, setListening] = useState(false), [problem, setProblem] = useState('')
  useEffect(() => { void shell?.keys().then(setKeys, () => {}) }, [shell])
  const choose = (value?: string | false) => {
    setListening(false); setProblem('')
    void shell!.choose(value).then(next => { setKeys(next); if (next.taken) setProblem(deskText(language, 'keysTaken', { keys: writtenKeys(next.taken, mac) })) }, () => setProblem(t('Could not save. Try again.')))
  }
  useEffect(() => {
    if (!listening) return
    const press = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopPropagation()
      if (event.code === 'Escape') return setListening(false)
      const pressed = pressedKeys(event, mac)
      if (pressed) choose(pressed); else if (pressed === false) setProblem(deskText(language, 'keysUnusable'))
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [listening, language])
  if (!shell || !keys) return null
  const wrong = problem || (keys.works ? '' : deskText(language, 'keysFail'))
  return <section><h2 className="settings-section-title">{deskText(language, 'quickWindow')}</h2>
    <p className="model-muted">{deskText(language, 'quickHelp', { name: called })}</p>
    <div className="model-settings-actions">
      <button type="button" className="model-secondary" aria-pressed={listening} onClick={() => { setProblem(''); setListening(!listening) }} onBlur={() => setListening(false)}>{listening ? deskText(language, 'pressKeys') : keys.shortcut ? writtenKeys(keys.shortcut, mac) : deskText(language, 'noKeys')}</button>
      {keys.shortcut !== keys.standard && <button type="button" className="text-button" onClick={() => choose()}>{deskText(language, 'standardKeys', { keys: writtenKeys(keys.standard, mac) })}</button>}
      {keys.shortcut && <button type="button" className="text-button" onClick={() => choose(false)}>{deskText(language, 'turnOff')}</button>}
    </div>
    {wrong && <p className="feedback" role="alert">{wrong}</p>}
  </section>
}
