import { useState } from 'react'
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import Markdown from 'react-native-markdown-display'
import { KeyRound, MoreHorizontal } from 'lucide-react-native'
import { firstLine, setup } from '../../../frontend/src/connections/market'
import { Card } from '../connections/shared'
import { useLocale } from '../locale'
import { accent, Button, edge, Hint, IconButton, muted, s, Sheet, SheetScroll } from '../ui'
import { installPackage, loadPlugins, removePackage, setPluginEnabled, updatePackage, type CatalogEntry } from './api'
import type { usePluginAuthorizations } from './Authorizations'
import { PluginIcon } from './PluginIcon'
import { PluginTutorial } from './PluginTutorial'
import { confirmChange, Fact, Feedback, Fold, State, TextAction, Toggle, useManagement, x, type ScreenProps } from './shared'

/** The plugins of the page Connectors. `touched` is the package that was changed last, whose card shows what came of it. */
export function usePlugins(props: ScreenProps) {
  const managed = useManagement(props, loadPlugins), [touched, setTouched] = useState<string>()
  return { ...managed, touched, act: (name: string, label: string, work: () => Promise<unknown>, success?: string) => { setTouched(name); return managed.run(label + ':' + name, work, success) } }
}

export function InstallButton({ name, busy, onPress }: { name: string; busy: boolean; onPress: () => void }) {
  const { t } = useLocale()
  return <Pressable accessibilityRole="button" accessibilityLabel={t('Install {name}', { name })} disabled={busy} onPress={onPress}
    style={({ pressed }) => [p.install, pressed && s.pressed, busy && s.disabled]}><Text style={x.actionText}>{t('Install')}</Text></Pressable>
}

/** One plugin in the list. Without `entry` it is installed, but no longer in the catalogue or the catalogue cannot be read. */
export function PluginCard({ api, plugins, name, entry, open, onToggle, accounts, onAccounts }: { api: ScreenProps['api']; plugins: ReturnType<typeof usePlugins>; name: string; entry?: CatalogEntry; open: boolean; onToggle: (open: boolean) => void; accounts: ReturnType<typeof usePluginAuthorizations>; onAccounts: () => void }) {
  const { t, language } = useLocale(), [menu, setMenu] = useState(false)
  const view = plugins.view!, saved = view.settings.packages[name], info = view.status.packages.find(item => item.name === name), actual = view.status.instances.find(item => item.package === name)
  const title = entry?.name ?? info?.title ?? name, busy = !!plugins.busy, preparing = ['installing', 'loading'].includes(actual?.state ?? '')
  const installing = plugins.busy === 'install:' + name || actual?.state === 'installing', on = saved?.enabled && actual?.state === 'ready'
  const guide = entry && setup(entry, language)
  const update = () => { if (entry) void plugins.act(name, 'install', () => updatePackage(api, name, entry.pluginId), 'Plugin updated.') }
  const uninstall = async () => {
    if (await confirmChange('Uninstall this package? Its credentials and workspace files will stay on disk.', t) && await plugins.act(name, 'remove', () => removePackage(api, name), 'Plugin uninstalled.')) onToggle(false)
  }
  return <>
    <Card title={title} tag={entry ? t('Plugin by {name}', { name: entry.maintainer }) : t('Plugin')} text={entry ? firstLine(entry, language) : info?.description || name} icon={<PluginIcon api={api} icon={entry?.icon} />} open={open} onToggle={() => onToggle(!open)}
      action={installing ? <ActivityIndicator accessibilityLabel={t('Installing…')} style={{ width: 44 }} color={accent} />
        : saved ? <IconButton label={t('More options') + ': ' + title} disabled={busy || preparing} onPress={() => setMenu(true)}><MoreHorizontal size={20} color={muted} /></IconButton>
        : <InstallButton name={title} busy={busy} onPress={() => { if (!entry) return; onToggle(true); void plugins.act(name, 'install', () => installPackage(api, entry.pluginId), 'Plugin installed.') }} />}
      below={<>
        {saved && !installing && <View style={[s.row, { gap: 12 }]}><State value={actual?.state ?? (saved.enabled ? 'unavailable' : 'disabled')} />{info?.availableVersion && <Text style={s.caption}>{t('Update available')}</Text>}</View>}
        {plugins.touched === name && <Feedback error={plugins.error} notice={plugins.notice} />}
        {!installing && <Hint error>{actual?.error || saved && view.status.error}</Hint>}
      </>}>
      {info?.availableVersion && entry && <Button label={t('Update plugin') + ' · ' + info.availableVersion} busy={busy || preparing} onPress={update} />}
      {saved && <Toggle label="Enable plugin" checked={on} disabled={busy || preparing} onChange={enabled => { void plugins.act(name, 'settings', () => setPluginEnabled(api, name, enabled)) }} />}
      {(accounts.entries.length > 0 || accounts.mcp.servers.length > 0) && <Button label={t('Accounts and authorization')} disabled={busy || view.status.runtime !== 'running'} onPress={onAccounts}><KeyRound size={18} color={accent} /></Button>}
      <Hint error>{accounts.state.error || accounts.mcp.error ? t(accounts.state.error || accounts.mcp.error) : undefined}</Hint>
      {!!guide && <Fold label="Connection setup"><Markdown style={{ body: { fontSize: 14, lineHeight: 23, color: muted }, link: { color: accent }, paragraph: { marginTop: 10, marginBottom: 6 } }} onLinkPress={url => { if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => {}); return false }}>{guide}</Markdown></Fold>}
      {entry && <PluginTutorial api={api} tutorials={entry.tutorials} />}
      {entry && <View style={{ gap: 6 }}><Fact label="Version" value={info?.present ? info.version : entry.version} /><Fact label="Maintainer" value={entry.maintainer} /><Fact label="License" value={entry.license} /></View>}
    </Card>
    {menu && <Sheet title={title} onClose={() => setMenu(false)} raised={18}>{afterClose => <SheetScroll>
      {info?.availableVersion && <TextAction label="Update plugin" onPress={() => afterClose(update)} />}
      <TextAction label="Uninstall" destructive onPress={() => afterClose(() => { void uninstall() })} />
    </SheetScroll>}</Sheet>}
  </>
}
const p = StyleSheet.create({ install: { minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: edge, alignItems: 'center', justifyContent: 'center' } })
