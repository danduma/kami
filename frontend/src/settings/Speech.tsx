import { useState } from 'react'
import './speech.css'
import { request } from '../api/controller'
import { useLocale } from '../locale'
import { speechDestinations, speechProblem, speechSources, type SpeechSource } from '../chat/voiceStream'
import { megabytes, useSpeech } from './useSpeech'

export function Speech({ userId, onSignIn }: { userId: string; onSignIn: () => void }) {
  const { t } = useLocale()
  const { value, message, busy, model, ready, needsChatGPT, setValue, save, download, remove } = useSpeech((path, options) => request(path, options, userId))
  const [key, setKey] = useState('')
  return <section className="speech-settings"><h2 className="settings-section-title">{t('Speech')}</h2>
    {value && <form onSubmit={event => { event.preventDefault(); void save(key).then(() => setKey('')) }}>
      <label htmlFor="speech-service">{t('Speech service')}</label><select id="speech-service" aria-label={t('Speech service')} disabled={busy} value={value.source} onChange={event => setValue({ ...value, source: event.target.value as SpeechSource })}>
        {Object.entries(speechSources).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
      </select>
      <p className="model-muted">{t(speechDestinations[value.source])}</p>
      {needsChatGPT && <><p>{t('You are not signed in to ChatGPT.')}</p><button type="button" onClick={onSignIn}>{t('Sign in to ChatGPT')}</button></>}
      {model && (model.downloaded !== undefined ? <>
        <progress max={model.bytes} value={model.downloaded} aria-label={t('Downloading…')} />
        <p className="model-muted">{t('{done} of {total} MB', { done: megabytes(model.downloaded), total: megabytes(model.bytes) })}</p>
        <button type="button" disabled={busy} onClick={() => void remove(model.id)}>{t('Cancel')}</button>
      </> : model.installed ? <button type="button" disabled={busy} onClick={() => void remove(model.id)}>{t('Delete download')}</button> : <>
        {model.failure && <p role="alert">{t(speechProblem(model.failure, 'The download failed. Try again.'))}</p>}
        <button type="button" disabled={busy} onClick={() => void download(model.id)}>{t('Download ({size} MB)', { size: megabytes(model.bytes) })}</button>
      </>)}
      {value.source === 'local' && <label>{t('Local service URL')} <input disabled={busy} value={value.localUrl} onChange={event => setValue({ ...value, localUrl: event.target.value })} /></label>}
      {value.source === 'outside' && <label>{t('API key')} <input disabled={busy} type="password" autoComplete="off" value={key} placeholder={value.hasApiKey ? t('API key saved') : ''} onChange={event => setKey(event.target.value)} /></label>}
      <p className="model-muted">{t('Recording keeps going through pauses. Tap the microphone again to stop.')}</p>
      <p className="model-muted">{t('With Automatic or ChatGPT, calls use ChatGPT’s live voice when you are signed in.')}</p>
      <button type="submit" disabled={busy || !ready}>{t('Save')}</button>
    </form>}
    {message && <p role="status">{t(message)}</p>}
  </section>
}
