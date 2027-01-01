import { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { MoreHorizontal, Search } from 'lucide-react-native'
import { accessLabels, connectionCalls, methodLabels, type Connection, type ConnectionAccess, type ConnectionField, type ConnectionInput, type ConnectionMethod, type ConnectionService, type Connections as Data } from '../../../frontend/src/api/connectionCalls'
import type { TranscriptCache } from '../../../frontend/src/chat/transcriptCache'
import { permissionHints, accountName, toggled } from '../../../frontend/src/connections/permissions'
import { permissionText } from '../../../frontend/src/connections/permissionText'
import { publishText } from '../../../frontend/src/connections/publishText'
import { acts, matches, offers, origin, search, uninstallWarning } from '../../../frontend/src/connections/market'
import { offered } from '../../../frontend/src/extensions/catalog'
import { authorizationURL, useAuthorization } from '../../../frontend/src/extensions/useAuthorization'
import type { Controller } from '../api'
import { authorizationAPI, mcpAuthorizationAPI } from '../extensions/api'
import { AuthorizationProgress, Authorizations, usePluginAuthorizations } from '../extensions/Authorizations'
import { Choice } from '../extensions/Choice'
import { InstallButton, PluginCard, usePlugins } from '../extensions/PluginCard'
import { confirmChange, Fold, TextAction, Toggle, Toolbar } from '../extensions/shared'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { Button, Field, fieldLook, Hint, IconButton, ink, muted, s, Sheet, SheetScroll } from '../ui'
import { Programs } from './Programs'
import { Publish } from './Publish'
import { Card, Link, Remove, sender, SetupGuide, Steps, Trust, useChange, usePolled } from './shared'

type Calls = ReturnType<typeof connectionCalls>
const accessOptions = (Object.keys(accessLabels) as ConnectionAccess[]).map(value => ({ value, label: accessLabels[value] }))

/** The page Connectors: everything that connects Kami to something else, built in or a plugin. */
export function Connections({ api, cache, onClose }: { api: Controller; cache: TranscriptCache; onClose: () => void }) {
  const { t, language } = useLocale(), calls = useMemo(() => connectionCalls(sender(api)), [api])
  const { data, failed, reload } = usePolled(useCallback((signal: AbortSignal) => calls.list(signal), [calls]), useMemo(() => api.kept.kept<Data>('connections'), [api]))
  const authorization = useAuthorization(useMemo(() => authorizationAPI(api), [api]), cache)
  const [open, setOpen] = useState<string>(), signedIn = authorization.attempt?.status === 'authorized'
  useEffect(() => { if (signedIn) reload() }, [signedIn, reload])
  const toggle = (id: string) => setOpen(open === id ? undefined : id)
  // An unfinished sign-in is continued, because only one can run for each account.
  const signIn = (connection: Connection) => {
    const entry = authorization.entries.find(entry => entry.key === 'connector/' + connection.id)
    void (entry?.inFlight && entry.attemptId ? authorization.open(entry.attemptId) : authorization.start('connector/' + connection.id, 'browser'))
  }
  const installing = useChange(reload)
  const [query, setQuery] = useState(''), [accountsOpen, setAccountsOpen] = useState(false)
  const plugins = usePlugins({ api, cache }), view = plugins.view, instance = view?.status.instances.find(row => row.package === open)
  const accounts = usePluginAuthorizations({ api, cache }, instance?.state === 'ready' && view?.settings.packages[instance.package]?.enabled ? [instance.id] : [])
  const leaveAccounts = () => { if (accounts.state.attempt) accounts.state.close(); else if (accounts.mcp.attempt) accounts.mcp.close(); else setAccountsOpen(false) }
  const packages = view?.settings.packages ?? {}, catalog = view ? offered(view.catalog, packages) : []
  const entryOf = (name: string) => catalog.find(entry => entry.package === name)
  const connected = data?.connections.filter(connection => matches(query, connection.name, connection.account) || search(offers(data.services.filter(service => service.id === connection.service), []), query, language, t).length > 0) ?? []
  const installed = Object.keys(packages).sort().filter(name => { const entry = entryOf(name); return entry ? search(offers([], [entry]), query, language, t).length > 0 : matches(query, name) })
  const found = search(offers(data?.services ?? [], catalog.filter(entry => !(entry.package in packages))), query, language, t)
  const plugin = (name: string) => <PluginCard key={name} api={api} plugins={plugins} name={name} entry={entryOf(name)} open={open === name} onToggle={shown => setOpen(shown ? name : undefined)} accounts={accounts} onAccounts={() => setAccountsOpen(true)} />
  return <Sheet title={t('Connectors')} onClose={onClose} onBack={authorization.attempt ? authorization.close : accountsOpen ? leaveAccounts : undefined}>
    {authorization.attempt ? <SheetScroll><Toolbar title={authorization.attempt.label} onBack={authorization.close} /><AuthorizationProgress state={authorization} connection /><Hint error>{authorization.error ? t(authorization.error) : undefined}</Hint></SheetScroll>
      : accountsOpen ? <SheetScroll><Authorizations connections={accounts} onBack={leaveAccounts} /></SheetScroll>
      : <SheetScroll>
        <Hint>{t('Connect your accounts, or install a plugin for more. Kami keeps a private copy of the accounts you connect so it can search them, and uses each one only as you allow here.')}</Hint>
        <View style={c.search}><Search size={18} color={muted} />
          <TextInput value={query} onChangeText={setQuery} placeholder={t('Search connectors')} accessibilityLabel={t('Search connectors')} placeholderTextColor={muted} autoCorrect={false} autoCapitalize="none" returnKeyType="search" clearButtonMode="while-editing" style={c.query} /></View>
        <Hint error>{failed ? t('Could not load connections.') : authorization.error ? t(authorization.error) : !view && plugins.error ? t(plugins.error) : undefined}</Hint>
        <Hint error>{installing.error}</Hint>
        {view?.catalogError && <View><Hint error>{t('The list of plugins could not be loaded.')}</Hint><TextAction label="Retry" onPress={plugins.refresh} /></View>}
        {!data && !failed && <Hint>{t('Loading connections…')}</Hint>}
        {/* The plugins are there even when the accounts cannot be read. */}
        {(data || failed) && <>
          {connected.map(connection => <Account key={connection.id} api={api} calls={calls} data={data!} connection={connection} open={open === connection.id} onToggle={() => toggle(connection.id)} reload={reload} signingIn={authorization.busy} onSignIn={() => signIn(connection)} />)}
          {installed.map(plugin)}
          <Text accessibilityRole="header" style={[s.body, { fontWeight: '600', marginTop: 10 }]}>{t('Add a connector')}</Text>
          {data && !found.length && <Hint>{t('Nothing here fits your search. A service that has an MCP server can still be connected.')}</Hint>}
          {found.map(offer => offer.kind === 'plugin' ? plugin(offer.plugin.package) : <Card key={offer.id} title={t(offer.service.name)} tag={origin(offer.service, t)}
            action={offer.service.plugin && <PluginAction api={api} calls={calls} service={offer.service} name={t(offer.service.name)} busy={installing.busy} onUninstall={() => { setOpen(undefined); void installing.change(() => calls.uninstall(offer.id)) }}
              onInstall={offer.service.installed ? undefined : () => { setOpen('add/' + offer.id); void installing.change(() => calls.install(offer.id)) }} />} text={t(offer.service.about)} icon={<Logo id={offer.id} />} open={open === 'add/' + offer.id} onToggle={() => toggle('add/' + offer.id)}>
            <AddService calls={calls} service={offer.service} reload={reload} onAdded={connection => { setOpen(connection.method === 'signin' ? connection.id : undefined); if (connection.method === 'app') signIn(connection) }} />
          </Card>)}
          {data && (!found.length || matches(query, 'MCP server', t('MCP server'))) && <Card title={t('MCP server')} tag={t('Built in')} text={t('Any other service that has an MCP server')} icon={<Logo id="mcp" />} open={open === 'add/custom'} onToggle={() => toggle('add/custom')}><AddServer calls={calls} reload={reload} onAdded={connection => setOpen(connection.id)} /></Card>}
          <Programs api={api} query={query} onConnect={service => { setQuery(data?.services.find(one => one.id === service)?.name ?? ''); setOpen('add/' + service) }} />
        </>}
      </SheetScroll>}
  </Sheet>
}
const c = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46, paddingHorizontal: 14, borderRadius: 16, ...fieldLook },
  query: { flex: 1, minHeight: 46, paddingVertical: 0, color: ink, fontSize: 16 },
})

function Account({ api, calls, data, connection, open, onToggle, reload, signingIn, onSignIn }: { api: Controller; calls: Calls; data: Data; connection: Connection; open: boolean; onToggle: () => void; reload: () => void; signingIn: boolean; onSignIn: () => void }) {
  const { t, language } = useLocale(), { busy, error, change } = useChange(reload)
  const service = data.services.find(service => service.id === connection.service)
  const [values, setValues] = useState<Record<string, string>>({}), [link, setLink] = useState<string>()
  const unfinished = connection.status === 'signin' && connection.method === 'app'
  const guide = service && connection.method !== 'signin' && (!!service.steps?.length || !!service.help) && <SetupGuide open={connection.status === 'signin' && (connection.method === 'token' || !connection.account)}>
    <SetupSteps service={service} app={connection.method === 'app'} /></SetupGuide>
  const update = (input: ConnectionInput) => change(() => calls.update(connection.id, input))
  const number = (value: number) => new Intl.NumberFormat(language).format(value), items = connection.indexed?.reduce((sum, row) => sum + row.items, 0) ?? 0
  const status = connection.status === 'signin' ? t('Sign-in needed') : connection.status === 'failed' ? t('Needs attention') : connection.status === 'connecting' ? t('Connecting…')
    : connection.syncing ? t('Reading your account…') : connection.method === 'signin' ? t('Connected') + ' · ' + t('{count} tools', { count: number(connection.tools ?? 0) })
    : connection.index.length ? t('Connected') + ' · ' + t('{count} items searchable', { count: number(items) }) : t('Connected')
  useEffect(() => { if (connection.status === 'connected') setLink(undefined) }, [connection.status])
  const browse = () => change(async () => { setLink(authorizationURL((await mcpAuthorizationAPI(api).start(connection.id)).url)) })
  const until = connection.until && connection.status === 'connected' && t('Works until {date}', { date: new Date(connection.until).toLocaleDateString(language, { dateStyle: 'medium' }) })
  return <Card title={connection.name} tag={origin(service, t)} action={service?.plugin && <PluginAction api={api} calls={calls} service={service} name={connection.name} busy={busy} onUninstall={() => { void change(() => calls.uninstall(service.id)) }} />} text={[connection.account, status, until].filter(Boolean).join(' · ')} icon={<Logo id={connection.service === 'custom' ? 'mcp' : connection.service} />} open={open} onToggle={onToggle} below={<>
    <Hint error>{error || (connection.error ? connection.error === 'Sign in again to allow what you chose.' ? permissionText(language, connection.error) : t(connection.error) : undefined)}</Hint>
    {connection.status === 'signin' && connection.method !== 'token' && !link && <Button label={t('Sign in')} busy={busy || signingIn} onPress={connection.method === 'app' ? onSignIn : () => { void browse() }} />}
    {link && <Link label="Continue in browser" url={link} />}
    {unfinished && guide}
  </>}>
    {service?.readOnly ? <ReadOnlyNote /> : <Choice label="What Kami may do" value={connection.access} options={accessOptions} disabled={busy} onChange={access => { void update({ access }) }} />}
    {!!connection.permissions?.length && <View><Text style={s.caption}>{permissionText(language, 'What Kami may use')}</Text>{connection.permissions.map(part => {
      const parts = toggled(connection.permissions!, part.id)
      return <View key={part.id}><Toggle label={part.name} checked={part.chosen} disabled={busy || !parts} onChange={() => { if (parts) void update({ parts }) }} />
        {part.missing && connection.status !== 'signin' && <View style={[s.row, { flexWrap: 'wrap' }]}><Text style={[s.meta, { flex: 1 }]}>{permissionText(language, part.allowed ? '{service} allows only reading here so far.' : '{service} has not allowed this yet.', { service: accountName(connection.service) ?? connection.name })}</Text>
          <TextAction label={permissionText(language, 'Allow')} disabled={busy || signingIn} onPress={onSignIn} /></View>}</View>
    })}</View>}
    {connection.method !== 'signin' && !!service?.sources?.length && <View><Text style={s.caption}>{t('Keep searchable')}</Text>{service.sources.filter(source => connection.permissions?.find(part => part.id === source.id)?.chosen ?? true).map(source => {
      const row = connection.indexed?.find(row => row.source === source.id), on = connection.index.includes(source.id)
      return <View key={source.id}><Toggle label={source.name} checked={on} disabled={busy} onChange={() => { void update({ index: on ? connection.index.filter(id => id !== source.id) : [...connection.index, source.id] }) }} />
        {on && <Text style={s.meta}>{row?.error ? row.error : row?.at ? t('{count} items, updated {time}', { count: number(row.items), time: new Date(row.at).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('Waiting to be read')}</Text>}</View>
    })}</View>}
    {connection.method === 'token' && !service?.readOnly && <View><Toggle label="Share with command-line tools" checked={connection.shell} disabled={busy} onChange={shell => { void update({ shell }) }} /><Text style={s.meta}>{t('Gives the token to commands Kami runs, so skills made for OpenClaw or Hermes work. Commands can then use it without asking you.')}</Text></View>}
    {!unfinished && guide}
    {service && connection.method !== 'signin' && <Fold label="Replace the credentials">
      <Fields fields={(service.fields ?? []).map(field => field.secret ? { ...field, placeholder: t('Leave blank to keep the saved key') } : { ...field, default: connection.values?.[field.id] || field.default })} values={values} onChange={setValues} />
      <Button label={t('Save')} busy={busy} disabled={!Object.values(values).some(value => value.trim())} onPress={() => { void update({ values }).then(saved => { if (saved) setValues({}) }) }} />
    </Fold>}
    {!!service?.actions?.length && <View><Text style={s.caption}>{t('What Kami can do there')}</Text><Text style={s.meta}>{service.actions.map(action => action.name).join(', ')}</Text></View>}
    <Trust lines={service?.plugin?.trust} />
    {connection.method !== 'signin' && connection.index.length > 0 && <TextAction label="Update now" disabled={busy || connection.syncing} onPress={() => { void change(() => calls.sync(connection.id)) }} />}
    {connection.method === 'app' && connection.status !== 'signin' && <TextAction label="Sign in again" disabled={signingIn} onPress={onSignIn} />}
    <Remove busy={busy} warning="This deletes the sign-in and the searchable copy from Kami. Nothing changes in the account itself." onRemove={() => { void change(() => calls.remove(connection.id)) }} />
  </Card>
}

/** Beside a service from a plugin: Install, and afterwards the three dots to uninstall it. */
function PluginAction({ api, calls, service, name, busy, onInstall, onUninstall }: { api: Controller; calls: Calls; service: ConnectionService; name: string; busy: boolean; onInstall?: () => void; onUninstall: () => void }) {
  const { t, language } = useLocale(), [menu, setMenu] = useState(false), [publishing, setPublishing] = useState(false)
  const uninstall = async () => { if (await confirmChange(uninstallWarning, t)) onUninstall() }
  return <>
    {onInstall ? <InstallButton name={name} busy={busy} onPress={onInstall} />
      : <IconButton label={t('More options') + ': ' + name} disabled={busy} onPress={() => setMenu(true)}><MoreHorizontal size={20} color={muted} /></IconButton>}
    {menu && <Sheet title={name} onClose={() => setMenu(false)} raised={18}>{afterClose => <SheetScroll>{service.plugin?.own && <TextAction label={publishText(language, 'publish')} onPress={() => afterClose(() => setPublishing(true))} />}<TextAction label="Uninstall" destructive onPress={() => afterClose(() => { void uninstall() })} /></SheetScroll>}</Sheet>}
    {publishing && <Publish api={api} calls={calls} id={service.id} name={name} onClose={() => setPublishing(false)} />}
  </>
}

/** How to make the key or application at the service, with the address that it asks for. */
function SetupSteps({ service, app }: { service: ConnectionService; app: boolean }) {
  const { t } = useLocale()
  return <>
    <Steps steps={service.steps ?? []} help={service.help} />
    {app && !!service.redirect && <Text selectable style={s.meta}>{t('Redirect address')}: {service.redirect}</Text>}
    {service.id === 'spotify' && <Hint>{t('Spotify uses PKCE; only your client ID is needed.')}</Hint>}
  </>
}

function ReadOnlyNote() {
  const { t } = useLocale()
  return <Hint>{t('Kami can only read this mail. It cannot send, change or delete any.')}</Hint>
}

function Fields({ fields, values, onChange }: { fields: ConnectionField[]; values: Record<string, string>; onChange: (values: Record<string, string>) => void }) {
  const { t } = useLocale()
  return <>{fields.map(field => <Field key={field.id} label={t(field.label)} placeholder={field.placeholder} secureTextEntry={field.secret} autoCorrect={false} maxLength={8192} value={values[field.id] ?? (field.secret ? '' : field.default ?? '')} onChangeText={value => onChange({ ...values, [field.id]: value })} />)}</>
}

function AddService({ calls, service, reload, onAdded }: { calls: Calls; service: ConnectionService; reload: () => void; onAdded: (connection: Connection) => void }) {
  const { t, language } = useLocale(), { busy, error, change } = useChange(reload)
  // A key gives search. The browser sign-in needs no setup but only live tools.
  const [method, setMethod] = useState<ConnectionMethod>(service.methods[service.methods.length - 1])
  const [values, setValues] = useState<Record<string, string>>({}), [access, setAccess] = useState<ConnectionAccess>(acts(service) ? 'ask' : 'read')
  const [parts, setParts] = useState((service.permissions ?? []).slice(0, 1).map(part => part.id))
  const missing = method !== 'signin' && (service.fields ?? []).some(field => !field.optional && !field.default && !values[field.id]?.trim())
  return <>
    {service.methods.length > 1 && <><Choice label="How to connect" value={method} options={[...service.methods].reverse().map(value => ({ value, label: methodLabels[value] }))} disabled={busy} onChange={setMethod} />
      <Hint>{t(method === 'signin' ? 'No setup, but Kami cannot search a copy of your account.' : 'Kami can also search everything in the account.')}</Hint></>}
    {method !== 'signin' && <>
      <SetupSteps service={service} app={method === 'app'} />
      <Trust lines={service.plugin?.trust} />
      <Fields fields={service.fields ?? []} values={values} onChange={setValues} />
      {!!service.permissions?.length && <View><Text style={s.caption}>{permissionText(language, 'What Kami may use')}</Text>{service.permissions.map(part => <View key={part.id}>
        <Toggle label={part.name} checked={parts.includes(part.id)} disabled={busy} onChange={on => setParts(on ? [...parts, part.id] : parts.filter(id => id !== part.id))} /><Text style={s.meta}>{permissionText(language, permissionHints[part.id])}</Text></View>)}</View>}
      {service.readOnly ? <ReadOnlyNote /> : <Choice label="What Kami may do" value={access} options={accessOptions} disabled={busy} onChange={setAccess} />}
    </>}
    <Hint error>{error}</Hint>
    <Button primary label={t(busy ? 'Connecting…' : 'Connect')} busy={busy} disabled={missing || !!service.permissions?.length && !parts.length} onPress={() => { void change(async () => onAdded(await calls.add(method === 'signin' ? { service: service.id, method } : { service: service.id, method, values, ...(!service.readOnly && { access }), ...(service.permissions?.length && { parts }) }))) }} />
  </>
}

function AddServer({ calls, reload, onAdded }: { calls: Calls; reload: () => void; onAdded: (connection: Connection) => void }) {
  const { t } = useLocale(), { busy, error, change } = useChange(reload)
  const [name, setName] = useState(''), [url, setURL] = useState(''), [token, setToken] = useState('')
  return <>
    <Field label={t('Name')} value={name} maxLength={60} onChangeText={setName} />
    <Field label={t('Server address')} value={url} maxLength={2048} keyboardType="url" autoCorrect={false} placeholder="https://example.com/mcp" onChangeText={setURL} />
    <Field label={t('Access token')} value={token} maxLength={8192} secureTextEntry onChangeText={setToken} />
    <Hint>{t('Leave empty if the server asks you to sign in or needs no account.')}</Hint><Hint error>{error}</Hint>
    <Button primary label={t(busy ? 'Connecting…' : 'Connect')} busy={busy} disabled={!name.trim() || !url.trim()} onPress={() => { void change(async () => onAdded(await calls.add({ service: 'custom', name, url, values: token.trim() ? { token } : {} }))) }} />
  </>
}
