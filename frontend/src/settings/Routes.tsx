import { useId } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import type { RouteChoices, RouteCost, RouteOption, RouteSpeed, RoutesView } from '../api/routeCalls'
import { billingText, capabilities, costNames, defaultModel, excludedId, featureNames, healthText, moveRoute, nativeRoute, optionFor, rankedOptions, routeName, routeOf, noticeText, speedNames, toggleExcluded, vendorText } from '../agents/routes'
import type { RouteNotice } from '../agents/RoutesManager'
import { resetTime, windowName } from '../agents/text'
import { useRouteNotices, useRoutes, useRoutesManager } from '../agents/useRoutes'
import { Logo } from '../brands/Logo'
import { useLocale } from '../locale'
import { Select } from '../layout/Select'
import { useChange } from './Connections'
import { effortName, keptEffort, routeEfforts } from './effort'
import { EffortSlider } from '../layout/EffortSlider'
import './routes.css'

const choicesOf = ({ default: route, automatic, fixed, alternatives, preferences }: RoutesView): RouteChoices => ({ default: route, automatic, fixed, alternatives, preferences })

/** Which harness answers chats: Kami's own or a coding agent's account, and what Kami may fall back to. */
export function ChatHarness() {
  const { t } = useLocale(), { manager, view, problem } = useRoutes(), { busy, error, change } = useChange(() => {}), field = useId()
  if (!manager) return null
  const save = (patch: Partial<RouteChoices>) => { if (view) void change(() => manager.save({ ...choicesOf(view), ...patch })) }
  const options = view ? rankedOptions(view.options) : []
  const chosen = view && optionFor(view.options, view.default)
  const unused = view ? view.options.filter(option => !view.alternatives.some(route => optionFor(view.options, route) === option) && option !== chosen) : []
  return <section className="route-settings" aria-labelledby={field + 'title'}>
    <h3 id={field + 'title'} className="connection-heading">{t('Chat harness')}</h3>
    <p className="model-muted">{t('Kami answers chats itself, or lets a coding agent’s account answer them. Each chat can choose its own in the model picker.')}</p>
    <RouteNotices />
    {problem && <p className="account-error" role="alert">{t('Could not load the chat harnesses.')}</p>}
    {!view && !problem && <p role="status">{t('Loading…')}</p>}
    {view && <div className="model-form route-form"><fieldset disabled={busy}>
      <Select label={t('New chats use')} value={chosen?.id ?? 'native'} options={[{ value: 'native', label: t('Kami, with the chat’s model') }, ...view.options.map(option => ({ value: option.id, label: option.label }))]} onChange={id => {
        const option = view.options.find(item => item.id === id)
        save({ default: option ? routeOf(option) : nativeRoute })
      }} />
      {chosen && !!chosen.models?.length && <div className="route-pair">
        <Select label={t('Model')} value={view.default.model ?? ''} onChange={id => save({ default: routeOf(chosen, id, keptEffort(view.default.effort, chosen, id)) })}
          options={[{ value: '', label: t('Default ({name})', { name: defaultModel(chosen)?.name || defaultModel(chosen)?.id || '' }) }, ...chosen.models.map(item => ({ value: item.id, label: item.name || item.id }))]} />
      </div>}
      {chosen?.engine === 'cli' && <EffortSlider label={t('Effort')} value={view.default.effort ?? ''} disabled={busy} onChange={effort => save({ default: routeOf(chosen, view.default.model, effort) })}
        options={[{ value: '', label: t('Default') }, ...routeEfforts(chosen, view.default.model).map(effort => ({ value: effort, label: effortName(effort, t) }))]} />}
      <label className="route-check"><input type="checkbox" checked={view.automatic} onChange={event => save({ automatic: event.target.checked })} />
        <span>{t('Let Kami choose the best harness for each turn')}<small>{t('It follows your cost and speed choices below.')}</small></span></label>
      <label className="route-check"><input type="checkbox" checked={view.fixed} onChange={event => save({ fixed: event.target.checked })} />
        <span>{t('Stay on the chosen harness when it fails')}<small>{t('Otherwise Kami goes on with a fallback and tells you why.')}</small></span></label>
      {!view.fixed && <div className="route-fallbacks">
        <span className="route-label">{t('Fallbacks, in order')}</span>
        {!view.alternatives.length && <small>{t('Any harness that can work, ranked by your preferences.')}</small>}
        {view.alternatives.length > 0 && <ol>{view.alternatives.map((route, index) => <li key={index}>
          <span>{routeName(view.options, route, t)}</span>
          <button type="button" className="icon-button" disabled={index === 0} aria-label={t('Move {name} up', { name: routeName(view.options, route, t) })} title={t('Move up')} onClick={() => save({ alternatives: moveRoute(view.alternatives, index, -1) })}><ArrowUp size={15} /></button>
          <button type="button" className="icon-button" disabled={index === view.alternatives.length - 1} aria-label={t('Move {name} down', { name: routeName(view.options, route, t) })} title={t('Move down')} onClick={() => save({ alternatives: moveRoute(view.alternatives, index, 1) })}><ArrowDown size={15} /></button>
          <button type="button" className="icon-button" aria-label={t('Remove {name}', { name: routeName(view.options, route, t) })} title={t('Remove')} onClick={() => save({ alternatives: view.alternatives.filter((_, at) => at !== index) })}><X size={15} /></button>
        </li>)}</ol>}
        {unused.length > 0 && <Select name={t('Add a fallback')} placeholder={t('Add a fallback')} value="" options={unused.map(option => ({ value: option.id, label: option.label }))} onChange={id => {
          const option = view.options.find(item => item.id === id)
          if (option) save({ alternatives: [...view.alternatives, routeOf(option)] })
        }} />}
      </div>}
      <div className="route-pair">
        <Select label={t('Cost')} value={view.preferences.cost || 'subscription'} onChange={cost => save({ preferences: { ...view.preferences, cost: cost as RouteCost } })}
          options={(Object.keys(costNames) as RouteCost[]).map(cost => ({ value: cost, label: t(costNames[cost]) }))} />
        <Select label={t('Speed')} value={view.preferences.speed || 'balanced'} onChange={speed => save({ preferences: { ...view.preferences, speed: speed as RouteSpeed } })}
          options={(Object.keys(speedNames) as RouteSpeed[]).map(speed => ({ value: speed, label: t(speedNames[speed]) }))} />
      </div>
    </fieldset></div>}
    {error && <p className="account-error" role="alert">{error}</p>}
    {options.length > 0 && <ul className="provider-list route-options" aria-label={t('Harnesses in the order Kami uses them')}>
      {options.map(option => <RouteRow key={option.id} option={option} busy={busy}
        excluded={view!.preferences.excluded?.includes(excludedId(option)) ?? false}
        onExclude={() => save({ preferences: toggleExcluded(view!.preferences, excludedId(option)) })} />)}
    </ul>}
  </section>
}

function RouteRow({ option, busy, excluded, onExclude }: { option: RouteOption; busy: boolean; excluded: boolean; onExclude: () => void }) {
  const { t, language } = useLocale()
  const text = [healthText(option, t, language), billingText(option, t), vendorText(option.vendor, t), option.version].filter(Boolean).join(' · ')
  return <li className={option.rank > 0 ? 'provider-row' : 'provider-row agent-off'}>
    <div className="provider-row-main">
      <div className="provider-row-lead"><span className="provider-row-logo"><Logo id={option.route.cli || option.vendor} /></span>
        <div className="provider-row-identity"><h3>{option.rank > 0 ? option.rank + '. ' : ''}{option.label}</h3><p>{text}</p></div></div>
      <div className="provider-row-actions">
        <button type="button" className="model-secondary" disabled={busy} onClick={onExclude}>{t(excluded ? 'Allow again' : 'Never use')}</button>
      </div>
    </div>
    {option.quota && option.quota.length > 0 && <dl className="agent-quota">{option.quota.map(window => {
      const label = windowName(window.name, t), used = Math.round(Math.min(100, Math.max(0, window.usedPercent)))
      return <div key={window.name}><dt>{label}</dt>
        <dd><span className="agent-bar" role="meter" aria-label={option.label + ' · ' + label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={used}><span className={used >= 90 ? 'is-high' : undefined} style={{ width: used + '%' }} /></span>
          <small>{t('{percent}% used', { percent: used })}{window.resetsAt && <> · {t('resets {time}', { time: resetTime(window.resetsAt, language) })}</>}</small></dd></div>
    })}</dl>}
    <ul className="route-badges" aria-label={t('What it can do')}>{capabilities(option).map(({ feature, support }) =>
      <li key={feature} className={'is-' + support} title={t(support === 'yes' ? 'Yes' : support === 'no' ? 'No' : 'Not known yet')}>{support === 'yes' ? '✓' : support === 'no' ? '✕' : '?'} {t(featureNames[feature])}</li>)}</ul>
    {option.rank <= 0 && !!(option.why || option.reasons?.length) && <p className="model-muted route-why">{[option.why, ...option.reasons ?? []].filter(Boolean).join('; ')}</p>}
  </li>
}

/** Quota warnings and updates that were taken back. */
export function RouteNotices() {
  const { t, language } = useLocale(), notices = useRouteNotices(), manager = useRoutesManager()
  if (!notices.length) return null
  return <ul className="route-notices">{notices.map(notice => <li key={notice.key} role={noticeLevel(notice) === 'out' ? 'alert' : 'status'} className={'is-' + noticeLevel(notice)}>
    <span>{noticeText(notice, t, language)}</span>
    <button type="button" className="icon-button" aria-label={t('Dismiss')} title={t('Dismiss')} onClick={() => manager?.dismiss(notice.key)}><X size={14} /></button>
  </li>)}</ul>
}
const noticeLevel = (notice: RouteNotice) => notice.kind === 'warning' ? notice.level : 'out'
