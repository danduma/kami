import { useEffect, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { useAppCache } from '../../../frontend/src/apps/cacheContext'
import { appGrants, saveAppGrants, listAppConnectors, appGrantsCopy, sharedNames, sharedWith, type AppGrants, type AppGrantsView, type ConnectorSummary } from '../../../frontend/src/apps/grants'
import { appLinks, appLinksCopy, removeAppLink, saveAppLink, type AppLink, type AppLinks } from '../../../frontend/src/apps/links'
import { ShieldCheck } from 'lucide-react-native'
import { useLocale } from '../locale'
import { MenuRow } from './AppHistory'
import { Hint, s, Switch } from '../ui'

export function AppPermissions({ id, market }: { id: string; market?: boolean }) {
  const cache = useAppCache(), { language } = useLocale(), copy = appGrantsCopy(language), linkCopy = appLinksCopy(language)
  const [links, setLinks] = useState<AppLinks>()
  const [open, setOpen] = useState(false), [view, setView] = useState<AppGrantsView>()
  const [connectors, setConnectors] = useState<ConnectorSummary[]>([]), [origin, setOrigin] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(false)
  useEffect(() => {
    if (!open) return
    let live = true
    setView(undefined); setLinks(undefined); setError(false)
    void Promise.all([appLinks(cache.request, id), market ? appGrants(cache.request, id) : undefined, market ? listAppConnectors(cache.request) : []]).then(([connected, value, connections]) => {
      if (live) { setLinks(connected); setView(value); setConnectors(connections) }
    }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [open, cache, id, market])
  async function save(changes: Partial<AppGrants>): Promise<boolean> {
    if (!view || busy) return false
    setBusy(true); setError(false)
    try { setView(await saveAppGrants(cache.request, id, { ...view, ...changes })); return true }
    catch { setError(true); return false }
    finally { setBusy(false) }
  }
  async function changeLink(run: Promise<void>) {
    setBusy(true); setError(false)
    try { await run; setLinks(await appLinks(cache.request, id)) } catch { setError(true) } finally { setBusy(false) }
  }
  function linkRows(title: string, list: AppLink[], name: (link: AppLink) => string) {
    return !!list.length && <>
      <Text style={[s.body, { fontWeight: '500' }]}>{title}</Text>
      {list.map(link => <View key={link.app + link.name}>
        {link.gone ? <Text style={s.body}>{name(link)}</Text> : toggle(name(link), link.on, on => { void changeLink(saveAppLink(cache.request, { ...link, on })) })}
        <Hint>{link.gone ? linkCopy.gone : link.collections.join(', ')}</Hint>
        {!link.gone && link.on && toggle(linkCopy.write, link.write, write => { void changeLink(saveAppLink(cache.request, { ...link, write })) })}
        {button(copy.remove, () => { void changeLink(removeAppLink(cache.request, link)) }, false, copy.remove + ': ' + name(link))}
      </View>)}
    </>
  }
  function toggle(label: string, value: boolean, change: (value: boolean) => void, disabled = false) {
    return <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={[s.body, { flex: 1 }]}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} disabled={busy || disabled} onValueChange={change} />
    </View>
  }
  function button(label: string, onPress: () => void, disabled = false, accessibilityLabel = label) {
    return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} disabled={busy || disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: 'center', opacity: busy || disabled ? .5 : 1 }}>
      <Text style={{ color: '#315eae' }}>{label}</Text>
    </Pressable>
  }
  return <View>
    <MenuRow label={copy.title} icon={ShieldCheck} disabled={busy} expanded={open} onPress={() => setOpen(value => !value)} />
    {open && <View style={{ padding: 14, gap: 12 }}>
      {!links && !error && <Hint>{copy.loading}</Hint>}
      {links && <>
        {linkRows(linkCopy.uses, links.uses, link => link.targetTitle)}
        {linkRows(linkCopy.usedBy, links.usedBy, link => link.appTitle)}
        {!links.uses.length && !links.usedBy.length && <Hint>{linkCopy.none}</Hint>}
      </>}
      {view && <>
        {toggle(copy.allowAsk, view.allowAsk, value => { void save({ allowAsk: value }) })}
        {toggle(copy.allowJobs, view.allowJobs, value => { void save({ allowJobs: value }) })}
        {!view.hasJobs && <Hint>{copy.noJobs}</Hint>}
        <Text style={[s.body, { fontWeight: '500' }]}>{copy.network}</Text>
        {!!view.declaredNetwork.length && <>
          <Hint>{copy.declaredNetwork}</Hint>
          {view.declaredNetwork.map(address => <Text key={address} selectable style={s.body}>{address}</Text>)}
        </>}
        <Hint>{copy.addedNetwork}</Hint>
        {view.networkOrigins.map(address => <View key={address} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text selectable style={[s.body, { flex: 1 }]}>{address}</Text>
          {button(copy.remove, () => { void save({ networkOrigins: view.networkOrigins.filter(value => value !== address) }) }, false, copy.remove + ': ' + address)}
        </View>)}
        <TextInput accessibilityLabel={copy.addedNetwork} placeholder={copy.originPlaceholder} value={origin} onChangeText={setOrigin} editable={!busy} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={s.field} />
        {button(copy.add, () => { void save({ networkOrigins: [...view.networkOrigins, origin.trim()] }).then(saved => { if (saved) setOrigin('') }) }, !origin.trim())}
        <Text style={[s.body, { fontWeight: '500' }]}>{copy.connections}</Text>
        {connectors.map(connection => <View key={connection.id}>
          {toggle(connection.name, view.connections.includes(connection.id), value => { void save({ connections: value ? [...view.connections, connection.id] : view.connections.filter(id => id !== connection.id) }) })}
          <Hint>{[connection.service, connection.account].filter(Boolean).join(' · ')}</Hint>
        </View>)}
        {!connectors.length && <Hint>{copy.noConnections}</Hint>}
        {toggle(copy.allowConnectionWrites, view.allowConnectionWrites, value => { void save({ allowConnectionWrites: value }) }, !view.connections.length)}
        {!!Object.keys(view.declaredShared ?? {}).length && <Text style={[s.body, { fontWeight: '500' }]}>{copy.shared}</Text>}
        {Object.entries(view.declaredShared ?? {}).map(([name, needs]) => <View key={name}>
          {toggle(name, !!view.shared?.[name], on => { void save({ shared: sharedWith(view, name, on) }) })}
          <Hint>{sharedNames(needs.read, needs.write)}</Hint>
          {!!needs.write?.length && <Hint>{copy.mayChange + ': ' + needs.write.join(', ')}</Hint>}
        </View>)}
      </>}
      {error && <View accessibilityRole="alert"><Hint error>{copy.failed}</Hint></View>}
    </View>}
  </View>
}
