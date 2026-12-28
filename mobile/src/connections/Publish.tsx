import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { publicationPath, type connectionCalls } from '../../../frontend/src/api/connectionCalls'
import { usePublish } from '../../../frontend/src/connections/usePublish'
import { ApiError, type Controller } from '../api'
import { Toggle } from '../extensions/shared'
import { shareDownload } from '../library'
import { useLocale } from '../locale'
import { Button, Field, Hint, Panel, s, Sheet, SheetScroll } from '../ui'
import { Link } from './shared'

const detail = (error: unknown) => error instanceof ApiError ? error.detail : undefined

/** Shows the owner all that goes out before their plugin is published. */
export function Publish({ api, calls, id, name, onClose }: { api: Controller; calls: ReturnType<typeof connectionCalls>; id: string; name: string; onClose: () => void }) {
  const { language } = useLocale(), state = usePublish(calls, id, language, detail), { publication, word } = state
  const [open, setOpen] = useState('')
  return <Sheet title={state.url ? word('sent') : name} onClose={onClose} raised={18}><SheetScroll>
    {state.url ? <>
      <Hint>{word('sentText', { name })}</Hint>
      <Link label={word('open')} url={state.url} />
    </> : <>
      <Hint>{word('intro', { name })}</Hint>
      {!publication && !state.error && <Hint>{word('loading')}</Hint>}
      {publication && <>
        <Field label={word('name')} value={state.publisher} placeholder={word('namePlaceholder')} maxLength={80} autoCapitalize="words" onChangeText={state.setPublisher} />
        {publication.findings.length > 0 ? <Panel>
          <Text style={p.title}>{word('looks')}</Text>
          {publication.findings.map((item, index) => <View key={index} style={{ marginTop: 9 }}><Text style={s.body}>{word(item.kind)}: {item.text}</Text><Text style={s.meta}>{item.file}, {word('line', { line: item.line })}</Text></View>)}
          <Toggle label={word('seen')} checked={state.seen} onChange={state.setSeen} />
        </Panel> : <Hint>{word('clean')}</Hint>}
        {!!publication.problem && <Hint error>{word('problem')} {publication.problem}</Hint>}
        <Text accessibilityRole="header" style={p.title}>{word('files')}</Text>
        {publication.files.map(item => <View key={item.name}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === item.name }} disabled={!item.text} onPress={() => setOpen(open === item.name ? '' : item.name)} style={p.file}><Text style={s.body}>{item.name}</Text></Pressable>
          {open === item.name && <ScrollView horizontal><Text selectable style={p.code}>{item.text}</Text></ScrollView>}
        </View>)}
        <Hint>{publication.account ? word('sendHint', { account: publication.account }) : word('byHand')}</Hint>
      </>}
      <Hint error>{state.error}</Hint>
      {publication && <View style={{ gap: 9 }}>
        {!!publication.account && <Button label={word('send')} primary busy={state.busy} disabled={!state.ready} onPress={() => { void state.send() }} />}
        <Button label={word('download')} primary={!publication.account} disabled={!state.ready} onPress={() => { void state.run(() => shareDownload(api.profile.server + publicationPath(id, state.publisher.trim(), true), api.headers, `${id}-${publication.version}.zip`)) }} />
        {!publication.account && <Link label={word('page')} url={publication.page} />}
      </View>}
    </>}
  </SheetScroll></Sheet>
}
const p = StyleSheet.create({
  title: { ...StyleSheet.flatten(s.body), fontWeight: '600' },
  file: { minHeight: 44, justifyContent: 'center' },
  code: { ...StyleSheet.flatten(s.meta), fontFamily: 'monospace', paddingBottom: 12 },
})
