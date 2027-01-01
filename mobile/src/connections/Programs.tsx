import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { matches } from '../../../frontend/src/connections/market'
import { hasUpdate, isBusy, isInstalled, programCalls, sizeText, stateWord, type Program, type Programs as Data } from '../../../frontend/src/connections/programs'
import { aboutProgram, programText, type ProgramText } from '../../../frontend/src/connections/programText'
import type { Controller } from '../api'
import { TextAction, Toggle, x } from '../extensions/shared'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { Button, Field, Hint, s } from '../ui'
import { Card, Link, sender, useChange, usePolled } from './shared'

type Calls = ReturnType<typeof programCalls>
type Words = (key: ProgramText, values?: Record<string, string>) => string
const useWords = () => { const { language } = useLocale(); return { language, w: useCallback<Words>((key, values) => programText(language, key, values), [language]) } }
const day = (at: string, language: string) => new Date(at).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })

/** The larger programs that run beside Kami, on the page Connectors. */
export function Programs({ api, query, onConnect }: { api: Controller; query: string; onConnect: (service: string) => void }) {
  const { language, w } = useWords(), [open, setOpen] = useState<string>()
  const calls = useMemo(() => programCalls(sender(api)), [api])
  const { data, reload } = usePolled(useCallback((signal: AbortSignal) => calls.list(signal), [calls]), useMemo(() => api.kept.kept<Awaited<ReturnType<typeof calls.list>>>('programs'), [api]))
  const found = data?.programs.filter(one => { const about = aboutProgram(language, one); return matches(query, one.name, one.category, one.about, about.category, about.about) })
  if (!data || !found?.length) return null
  return <>
    <Text accessibilityRole="header" style={[s.body, { fontWeight: '600', marginTop: 10 }]}>{w('title')}</Text>
    <Hint>{w('intro')}</Hint>
    <Hint>{data.unavailable}</Hint>
    {found.map(one => {
      const about = aboutProgram(language, one), state = stateWord(one)
      return <Card key={one.id} title={one.name} tag={about.category} text={state && state !== 'failed' ? w(state) + (one.runs ? ' · ' + one.runs : '') : about.about} icon={<Logo id={one.id} />}
        open={open === one.id && !isBusy(one)} onToggle={() => setOpen(open === one.id ? undefined : one.id)} below={<>
          <Hint error>{one.problem}</Hint>
          {isInstalled(one) && one.state === 'running' && !!one.address && <Link label={w('open')} url={one.address} />}
        </>}>{isInstalled(one) ? <Installed one={one} calls={calls} reload={reload} onConnect={() => onConnect(one.service)} /> : <Install one={one} room={data.room} calls={calls} reload={reload} able={!data.unavailable} />}</Card>
    })}
  </>
}

function Install({ one, room, calls, reload, able }: { one: Program; room: Data['room']; calls: Calls; reload: () => void; able: boolean }) {
  const { language, w } = useWords(), { busy, error, change } = useChange(reload), about = aboutProgram(language, one), last = one.copies[0], size = (bytes: number) => sizeText(bytes, language)
  const [email, setEmail] = useState(''), [fresh, setFresh] = useState(false), asks = !!one.needsEmail && (!last || fresh)
  return <>
    <Text style={s.meta}>{about.licence}</Text>
    <Text style={s.meta}>{w('takes', { memory: size(one.memory), disk: size(one.disk), freeMemory: size(room.freeMemory), freeDisk: size(room.free) })} {w('own')}</Text>
    <Hint error>{able && one.tight ? w(one.tight === 'both' ? 'tight' : one.tight === 'disk' ? 'tightDisk' : 'tightMemory') : undefined}</Hint>
    {last && <View><Text style={s.meta}>{w('continues', { date: day(last.at, language) })}</Text><Toggle label={w('fresh')} checked={fresh} onChange={setFresh} /></View>}
    {asks && <View><Field label={w('email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" autoCorrect={false} /><Text style={s.meta}>{w('emailHint')}</Text></View>}
    <Hint error>{error}</Hint>
    <Button primary label={w(one.state === 'failed' ? 'again' : 'install')} busy={busy} disabled={!able || asks && !/^\S+@\S+$/.test(email.trim())} onPress={() => { void change(() => calls.run(one.id, 'install', { ...email.trim() && { email: email.trim() }, ...fresh && { fresh } })) }} />
    <Sites one={one} />
  </>
}

function Sites({ one }: { one: Program }) {
  const { w } = useWords()
  return <View>{!!one.site && <Link label={w('website')} url={one.site} />}{!!one.hosted && <Link label={w('hosted')} url={one.hosted} />}</View>
}

function Installed({ one, calls, reload, onConnect }: { one: Program; calls: Calls; reload: () => void; onConnect: () => void }) {
  const { language, w } = useWords(), { busy, error, change } = useChange(reload), about = aboutProgram(language, one), own = one.own ? one.address ?? '' : ''
  const [address, setAddress] = useState(own), [password, setPassword] = useState('')
  useEffect(() => setAddress(own), [own])
  const run = (action: Parameters<Calls['run']>[1], wish?: Parameters<Calls['run']>[2]) => { void change(() => calls.run(one.id, action, wish)) }
  const ask = (title: string, text: string, yes: () => void) => Alert.alert(title, text, [{ text: w('cancel'), style: 'cancel' }, { text: title, style: 'destructive', onPress: yes }])
  const off = one.state === 'stopped' || one.state === 'failed'
  return <>
    {hasUpdate(one) && <View style={{ gap: 8 }}><Text style={s.meta}>{w('updateHint', { version: one.runs! })}</Text><Button primary label={w('update', { version: one.version })} busy={busy} onPress={() => run('install')} /></View>}
    <View style={{ gap: 6 }}><Text style={x.title}>{w('first')}</Text><Text style={s.meta}>{about.first}</Text>
      {!!one.account && <><Text selectable style={s.meta}>{w('account', { name: one.account })} {password}</Text>{!password && <TextAction label={w('showPassword')} disabled={busy} onPress={() => { void change(async () => setPassword((await calls.password(one.id)).password)) }} />}</>}
      {one.linked ? <Text style={s.meta}>{w('linked')}.</Text> : <Button label={w('connect')} onPress={onConnect} />}
    </View>
    <View style={{ gap: 6 }}>{!!one.address && !one.own && <Text selectable style={s.meta}>{one.address}</Text>}{one.local && !one.own && <Text style={s.meta}>{w('localOnly')}</Text>}
      <Field label={w('address')} value={address} onChangeText={setAddress} placeholder="https://" keyboardType="url" autoCorrect={false} /><Text style={s.meta}>{w('addressHint')}</Text>
      <Button label={w('save')} busy={busy} disabled={address.trim() === own} onPress={() => run('address', { address: address.trim() })} /></View>
    <View style={{ gap: 6 }}><Text style={x.title}>{w('copies')}</Text><Text style={s.meta}>{one.copies.length ? w('copiesHint') : w('noneYet')}</Text>
      {one.copies.map(copy => <View key={copy.name} style={[s.row, { flexWrap: 'wrap' }]}><Text style={[s.meta, { flex: 1 }]}>{day(copy.at, language)} · {sizeText(copy.size, language)}</Text>
        <TextAction label={w('restore')} disabled={busy} onPress={() => ask(w('restore'), w('restoreHint', { date: day(copy.at, language) }), () => run('restore', { copy: copy.name }))} /></View>)}
      <TextAction label={w('copyNow')} disabled={busy} onPress={() => run('copy')} /></View>
    <Hint error>{error}</Hint>
    <TextAction label={w(off ? 'start' : 'stop')} disabled={busy} onPress={() => run(off ? 'start' : 'stop')} />
    <Sites one={one} />
    <TextAction label={w('remove')} destructive disabled={busy} onPress={() => Alert.alert(w('remove') + ': ' + one.name, undefined, [{ text: w('removeKeep'), onPress: () => run('remove') }, { text: w('removeAll'), style: 'destructive', onPress: () => ask(w('removeAll'), w('removeAllHint'), () => run('remove', { forget: true })) }, { text: w('cancel'), style: 'cancel' }])} />
  </>
}
