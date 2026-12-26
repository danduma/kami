import { useState } from 'react'
import { Text } from 'react-native'
import type { Controller } from './api'
import { useLocale } from './locale'
import { Button, Field, Hint, Panel, SheetScroll, s } from './ui'
import { speechDestinations, speechProblem, speechSources, type SpeechSource } from '../../frontend/src/chat/voiceStream'
import { megabytes, useSpeech } from '../../frontend/src/settings/useSpeech'

export function SpeechSettings({ api, onSignIn }: { api: Controller; onSignIn: () => void }) {
  const { t } = useLocale()
  const { value, message, busy, model, ready, needsChatGPT, setValue, save, download, remove } = useSpeech((path, options) => api.request(path, options))
  const [key, setKey] = useState('')
  return <SheetScroll>
    {value && <Panel>
      <Text style={s.body}>{t('Speech service')}</Text>
      {(Object.entries(speechSources) as [SpeechSource, string][]).map(([id, label]) => <Button disabled={busy} key={id} primary={value.source === id} label={t(label)} onPress={() => setValue({ ...value, source: id })} />)}
      <Hint>{t(speechDestinations[value.source])}</Hint>
      {needsChatGPT && <><Text style={s.body}>{t('You are not signed in to ChatGPT.')}</Text><Button label={t('Sign in to ChatGPT')} onPress={onSignIn} /></>}
      {model && (model.downloaded !== undefined ? <>
        <Text accessibilityLiveRegion="polite" style={s.body}>{t('Downloading…')} {t('{done} of {total} MB', { done: megabytes(model.downloaded), total: megabytes(model.bytes) })}</Text>
        <Button label={t('取消')} disabled={busy} onPress={() => void remove(model.id)} />
      </> : model.installed ? <Button label={t('Delete download')} disabled={busy} onPress={() => void remove(model.id)} /> : <>
        {!!model.failure && <Hint error>{t(speechProblem(model.failure, 'The download failed. Try again.'))}</Hint>}
        <Button label={t('Download ({size} MB)', { size: megabytes(model.bytes) })} disabled={busy} onPress={() => void download(model.id)} />
      </>)}
      {value.source === 'local' && <Field editable={!busy} label={t('Local service URL')} value={value.localUrl} onChangeText={localUrl => setValue({ ...value, localUrl })} autoCapitalize="none" autoCorrect={false} />}
      {value.source === 'outside' && <Field editable={!busy} label={t('API key')} secureTextEntry value={key} onChangeText={setKey} autoCapitalize="none" autoCorrect={false} placeholder={value.hasApiKey ? t('API key saved') : ''} />}
      <Hint>{t('Recording keeps going through pauses. Tap the microphone again to stop.')}</Hint>
      <Hint>{t('With Automatic or ChatGPT, calls use ChatGPT’s live voice when you are signed in.')}</Hint>
      <Button label={t('Save')} disabled={busy || !ready} onPress={() => void save(key).then(() => setKey(''))} />
    </Panel>}
    {!!message && <Hint>{t(message)}</Hint>}
  </SheetScroll>
}
