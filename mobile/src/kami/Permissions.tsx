import { useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { AppWindow, CalendarClock, Globe, Plug, User } from 'lucide-react-native'
import { accessLabels, type ConnectionAccess } from '../../../frontend/src/api/connectionCalls'
import { grantSwitches, permissionKey, permissionWords, type Permission, type PermissionsManager } from '../../../frontend/src/kami/permissions'
import { Choice } from '../extensions/Choice'
import { TextAction, Toggle, x } from '../extensions/shared'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { Button, Hint, muted, Panel, s } from '../ui'

const accessOptions = (Object.keys(accessLabels) as ConnectionAccess[]).map(value => ({ value, label: accessLabels[value] }))

/** What is in force now. Every row is changed here, by the part of Kami that it belongs to. */
export function PermissionsPage({ manager }: { manager: PermissionsManager }) {
  const { t } = useLocale(), { permissions, typedYes, failed, busy, problem } = useSyncExternalStore(manager.subscribe, manager.get)
  const again = <TextAction label="Retry" onPress={() => void manager.refresh()} />
  if (!permissions) return <View><Hint error={failed}>{t(failed ? 'Could not load this page.' : 'Loading…')}</Hint>{failed && again}</View>
  return <>
    {failed && <View><Hint error>{t('This list could not be updated.')}</Hint>{again}</View>}
    {manager.groups().map(({ reach, title, rows }) => <View key={reach} style={{ gap: 8 }}><Text accessibilityRole="header" style={styles.heading}>{t(title)}</Text>
      {rows.map(row => <Row key={permissionKey(row)} row={row} all={permissions} manager={manager} busy={busy.includes(permissionKey(row))} failed={problem === permissionKey(row)} />)}</View>)}
    <View style={{ gap: 8 }}><Text accessibilityRole="header" style={styles.heading}>{t('Answering a request')}</Text>
      <Panel style={styles.panel}><Toggle label="Typing yes is enough" checked={typedYes === true} disabled={busy.includes('typedYes')} onChange={manager.typedYes} />
        <Text style={s.meta}>{t('A “yes” that you type then allows the request, if it is the only one that waits in that chat.')}</Text>
        {problem === 'typedYes' && <Hint error>{t('Could not save the change. Try again.')}</Hint>}</Panel></View>
    <Hint>{t('Not on this list: buttons that Kami presses on websites, and files on its own computer, which you set in each chat.')}</Hint>
  </>
}

function Row({ row, all, manager, busy, failed }: { row: Permission; all: Permission[]; manager: PermissionsManager; busy: boolean; failed: boolean }) {
  const { t, language } = useLocale(), [ending, setEnding] = useState(false), Icon = { server: Plug, app: AppWindow, site: Globe, person: User, task: CalendarClock, account: Plug }[row.kind]
  return <Panel style={styles.panel}><View style={[s.row, { alignItems: 'flex-start', gap: 12 }]}><View style={styles.icon}>{row.kind === 'account' ? <Logo id={row.service ?? ''} /> : <Icon size={21} color={muted} />}</View>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}><Text style={x.title}>{row.title}</Text>
      {permissionWords(row, all, t, language).map(line => <Text key={line} style={s.meta}>{line}</Text>)}
      {row.shell && <Text style={s.meta}>{t('Command-line tools get its token too')}</Text>}</View></View>
    {row.kind === 'account' && !!row.access && <Choice label={t('Access to {name}', { name: row.title })} options={accessOptions} value={row.access} disabled={busy} onChange={access => { if (access !== row.access) void manager.access(row, access) }} />}
    {row.kind === 'app' && !!row.grants && grantSwitches(row.grants).map(({ field, label }) => <Toggle key={field} label={label} checked={row.grants![field]} disabled={busy} onChange={on => void manager.grant(row, field, on)} />)}
    {row.kind === 'site' && <Toggle label="Change things there without asking" checked={row.reach === 'free'} disabled={busy} onChange={on => void manager.site(row, on)} />}
    {row.kind === 'person' && (ending ? <View style={{ gap: 8 }}><Hint>{t('This ends at once. What waits for this person’s approval then waits for you.')}</Hint>
      <View style={[s.row, { flexWrap: 'wrap' }]}><Button label={t('End')} dangerTone disabled={busy} onPress={() => void manager.end(row)} /><Button label={t('Cancel')} onPress={() => setEnding(false)} /></View></View>
      : <View style={{ alignItems: 'flex-start' }}><Button label={t('End')} accessibilityLabel={t('End') + ': ' + row.title} onPress={() => setEnding(true)} /></View>)}
    {row.kind === 'task' && <View style={{ alignItems: 'flex-start' }}><Button label={t('End')} accessibilityLabel={t('End') + ': ' + row.title} disabled={busy} onPress={() => void manager.end(row)} /></View>}
    {failed && <Hint error>{t('Could not save the change. Try again.')}</Hint>}
  </Panel>
}
const styles = StyleSheet.create({ heading: { fontSize: 17, fontWeight: '600', color: x.title.color }, panel: { gap: 8, padding: 14 }, icon: { width: 28, minHeight: 24, alignItems: 'center', justifyContent: 'center' } })
