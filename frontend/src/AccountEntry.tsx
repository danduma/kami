import { useState, type CSSProperties, type FormEvent } from 'react'
import { LanguagePicker, useLocale } from './locale'
import { Eye, EyeOff, Server } from 'lucide-react'
import { registerAccount, signIn, type SignIn } from './api/controller'
import { kindHelp, kindLabels, type AccountKind } from './accounts/kind'
import { signInError } from './signInError'
import type { SavedAccount } from './savedAccount'
import { ChiefBit } from './bots/Bit'
import { COLOURS } from './bots/bits'
import { useChief } from './bots/ChiefContext'
import { ThemeToggle } from './layout/Theme'
import { platform } from './platform'
import { ServerChoice } from './ServerChoice'
import './styles/account.css'

/** The first account is created on the server's web page. The desktop app creates more once it is signed in to one.
 *  `saved` are the accounts this device is still signed in to. `lastName` was signed out by the server.
 *  With `onBack` the user adds an account to the one that is open. */
export function AccountEntry({ saved, lastName, onBack, onOpen }: { saved: SavedAccount[]; lastName?: string; onBack?: () => void; onOpen: (account: SignIn, created?: AccountKind) => void }) {
  const { t } = useLocale()
  const { look } = useChief()
  const [another, setAnother] = useState(Boolean(lastName || onBack))
  const [create, setCreate] = useState(false)
  const [kind, setKind] = useState<AccountKind>('personal')
  const [name, setName] = useState(lastName ?? '')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(lastName ? 'You were signed out. Sign in again.' : '')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try { onOpen(await (create ? registerAccount : signIn)(name, password), create ? kind : undefined) }
    catch (error) { setError(signInError(error)) }
    finally { setBusy(false) }
  }

  const resume = saved.length > 0 && !another
  // Kami waves hello, follows along while you type, and droops when it goes wrong.
  const mood = busy ? 'working' : error ? 'blocked' : name || password ? 'thinking' : 'waiting'
  return (
    <main className="account-page" style={{ '--stage': COLOURS[look.colour][0] } as CSSProperties}>
      <div className="account-preferences"><ThemeToggle /><LanguagePicker /></div>
      <div className="account-kami"><ChiefBit state={mood} size={190} /></div>
      <form className="account-card" onSubmit={submit}>
        <h1>{create ? t('Create an account') : t('Sign in to Kami')}</h1>
        <div className="account-server"><Server size={15} aria-hidden="true" /><span>{t('Server')}</span><ServerChoice /></div>
        {resume ? saved.map((account, index) => <button key={account.userId} className={index ? 'account-submit account-more' : 'account-submit'} type="button" onClick={() => onOpen(account)}>{t('Continue as {name}', { name: account.userId })}</button>)
          : <fieldset disabled={busy}>
            <label>{t('Account name')}
              <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                required pattern="[a-z0-9][a-z0-9_\x2d]{0,63}" value={name} onChange={event => { setName(event.target.value); setError('') }}
                title={t('Use 1–64 lowercase letters, digits, underscores or hyphens. Start with a letter or digit.')} />
            </label>
            <div className="account-password">
              <label htmlFor="account-password">{t('Password')}</label>
              <input id="account-password" name="password" type={shown ? 'text' : 'password'} autoComplete={create ? 'new-password' : 'current-password'}
                required minLength={create ? 8 : undefined} maxLength={256} value={password} onChange={event => { setPassword(event.target.value); setError('') }} />
              <button className="icon-button" type="button" aria-label={t(shown ? 'Hide password' : 'Show password')} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              {create && <small>{t('At least 8 characters')}</small>}
            </div>
            {create && <fieldset className="account-kind"><legend>{t('What is this account for?')}</legend>
              {(Object.keys(kindLabels) as AccountKind[]).map(id => <label key={id}><input type="radio" name="kind" checked={kind === id} onChange={() => setKind(id)} />{t(kindLabels[id])}</label>)}
              {kind === 'business' && <small>{t(kindHelp)}</small>}
            </fieldset>}
            <button className="account-submit" type="submit">{busy ? create ? t('Creating account…') : t('Signing in…') : create ? t('Create account') : t('Sign in')}</button>
          </fieldset>}
        <p className="account-error" role="alert">{error && t(error, { name })}</p>
        {(resume || !platform.desktop || saved.length > 0) && <button className="account-switch" type="button" disabled={busy} onClick={() => {
          if (resume) setAnother(true)
          else { setCreate(!create); setError('') }
        }}>{resume ? t('Use another account') : create ? t('I already have an account') : t('Create an account')}</button>}
        {!resume && (onBack || saved.length > 0) && <button className="account-switch" type="button" disabled={busy} onClick={() => {
          if (onBack) onBack()
          else { setAnother(false); setError('') }
        }}>{t('Back')}</button>}
      </form>
    </main>
  )
}
