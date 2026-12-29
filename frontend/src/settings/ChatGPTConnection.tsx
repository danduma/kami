import { effortNames, efforts, type ReasoningEffort } from './effort'
import { EffortSlider } from '../layout/EffortSlider'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useLocale } from '../locale'
import { Select } from '../layout/Select'
import { request, type ModelEndpoint } from '../api/controller'
import { AuthorizationDialog } from '../extensions/Authorizations'
import { chatGPTModelSelection, chatGPTStatuses, saveChatGPT, type ModelRequest } from './modelOAuth'
import { modelName, namedModels } from './modelName'
import { useModelAuthorization } from './useModelAuthorization'
import { useChatGPTModels } from './useChatGPTModels'

export function ChatGPTConnection({ userId, id, endpoint, isDefault, defaultEffort = 'medium', hasMultipleConnections, onChange, onRemove, onDefault }: {
  userId: string; id: string; endpoint: ModelEndpoint; isDefault: boolean; defaultEffort?: ReasoningEffort; hasMultipleConnections: boolean
  onChange: () => void; onRemove: () => void; onDefault: () => void
}) {
  const { t } = useLocale()
  const send = useMemo<ModelRequest>(() => (path, options) => request(path, options, userId), [userId])
  const state = useModelAuthorization(send, onChange)
  const connected = endpoint.connectionStatus === 'connected'
  const catalog = useChatGPTModels(send, id, connected, onChange)
  const entry = state.entries.find(entry => entry.key === id)
  const [error, setError] = useState(''), [saving, setSaving] = useState(false)
  const [name, setName] = useState(endpoint.name), [renaming, setRenaming] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  const busy = state.busy || saving
  const selected = endpoint.models[0] ?? ''
  // The id behind the address only tells several accounts apart.
  const account = hasMultipleConnections ? endpoint.accountLabel : endpoint.accountLabel?.split(' · ')[0]
  useEffect(() => { setName(endpoint.name) }, [endpoint.name])
  useEffect(() => {
    if (!menuOpen) return
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenuOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [menuOpen])

  async function save(value: Parameters<typeof saveChatGPT>[2]) {
    setSaving(true); setError('')
    try {
      await saveChatGPT(send, id, value)
      setRenaming(false)
      onChange()
    } catch { setError('Could not save the ChatGPT connection. Try again.') }
    finally { setSaving(false) }
  }

  return <section className="model-card">
    <header>
      <div><h2>{endpoint.name} {isDefault && <span className="model-default">{t('Default endpoint')}</span>}</h2>
        <p className="model-muted">{t('ChatGPT plan')} · {t(chatGPTStatuses[endpoint.connectionStatus ?? 'not_connected'])}{account && <> · {account}</>}</p>
      </div>
      <div className="model-more" ref={menu} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false) }}>
        <button ref={trigger} type="button" className="model-more-button" aria-label={t('More options')} aria-haspopup="menu" aria-expanded={menuOpen} disabled={busy} onClick={() => setMenuOpen(!menuOpen)}><MoreHorizontal size={20} /></button>
        {menuOpen && <div className="model-action-menu" role="menu" aria-label={t('More options')}>
          <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setRenaming(true) }}><Pencil size={16} />{t('Edit')}</button>
          <button type="button" role="menuitem" className="danger" onClick={() => { setMenuOpen(false); onRemove() }}><Trash2 size={16} />{t('Remove')}</button>
        </div>}
      </div>
    </header>
    {renaming && <form className="model-form model-connection-form" onSubmit={event => { event.preventDefault(); void save({ name: name.trim() }) }}>
      <label>{t('Name')}<input value={name} autoFocus required maxLength={128} onChange={event => setName(event.target.value)} /></label>
      <div className="model-settings-actions"><button className="account-submit" disabled={busy}>{t('Save')}</button><button className="model-secondary" type="button" disabled={saving} onClick={() => { setName(endpoint.name); setRenaming(false) }}>{t('Cancel')}</button></div>
    </form>}
    {connected && <div className="model-form model-connection-form">
      <div className="model-connection-choices">
        <Select label={t('Model')} value={selected} placeholder={selected ? modelName(selected) : t('Choose a ChatGPT model')} disabled={busy || catalog.loading || !catalog.models.length}
          options={namedModels(catalog.models.map(model => ({ id: model.slug, name: model.display_name }))).map(model => ({ value: model.id, label: model.name }))} onChange={slug => { void save({ models: chatGPTModelSelection(slug, catalog.models) }) }} />
      </div>
      <EffortSlider label={t('Default effort')} value={endpoint.reasoningEffort || defaultEffort} disabled={busy}
        options={efforts.map(value => ({ value, label: t(effortNames[value]) }))} onChange={reasoningEffort => { void save({ reasoningEffort: reasoningEffort as ReasoningEffort }) }} />
      {catalog.loading && <p className="model-muted" role="status">{t('Loading…')}</p>}
      {catalog.error && <div className="model-load-error"><p className="account-error" role="alert">{t(catalog.error)}</p><button className="model-secondary" type="button" disabled={catalog.loading || busy} onClick={catalog.retry}>{t('Retry')}</button></div>}
    </div>}
    {connected && !endpoint.planUsageNoticeAcknowledged && <div className="extension-auth-notice" role="status"><p>{t("You're using your ChatGPT plan. Manage its usage in ChatGPT settings.")}</p><button className="model-secondary" disabled={busy} onClick={() => { void save({ planUsageNoticeAcknowledged: true }) }}>{t('Got it')}</button></div>}
    {(!connected || (hasMultipleConnections && !!selected && !isDefault)) && <div className="model-settings-actions">
      {!connected && <button className="account-submit" type="button" disabled={busy} onClick={() => { if (entry?.inFlight && entry.attemptId) void state.open(entry.attemptId); else void state.start(id, 'chatgpt') }}>{t(entry?.inFlight ? 'Continue authorization' : endpoint.connectionStatus === 'not_connected' || !endpoint.connectionStatus ? 'Continue with ChatGPT' : 'Reconnect')}</button>}
      {connected && hasMultipleConnections && !!selected && !isDefault && <button className="model-secondary" type="button" disabled={busy} onClick={onDefault}>{t('Set as default')}</button>}
    </div>}
    {(error || state.error) && <p className="account-error" role="alert">{t(error || state.error)}</p>}
    {state.attempt && <AuthorizationDialog state={state} model />}
  </section>
}
