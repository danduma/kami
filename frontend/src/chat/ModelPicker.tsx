import { activeEffort, effortNames, efforts, type ReasoningEffort } from '../settings/effort'
import { EffortSlider } from '../layout/EffortSlider'
import { modelName, namedModels } from '../settings/modelName'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../locale'
import { ChevronDown, Cpu } from 'lucide-react'
import { chatHarness, routeName, sameRoute } from '../agents/routes'
import type { Route } from '../api/routeCalls'
import { useRoutes } from '../agents/useRoutes'
import { ChatRouteChoice, ChatRouteState } from './ChatRoute'
import { ModelList, type ModelRow } from './PickerList'
import { getModelSettings, getSessionModel, saveSessionModel, settingsApplyFailed, type ModelSelection, type ModelSettings, type SessionModel } from '../api/controller'

type ChatModel = ModelRow & { endpointId: string; modelId: string }
const rowKey = (endpointId: string, modelId: string) => endpointId + '/' + modelId
const sameSelection = (a?: ModelSelection | null, b?: ModelSelection | null) => a?.endpointId === b?.endpointId && a?.modelId === b?.modelId && (a?.reasoningEffort ?? '') === (b?.reasoningEffort ?? '')

export function ModelPicker({ userId, id, settingsVersion, onSettings, onSaving, generating }: {
  userId: string
  id?: string
  settingsVersion: number
  onSettings: () => void
  onSaving: (value: boolean) => void
  generating?: boolean
}) {
  const { t } = useLocale()
  const [catalog, setCatalog] = useState<ModelSettings>()
  const [route, setRoute] = useState<SessionModel>()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // What the owner chose in the open menu. It is saved together when the menu applies it.
  const [draftRoute, setDraftRoute] = useState<Route>()
  const [draftModel, setDraftModel] = useState<ModelSelection>()
  const { view: routes, manager } = useRoutes(id ?? '', Boolean(id))
  // A chat that a coding agent answers has no use for Kami's models.
  const harness = id ? chatHarness(routes) : undefined
  const harnessName = harness && routes ? routeName(routes.options, harness, t) : ''
  const canRoute = Boolean(id && routes?.options.some(option => option.engine === 'cli'))

  useEffect(() => {
    const controller = new AbortController()
    void getModelSettings(userId, controller.signal).then(setCatalog, () => {
      if (!controller.signal.aborted) setError('Could not load model settings.')
    })
    if (id) {
      void getSessionModel(userId, id, controller.signal).then(next => {
        setRoute(next)
        setError('')
      }, () => {
        if (!controller.signal.aborted) setError('Could not load the chat model.')
      })
    }
    return () => controller.abort()
  }, [userId, id, settingsVersion])

  useEffect(() => { setNotice('') }, [userId, id])
  useEffect(() => { if (!generating) setNotice('') }, [generating])

  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!picker.current?.contains(event.target as Node)) void leave.current()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function show() {
    setDraftRoute(undefined); setDraftModel(undefined); setError('')
    setOpen(true)
  }
  function close(focus = false) {
    setOpen(false); setDraftRoute(undefined); setDraftModel(undefined)
    if (focus) requestAnimationFrame(() => trigger.current?.focus())
  }

  /** Saves what was changed, however the menu is closed. Only Cancel and Escape drop it. */
  const saving = useRef(false)
  async function apply(focus = true) {
    if (saving.current) return
    if (!id) return close(focus)
    const saved = routes?.chat?.preferred
    const routeChanged = Boolean(draftRoute && saved && !sameRoute(draftRoute, saved))
    const modelChanged = Boolean(draftModel && !sameSelection(draftModel, active))
    if (!routeChanged && !modelChanged) return close(focus)
    saving.current = true
    setBusy(true)
    onSaving(true)
    setError('')
    try {
      if (modelChanged) {
        try { setRoute(await saveSessionModel(userId, id, draftModel!)) }
        catch (failure) {
          throw new Error(settingsApplyFailed(failure) ? 'Model choice was saved, but the Host could not apply it. Try again.' : 'Could not switch models. Try again.')
        }
      }
      if (routeChanged) {
        try { await manager!.saveChat(id, draftRoute!) }
        catch { throw new Error('Could not switch the harness. Try again.') }
      }
      setNotice(generating ? 'This model will be used from the next turn.' : '')
      close(focus)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      saving.current = false
      setBusy(false)
      onSaving(false)
    }
  }

  const leave = useRef(() => apply(false))
  leave.current = () => apply(false)

  const defaultId = catalog?.defaultEndpointId ?? ''
  const active = id ? route?.selection : defaultId && catalog?.endpoints[defaultId]?.models[0]
    ? { endpointId: defaultId, modelId: catalog.endpoints[defaultId].models[0] } : undefined
  const activeName = active && catalog?.endpoints[active.endpointId]?.name
  const effort = activeEffort(catalog, active)
  const shownRoute = draftRoute ?? routes?.chat?.preferred
  const shownModel = draftModel ?? (active || undefined)
  const shownEffort = activeEffort(catalog, shownModel)
  // Kami's models only matter while Kami answers the chat itself.
  const nativeShown = !shownRoute || !shownRoute.engine || shownRoute.engine === 'native'
  const choices = Object.entries(catalog?.endpoints ?? {})
  // Which endpoint a model comes from only matters when there are several.
  const rows = choices.flatMap(([endpointId, endpoint]) => namedModels(endpoint.models.map(id => ({ id }))).map((model): ChatModel => ({
    key: rowKey(endpointId, model.id), endpointId, modelId: model.id, title: model.name, also: model.id, ...(choices.length > 1 && { group: endpoint.name }),
  })))
  const label = harnessName ? harnessName : route?.status === 'unavailable' ? t('Model unavailable') : activeName && active
    ? (choices.length > 1 ? activeName + ' / ' : '') + modelName(active.modelId) : id ? t('Choose model') : t('Configure model')
  return <div className="model-picker" ref={picker} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && open) void apply(false)
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close(true)
    }
  }}>
    <button ref={trigger} type="button" className="model-picker-trigger" title={label} aria-expanded={id && (choices.length || canRoute) ? open : undefined}
      disabled={busy} onClick={() => {
        if (!id || !choices.length && !canRoute) onSettings()
        else if (open) void apply()
        else show()
      }}>
      <Cpu size={15} aria-hidden="true" />
      <span className="model-picker-label">{harnessName ? <><small>{t('Harness')}</small><strong>{harnessName}</strong></> : activeName && active && route?.status !== 'unavailable'
        ? <><small>{activeName}</small><strong>{modelName(active.modelId)}{effort && ' · ' + t(effortNames[effort])}</strong></> : label}</span>{id && (choices.length > 0 || canRoute) && <ChevronDown size={14} />}
    </button>
    {open && catalog && <div className="model-picker-menu model-menu">
      {id && canRoute && routes && shownRoute && <ChatRouteChoice options={routes.options} value={shownRoute} disabled={busy} onChange={setDraftRoute} />}
      {nativeShown && choices.length > 0 && <>
        <ModelList rows={rows} selected={shownModel ? rowKey(shownModel.endpointId, shownModel.modelId) : undefined} disabled={busy} onChoose={row => {
          const { endpointId, modelId } = row as ChatModel
          setDraftModel({ endpointId, modelId, ...(shownModel?.reasoningEffort && { reasoningEffort: shownModel.reasoningEffort }) })
        }} />
        {id && shownModel && shownEffort && <EffortSlider label={t('Effort')} value={shownEffort} disabled={busy} options={efforts.map(value => ({ value, label: t(effortNames[value]) }))}
          onChange={value => setDraftModel({ ...shownModel, reasoningEffort: value as ReasoningEffort })} />}
      </>}
      {id && <div className="model-picker-actions">
        <button type="button" className="model-picker-cancel" disabled={busy} onClick={() => close(true)}>{t('Cancel')}</button>
        <button type="button" className="model-picker-apply" disabled={busy} onClick={() => { void apply() }}>{t('Apply')}</button>
      </div>}
    </div>}
    {id && <ChatRouteState chat={id} />}
    {notice && <small role="status">{t(notice)}</small>}
    {error && <small role="alert">{t(error)}</small>}
  </div>
}
