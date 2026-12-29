import { useState, useSyncExternalStore } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { canSwitch, composing, factory, goodVersions, isOver, type SelfChange } from '../../../frontend/src/self/changes'
import { useSelf } from '../../../frontend/src/self/useSelf'
import { selfText, type SelfKey } from '../../../frontend/src/self/words'
import { problem } from '../api'
import { useLocale } from '../locale'
import { accent, Button, edge, Hint, Panel, s, SheetScroll, Switch } from '../ui'
import { ChangeFacts } from './ChangeFacts'
import { phonePages } from './phonePages'

type Act = (what: () => Promise<unknown>) => Promise<void>
export function YourChanges({ onChat }: { onChat: (chat: string) => void }) {
  const { t, language } = useLocale(), { store, self, error } = useSelf(), [busy, setBusy] = useState(false), [failed, setFailed] = useState(''), [code, setCode] = useState(false), [looked, setLooked] = useState(false)
  const say = (key: SelfKey, name?: string) => selfText(language, key, name)
  const act: Act = async what => {
    if (busy) return
    setBusy(true); setFailed('')
    try { await what() } catch (reason) { setFailed(say('problem', problem(reason))) }
    finally { setBusy(false); void store?.refresh() }
  }
  const recovery = self?.recovery, calls = store?.calls, chat = self?.chat, others = recovery && !recovery.waiting && !recovery.phase ? goodVersions(recovery) : []
  const nameOf = (id: string) => recovery?.versions.find(version => version.id === id)?.title || (id === factory ? say('original') : id)
  const version = (label: SelfKey, id: string) => <View style={styles.version}><Text style={s.caption}>{say(label)}</Text><Text style={[s.body, { flex: 1, textAlign: 'right' }]}>{nameOf(id)}</Text></View>
  return <SheetScroll>
    {error && !self && <><Hint error>{say('loadFailed')}</Hint><Button label={say('again')} onPress={() => void store?.refresh()} /></>}
    {!!self && !self.available && <Hint>{say(self.problem ? 'silent' : 'missing')}</Hint>}
    {!!self?.resting && <Panel><Text style={s.body}>{say('paused')}</Text><Button label={say('resume')} disabled={busy} onPress={() => void act(calls!.resume)} /></Panel>}
    {!!self?.behind && !recovery?.newer && <Panel><Text style={s.body}>{say('behind')}</Text><Button label={say('bring')} disabled={busy} onPress={() => void act(calls!.update)} /></Panel>}
    {!!self?.available && !self.changes.length && <Hint>{say('none')}</Hint>}
    {!!self?.changes.length && <Panel style={{ gap: 0, paddingVertical: 4 }}>{self.changes.map((change, index) => <View key={change.id} style={index > 0 && styles.next}><Row change={change} busy={busy} act={act} onChat={chat ? () => onChat(chat) : undefined} /></View>)}</Panel>}
    <InThisApp />
    {self?.changes.some(canSwitch) && <Hint>{say('switchHint')}</Hint>}
    {!!failed && <Hint error>{failed}</Hint>}
    {!!recovery && <>
      <Text accessibilityRole="header" style={s.caption}>{say('versions')}</Text>
      <Panel>{version('now', recovery.running)}
        {recovery.newer ? !composing(self!) && <><Text style={s.body}>{say('newer')}</Text><Hint>{say('updateHint')}</Hint><Button primary label={say('update')} disabled={busy} onPress={() => void act(calls!.update)} /></>
          : !!recovery.published && (looked ? <Hint>{say('newest')}</Hint> : <Button label={say('look')} disabled={busy} onPress={() => void act(async () => { await calls!.look(); setLooked(true) })} />)}</Panel>
      {others.length > 0 && <><Text accessibilityRole="header" style={s.caption}>{say('others')}</Text>
        <Panel style={{ gap: 0, paddingVertical: 4 }}>{others.map((one, index) => <Pressable key={one.id} accessibilityRole="button" accessibilityLabel={say('back') + ': ' + nameOf(one.id)} disabled={busy} style={({ pressed }) => [styles.version, styles.other, index > 0 && styles.next, pressed && s.pressed]}
          onPress={() => Alert.alert(nameOf(one.id), say('goBackAsk'), [{ text: t('返回'), style: 'cancel' }, { text: say('back'), onPress: () => void act(() => calls!.choose(one.id)) }])}>
          <View style={{ flex: 1 }}><Text style={s.body}>{nameOf(one.id)}</Text>{!!one.made && <Text style={s.meta}>{new Date(one.made).toLocaleDateString(language)}</Text>}</View><Text style={styles.linkText}>{say('back')}</Text></Pressable>)}</Panel></>}
      <Text accessibilityRole="header" style={s.caption}>{say('lost')}</Text>
      <Panel><Text style={s.body}>{say('lostHint')}</Text>
        {!!recovery.code && (code ? <View style={styles.version}><Text style={s.caption}>{say('code')}</Text><Text selectable style={[s.body, styles.code]}>{recovery.code}</Text></View>
          : <Button label={say('code') + ': ' + say('show')} onPress={() => setCode(true)} />)}</Panel>
    </>}
  </SheetScroll>
}

/** Whether this app opens the pages of the changed Kami, and why it does not. */
function InThisApp() {
  const { language } = useLocale(), shown = useSyncExternalStore(phonePages.subscribe, phonePages.get)
  if (shown === 'own') return null
  const why = ({ getting: 'phoneGetting', waiting: 'phoneWaiting', another: 'phoneAnother', broken: 'phoneBroken', missing: 'phoneMissing' } as const)[shown as 'getting']
  return <Panel><View style={[s.row, { gap: 12 }]}><Text style={[s.body, { flex: 1 }]}>{selfText(language, 'phoneShow')}</Text>
    {shown !== 'another' && <Switch accessibilityLabel={selfText(language, 'phoneShow')} value={shown !== 'off' && shown !== 'asked'} onValueChange={on => void phonePages.choose(on)} />}</View>
    {!!why && <Hint>{selfText(language, why)}</Hint>}</Panel>
}

function Row({ change, busy, act, onChat }: { change: SelfChange; busy: boolean; act: Act; onChat?: () => void }) {
  const { language } = useLocale(), { store } = useSelf(), [open, setOpen] = useState(false)
  const title = change.title || change.request || '', words = change.said || change.plan
  const link = (key: SelfKey, press: () => void, disabled = false) => <Pressable accessibilityRole="button" disabled={disabled} hitSlop={8} onPress={press} style={({ pressed }) => [styles.link, (pressed || disabled) && s.pressed]}><Text style={styles.linkText}>{selfText(language, key)}</Text></Pressable>
  return <View style={styles.row}>
    <View style={[s.row, { gap: 12 }]}><View style={{ flex: 1, gap: 2 }}><Text style={[s.body, { fontWeight: '600' }]}>{title}</Text><Text style={s.meta}>{selfText(language, change.state)}{change.reason ? ' · ' + change.reason : ''}</Text></View>
      {canSwitch(change) && <Switch accessibilityLabel={selfText(language, 'on') + ': ' + title} value={!!change.on} disabled={busy} onValueChange={on => void act(() => store!.calls.edit(change.id, on ? 'on' : 'off'))} />}</View>
    {open && <><Text selectable style={s.body}>{words}</Text><ChangeFacts change={change} /></>}
    <View style={[s.row, { flexWrap: 'wrap', gap: 20 }]}>
      {!!words && !open && link('details', () => setOpen(true))}
      {!isOver(change) && !!onChat && link('open', onChat)}
      {!isOver(change) && change.state !== 'installing' && link('stop', () => void act(() => store!.calls.edit(change.id, 'stop')), busy)}
    </View>
  </View>
}

const styles = StyleSheet.create({
  row: { gap: 6, paddingVertical: 12 }, next: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge },
  version: { flexDirection: 'row', alignItems: 'center', gap: 14 }, other: { minHeight: 56 }, code: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  link: { minHeight: 32, justifyContent: 'center' }, linkText: { color: accent, fontSize: 14, fontWeight: '600' },
})
