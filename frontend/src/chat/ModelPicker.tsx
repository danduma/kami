import { activeEffort, effortNames, efforts, type ReasoningEffort } from '../settings/effort'
import { EffortSlider } from '../layout/EffortSlider'
import { modelName, namedModels } from '../settings/modelName'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../locale'
import { kept } from '../kept'
import { Bone } from '../layout/Skeleton'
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

/** What the button of each chat said last. It says so again at the next start, until the server has answered. */
type Face = { caption?: string; name: string; label: string }
const mostFaces = 60

export function ModelPicker({ userId, id, settingsVersion, onSettings, onSaving, generating }: {
  userId: string
  id?: string
  settingsVersion: number
  onSettings: () => void
  onSaving: (value: boolean) => void
  generating?: boolean
}) {
  const { t } = useLocale()
  const [store] = useState(() => ({ catalog: kept<ModelSettings>(userId, 'models'), faces: kept<Record<string, Face>>(userId, 'model-faces') }))
  const [catalog, setCatalog] = useState<ModelSettings | undefined>(() => store.catalog.read()), [fresh, setFresh] = useState(false)
  const [route, setRoute] = useState<SessionModel>(), [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // What the owner chose in the open menu. It is saved together when the menu applies it.
  const [draftRoute, setDraftRoute] = useState<Route>()
  const [draftModel, setDraftModel] = useState<ModelSelection>()
  const { view: routes, manager, problem: routesProblem } = useRoutes(id ?? '', Boolean(id))
  // A chat that a coding agent answers has no use for Kami's models.
  const harness = id ? chatHarness(routes) : undefined
  const harnessName = harness && routes ? routeName(routes.options, harness, t) : ''
  const canRoute = Boolean(id && routes?.options.some(option => option.engine === 'cli'))

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    void getModelSettings(userId, controller.signal)
      .then(next => { setCatalog(next); setFresh(true); store.catalog.write(next) }, () => {
      if (!controller.signal.aborted) setError('Could not load model settings.')
    })
    if (id) {
      void getSessionModel(userId, id, controller.signal).then(next => {
        setRoute(next)
      }, () => {
        if (!controller.signal.aborted) setError('Could not load the chat model.')
      })
    }
    return () => controller.abort()
  }, [userId, id, settingsVersion, attempt, store])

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
    if (error && !known) setAttempt(attempt => attempt + 1)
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
  // Until all of it is known, the button says what it said last, or shows that it is on its way. It opens at any time.
  const known = Boolean(catalog && (fresh || route) && (!id || route && (routes || routesProblem)))
  const strong = active ? modelName(active.modelId) + (effort ? ' · ' + t(effortNames[effort]) : '') : ''
  const face: Face = harnessName ? { caption: t('Harness'), name: harnessName, label } : activeName && active && route?.status !== 'unavailable' ? { caption: activeName, name: strong, label } : { name: '', label }
  const [last] = useState(() => id ? store.faces.read()?.[id] : undefined), shown = known || error ? face : last, faceText = JSON.stringify(face)
  useEffect(() => {
    if (!known || !id) return
    const { [id]: _before, ...others } = store.faces.read() ?? {}
    store.faces.write(Object.fromEntries([[id, JSON.parse(faceText) as Face], ...Object.entries(others)].slice(0, mostFaces)))
  }, [known, id, faceText, store])
  const setUp = known && !choices.length && !canRoute
  return <div className="model-picker" ref={picker} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && open) void apply(false)
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close(true)
    }
  }}>
    <button ref={trigger} type="button" className="model-picker-trigger" title={shown?.label ?? t('Loading…')} aria-expanded={id && !setUp ? open : undefined} aria-busy={!known && !error || undefined}
      disabled={busy} onClick={() => {
        if (!id || setUp) onSettings()
        else if (open) void apply()
        else show()
      }}>
      <Cpu size={15} aria-hidden="true" />
      <span className="model-picker-label">{!shown ? <><span className="sr-only">{t('Loading…')}</span><Bone w={92} h={9} /></> : shown.name ? <>{shown.caption && <small>{shown.caption}</small>}<strong>{shown.name}</strong></> : shown.label}</span>{id && !setUp && <ChevronDown size={14} />}
    </button>
    {open && !known && <div className="model-picker-menu model-menu">
      {error ? <p role="alert">{t(error)} <button type="button" className="text-button" onClick={() => { setError(''); setAttempt(attempt => attempt + 1) }}>{t('Retry')}</button></p>
        : <div className="picker-bones" role="status"><span className="sr-only">{t('Loading…')}</span>{[58, 44, 66, 51].map(width => <Bone key={width} w={width + '%'} />)}</div>}
    </div>}
    {open && known && catalog && <div className="model-picker-menu model-menu">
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
    {error && !(open && !known) && <small role="alert">{t(error)}</small>}
  </div>
}
