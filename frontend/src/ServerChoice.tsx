import { useState } from 'react'
import { useLocale } from './locale'
import { platform, type ServerProblem } from './platform'

const problems: Record<ServerProblem, string> = {
  invalid: 'Enter the full address of the server, such as https://kami.example.com.',
  unreachable: 'No Kami answers at this address. Check it and your connection.',
}

/** Where Kami runs, and in the desktop app a way to choose another server. It is no form, as it can stand inside one. */
export function ServerChoice() {
  const { t } = useLocale()
  const now = platform.origin()
  const [address, setAddress] = useState<string>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState<ServerProblem>()
  async function change() {
    if (busy || !address?.trim()) return
    setBusy(true); setProblem(undefined)
    // When it works, the app starts anew.
    setProblem(await platform.changeServer!(address).catch(() => 'unreachable' as const)); setBusy(false)
  }
  if (address === undefined) return <><strong>{new URL(now).host}</strong>
    {platform.changeServer && <button type="button" className="text-button" onClick={() => setAddress(now)}>{t('Change server')}</button>}</>
  return <div className="server-choice">
    <input type="url" aria-label={t('Server address')} autoFocus spellCheck={false} autoCapitalize="none" placeholder="https://kami.example.com" value={address} disabled={busy}
      onChange={event => { setAddress(event.target.value); setProblem(undefined) }}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void change() } if (event.key === 'Escape') setAddress(undefined) }} />
    {problem && <p className="account-error" role="alert">{t(problems[problem])}</p>}
    <div><button type="button" className="model-secondary" disabled={busy} onClick={() => { setAddress(undefined); setProblem(undefined) }}>{t('Cancel')}</button>
      <button type="button" className="model-secondary" disabled={busy || !address.trim()} onClick={() => void change()}>{t(busy ? 'Connecting…' : 'Connect')}</button></div>
  </div>
}
