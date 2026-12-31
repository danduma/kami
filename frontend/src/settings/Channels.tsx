import { useCallback, useEffect, useMemo, useState } from 'react'
import { RowsSkeleton } from '../layout/Skeleton'
import { ExternalLink } from 'lucide-react'
import { accountGrant, channelsAPI, connectionsAPI, memoryGrant, pairing, replyLabels, ruleText, type Channel, type ChannelConnection, type ChannelMessage, type ChannelRule, type Channels as Data, type ChannelService, type Openable } from '../api/connections'
import { useLocale } from '../locale'
import { Select } from '../layout/Select'
import { RemoveButton, Row, useChange, usePolled } from './Connections'
import { SetupGuide, Steps } from '../connections/PluginFacts'

export function Channels({ userId }: { userId: string }) {
  const { t } = useLocale()
  const load = useCallback(async (signal: AbortSignal) => {
    const [channels, accounts] = await Promise.all([channelsAPI(userId).list(signal), connectionsAPI(userId).list(signal).catch(() => undefined)])
    return { channels, accounts: [...(accounts?.connections ?? []), ...(channels.areas ?? [])] as Openable[] }
  }, [userId])
  const { data, failed, reload } = usePolled(load)
  const [open, setOpen] = useState<string>(), [adding, setAdding] = useState<string>()
  const toggle = (id: string) => setOpen(open === id ? undefined : id)
  return <div className="provider-settings">
    <div className="provider-settings-intro">
      <h2 className="sr-only">{t('Channels')}</h2>
      <p className="model-muted">{t('Let Kami take part in group chats on your behalf. When someone adds it to a group, it asks you privately what you want it to do there. Until you answer, it stays out of the conversation.')}</p>
    </div>
    {failed && <p className="account-error" role="alert">{t('Could not load channels.')}</p>}
    {!data && !failed && <RowsSkeleton rows={4} label="Loading channels…" />}
    {data && <>
      {data.channels.connections.length > 0 && <ul className="provider-list" aria-label={t('Connected bots')}>
        {data.channels.connections.map(connection => <Bot key={connection.id} user={userId} data={data.channels} accounts={data.accounts} connection={connection} open={open} onToggle={toggle} reload={reload} />)}
      </ul>}
      {data.channels.business && <Rules user={userId} rules={data.channels.rules ?? []} reload={reload} />}
      <h3 className="connection-heading">{t('Add a bot')}</h3>
      <ul className="provider-list">
        {data.channels.services.map(service => <li className="provider-row" key={service.id}>
          <Row title={service.name} text={t('Private chat with you, and groups you add it to')} expanded={adding === service.id} label={t('Set up {name}', { name: service.name })} action={t('Set up')} onToggle={() => setAdding(adding === service.id ? undefined : service.id)} />
          {adding === service.id && <AddBot user={userId} service={service} reload={reload} onAdded={() => setAdding(undefined)} />}
        </li>)}
      </ul>
    </>}
  </div>
}

function Rules({ user, rules, reload }: { user: string; rules: ChannelRule[]; reload: () => void }) {
  const { t, language } = useLocale(), { busy, error, change } = useChange(reload)
  return <section aria-labelledby="channel-rules">
    <h3 className="connection-heading" id="channel-rules">{t('Who may do what')}</h3>
    <p className="model-muted">{t('Tell Kami in your own chat, for example: “Bob can fully control accounting.” It asks you to confirm.')}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {rules.length > 0 && <ul className="provider-list">{rules.map(rule => <li className="provider-row" key={rule.id}>
      <p><strong>{rule.sentence}</strong><br /><span className="model-muted">{ruleText(rule, t, language)}</span></p>
      <RemoveButton busy={busy} warning={t('This ends at once. What waits for this person’s approval then waits for you.')} onRemove={() => { void change(() => channelsAPI(user).endRule(rule.id)) }} />
    </li>)}</ul>}
  </section>
}

function AddBot({ user, service, reload, onAdded }: { user: string; service: ChannelService; reload: () => void; onAdded: () => void }) {
  const { t } = useLocale(), { busy, error, change } = useChange(reload), [tokens, setTokens] = useState<Record<string, string>>({})
  return <form className="model-form provider-form" onSubmit={event => {
    event.preventDefault()
    void change(async () => { await channelsAPI(user).add({ service: service.id, tokens }); onAdded() })
  }}><fieldset disabled={busy}>
    <Steps steps={service.steps} help={service.help} />
    <Tokens service={service} tokens={tokens} onChange={setTokens} />
    {error && <p className="account-error" role="alert">{error}</p>}
    <button type="submit" className="account-submit">{t(busy ? 'Connecting…' : 'Connect')}</button>
  </fieldset></form>
}

function Tokens({ service, tokens, onChange }: { service: ChannelService; tokens: Record<string, string>; onChange: (tokens: Record<string, string>) => void }) {
  const { t } = useLocale()
  return <>{service.tokens.map(token => <label key={token.id}>{t(token.label)}<input type="password" required autoComplete="off" maxLength={4096} placeholder={token.placeholder}
    value={tokens[token.id] ?? ''} onChange={event => onChange({ ...tokens, [token.id]: event.target.value.trim() })} /></label>)}</>
}

function Bot({ user, data, accounts, connection, open, onToggle, reload }: { user: string; data: Data; accounts: Openable[]; connection: ChannelConnection; open?: string; onToggle: (id: string) => void; reload: () => void }) {
  const { t } = useLocale(), api = useMemo(() => channelsAPI(user), [user]), { busy, error, change } = useChange(reload)
  const service = data.services.find(service => service.id === connection.service)
  const [persona, setPersona] = useState(connection.persona), [tokens, setTokens] = useState<Record<string, string>>({})
  const update = (input: Parameters<typeof api.updateConnection>[1]) => change(() => api.updateConnection(connection.id, input))
  const status = !connection.enabled ? t('Turned off') : connection.status === 'connected' ? t('Connected') : connection.status === 'error' ? t('Needs attention') : t('Connecting…')
  const name = [service?.name, connection.username].filter(Boolean).join(' ')
  const { command, link } = pairing(connection)
  const unfinished = !connection.ownerId || connection.status === 'error', guide = service && <SetupGuide open={!connection.ownerId}><Steps steps={service.steps} help={service.help} /></SetupGuide>
  return <li className="provider-row">
    <Row title={name} text={<>{status}{connection.ownerName && <> · {t('You are {name}', { name: connection.ownerName })}</>}</>} expanded={open === connection.id} label={t('Edit {name}', { name })} action={t('Edit')} onToggle={() => onToggle(connection.id)} />
    {connection.error && <p className="account-error" role="alert">{t(connection.error)}</p>}
    {connection.warning === 'telegram_privacy_mode' && <p className="model-muted" role="status">{t('In groups, Telegram shows this bot only messages that mention it or reply to it. To change that, write /setprivacy to @BotFather, choose Disable, and add the bot to the group again.')}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    {connection.enabled && !connection.ownerId && connection.pairCode && <div className="channel-pair">
      <p>{t('Show Kami which account is yours. Send the bot this message in a private chat:')} <code className="connection-code">{command}</code></p>
      {link && <p><a className="provider-doc-link" href={link} target="_blank" rel="noreferrer">{t('Open the chat')}<ExternalLink size={13} aria-hidden="true" /></a></p>}
    </div>}
    {unfinished && guide}
    {open === connection.id && <div className="model-form provider-form"><fieldset disabled={busy}>
      <form onSubmit={event => { event.preventDefault(); void update({ persona }) }}>
        <label>{t('How it behaves everywhere')}<textarea rows={3} maxLength={8000} value={persona} placeholder={t('For example: keep answers short and answer in the language of the group.')} onChange={event => setPersona(event.target.value)} /></label>
        {persona !== connection.persona && <div className="model-settings-actions"><button type="submit" className="model-secondary">{t('Save')}</button></div>}
      </form>
      <div className="connection-checks">
        <label><input type="checkbox" checked={connection.enabled} onChange={() => { void update({ enabled: !connection.enabled }) }} /><span>{t('Turned on')}</span></label>
        <label><input type="checkbox" checked={connection.guests} onChange={() => { void update({ guests: !connection.guests }) }} /><span>{t('Other people may write to it privately')}<small>{t('Each person gets a separate chat, which waits for your instructions like a group does.')}</small></span></label>
      </div>
      {!unfinished && guide}
      {service && <details><summary>{t('Replace the credentials')}</summary><form onSubmit={event => { event.preventDefault(); void update({ tokens }).then(saved => { if (saved) setTokens({}) }) }}>
        <Tokens service={service} tokens={tokens} onChange={setTokens} /><button type="submit" className="model-secondary">{t('Save')}</button></form></details>}
      <div className="model-settings-actions">
        {connection.ownerId && <button type="button" className="model-secondary" onClick={() => { void update({ unpair: true }) }}>{t('Pair another account')}</button>}
        <RemoveButton busy={busy} warning={t('This disconnects the bot and deletes its chats, instructions and files from Kami.')} onRemove={() => { void change(() => api.removeConnection(connection.id)) }} />
      </div>
    </fieldset></div>}
    <ul className="channel-list">{data.channels.filter(channel => channel.connectionId === connection.id && !channel.owner).map(channel =>
      <Chat key={channel.id} user={user} channel={channel} business={data.business} accounts={accounts} expanded={open === channel.id} onToggle={() => onToggle(channel.id)} reload={reload} />)}</ul>
  </li>
}

function Chat({ user, channel, business, accounts, expanded, onToggle, reload }: { user: string; channel: Channel; business?: boolean; accounts: Openable[]; expanded: boolean; onToggle: () => void; reload: () => void }) {
  const { t, language } = useLocale(), api = useMemo(() => channelsAPI(user), [user]), { busy, error, change } = useChange(reload)
  const [instructions, setInstructions] = useState(channel.instructions), [touched, setTouched] = useState(false), [messages, setMessages] = useState<ChannelMessage[]>()
  // Kami may save the owner's answer from a chat while this page is open.
  useEffect(() => { if (!touched) setInstructions(channel.instructions) }, [channel.instructions, touched])
  const granted = channel.grants.connectors ?? [], notes = memoryGrant(business)
  const update = (input: Parameters<typeof api.update>[1]) => change(() => api.update(channel.id, input))
  const status = channel.status === 'pending' ? t('Waiting for your instructions') : channel.status === 'muted' ? t('Muted') : t(replyLabels[channel.reply])
  return <li className="provider-row">
    <Row title={channel.name} text={status} expanded={expanded} label={t('Edit {name}', { name: channel.name })} action={t(channel.status === 'pending' ? 'Instruct' : 'Edit')} onToggle={onToggle} />
    {error && <p className="account-error" role="alert">{error}</p>}
    {expanded && <div className="model-form provider-form"><fieldset disabled={busy}>
      <form onSubmit={event => { event.preventDefault(); void update({ instructions }).then(saved => { if (saved) setTouched(false) }) }}>
        <label>{t('What should Kami do here?')}<textarea rows={4} maxLength={8000} value={instructions} placeholder={t('For example: answer questions about the launch, and tell me when someone needs a decision from me.')} onChange={event => { setTouched(true); setInstructions(event.target.value) }} /></label>
        {(touched || channel.status === 'pending') && <div className="model-settings-actions"><button type="submit" className="account-submit" disabled={!instructions.trim()}>{t('Save instructions')}</button></div>}
      </form>
      <Select label={t('Whom it answers')} value={channel.reply} options={(Object.keys(replyLabels) as Channel['reply'][]).map(reply => ({ value: reply, label: t(replyLabels[reply]) }))} onChange={reply => { void update({ reply: reply as Channel['reply'] }) }} />
      <div className="connection-checks" role="group" aria-label={t('What it may use here')}><strong>{t('What it may use here')}</strong>
        <p className="model-muted">{t('Everyone in this chat can get Kami to use and repeat what you turn on.')}</p>
        <label><input type="checkbox" checked={channel.grants.memory} onChange={() => { void update({ grants: { ...channel.grants, memory: !channel.grants.memory } }) }} /><span>{t(notes.label)}<small>{t(notes.help)}</small></span></label>
        <label><input type="checkbox" checked={channel.grants.computer} onChange={() => { void update({ grants: { ...channel.grants, computer: !channel.grants.computer } }) }} /><span>{t('Files and commands on the Host')}<small>{t('Commands can read everything on the Host, including your other data.')}</small></span></label>
        {accounts.map(account => <label key={account.id}><input type="checkbox" checked={granted.includes(account.id)} onChange={() => { void update({ grants: { ...channel.grants, connectors: granted.includes(account.id) ? granted.filter(id => id !== account.id) : [...granted, account.id] } }) }} />
          <span>{account.name}{account.account && ' · ' + account.account}<small>{t(accountGrant(business))}</small></span></label>)}
      </div>
      <details onToggle={event => { if (event.currentTarget.open) void api.messages(channel.id).then(page => setMessages(page.messages ?? []), () => setMessages([])) }}><summary>{t('Recent messages')}</summary>
        {messages && (messages.length ? <ul className="channel-messages">{messages.map(message => <li key={message.seq}><strong>{message.senderName}</strong><time dateTime={message.at}>{new Date(message.at).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' })}</time>{message.text}</li>)}</ul> : <p className="model-muted">{t('No messages yet.')}</p>)}
      </details>
      <div className="model-settings-actions">
        {channel.status !== 'pending' && <button type="button" className="model-secondary" onClick={() => { void update({ status: channel.status === 'muted' ? 'active' : 'muted' }) }}>{t(channel.status === 'muted' ? 'Unmute' : 'Mute')}</button>}
        <RemoveButton busy={busy} warning={t('This deletes the messages, instructions and files of this chat from Kami. A new message there starts it again.')} onRemove={() => { void change(() => api.remove(channel.id)) }} />
      </div>
    </fieldset></div>}
  </li>
}
