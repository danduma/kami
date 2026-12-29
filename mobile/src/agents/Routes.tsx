import { StyleSheet, Text, View } from 'react-native'
import type { RouteChoices, RouteCost, RouteOption, RouteSpeed, RoutesView } from '../../../frontend/src/api/routeCalls'
import { billingText, capabilities, costNames, defaultModel, excludedId, featureNames, healthText, moveRoute, nativeRoute, noticeText, optionFor, rankedOptions, routeName, routeOf, speedNames, toggleExcluded, vendorText } from '../../../frontend/src/agents/routes'
import { resetTime, windowName } from '../../../frontend/src/agents/text'
import { useRouteNotices, useRoutes, useRoutesManager } from '../../../frontend/src/agents/useRoutes'
import { useChange } from '../connections/shared'
import { Choice } from '../extensions/Choice'
import { EffortSlider } from '../EffortSlider'
import { effortName, keptEffort, routeEfforts } from '../../../frontend/src/settings/effort'
import { TextAction, Toggle, x } from '../extensions/shared'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { accent, danger, Hint, ink, muted, Panel, s, wash } from '../ui'

const choicesOf = ({ default: route, automatic, fixed, alternatives, preferences }: RoutesView): RouteChoices => ({ default: route, automatic, fixed, alternatives, preferences })

/** Which harness answers chats, and what Kami may fall back to. */
export function ChatHarness() {
  const { t } = useLocale(), { manager, view, problem } = useRoutes(), { busy, error, change } = useChange(ignore)
  if (!manager) return null
  const save = (patch: Partial<RouteChoices>) => { if (view) void change(() => manager.save({ ...choicesOf(view), ...patch })) }
  const chosen = view && optionFor(view.options, view.default)
  const unused = view ? view.options.filter(option => option !== chosen && !view.alternatives.some(route => optionFor(view.options, route) === option)) : []
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={s.caption}>{t('Chat harness')}</Text>
    <Hint>{t('Kami answers chats itself, or lets a coding agent’s account answer them. Each chat can choose its own in the model picker.')}</Hint>
    <RouteNotices />
    {!!problem && <Hint error>{t('Could not load the chat harnesses.')}</Hint>}
    {!view && !problem && <Hint>{t('Loading…')}</Hint>}
    {view && <Panel>
      <Choice label="New chats use" value={chosen?.id ?? 'native'} disabled={busy} onChange={value => {
        const option = view.options.find(item => item.id === value)
        save({ default: option ? routeOf(option) : nativeRoute })
      }} options={[{ value: 'native', label: 'Kami, with the chat’s model' }, ...view.options.map(option => ({ value: option.id, label: option.label }))]} />
      {chosen && !!chosen.models?.length && <Choice label="Model" value={view.default.model ?? ''} disabled={busy} onChange={value => save({ default: routeOf(chosen, value, keptEffort(view.default.effort, chosen, value)) })}
        options={[{ value: '', label: t('Default ({name})', { name: defaultModel(chosen)?.name || defaultModel(chosen)?.id || '' }) }, ...chosen.models.map(item => ({ value: item.id, label: item.name || item.id }))]} />}
      {chosen?.engine === 'cli' && <EffortSlider label="Effort" value={view.default.effort ?? ''} disabled={busy} onChange={value => save({ default: routeOf(chosen, view.default.model, value) })}
        options={[{ value: '', label: t('Default') }, ...routeEfforts(chosen, view.default.model).map(effort => ({ value: effort, label: effortName(effort, t) }))]} />}
      <Toggle label="Let Kami choose the best harness for each turn" checked={view.automatic} disabled={busy} onChange={automatic => save({ automatic })} />
      <Toggle label="Stay on the chosen harness when it fails" checked={view.fixed} disabled={busy} onChange={fixed => save({ fixed })} />
      {!view.fixed && <View style={styles.group}>
        <Text style={s.caption}>{t('Fallbacks, in order')}</Text>
        {!view.alternatives.length && <Hint>{t('Any harness that can work, ranked by your preferences.')}</Hint>}
        {view.alternatives.map((route, index) => <View key={index} style={styles.fallback}>
          <Text style={[s.meta, { color: ink, flex: 1 }]}>{index + 1}. {routeName(view.options, route, t)}</Text>
          <View style={x.actions}>
            {index > 0 && <TextAction label="Move up" disabled={busy} onPress={() => save({ alternatives: moveRoute(view.alternatives, index, -1) })} />}
            {index < view.alternatives.length - 1 && <TextAction label="Move down" disabled={busy} onPress={() => save({ alternatives: moveRoute(view.alternatives, index, 1) })} />}
            <TextAction label="Remove" destructive disabled={busy} onPress={() => save({ alternatives: view.alternatives.filter((_, at) => at !== index) })} />
          </View>
        </View>)}
        {unused.length > 0 && <Choice label="Add a fallback" value="" disabled={busy} onChange={value => {
          const option = view.options.find(item => item.id === value)
          if (option) save({ alternatives: [...view.alternatives, routeOf(option)] })
        }} options={[{ value: '', label: 'Add a fallback' }, ...unused.map(option => ({ value: option.id, label: option.label }))]} />}
      </View>}
      <Choice label="Cost" value={view.preferences.cost || 'subscription'} disabled={busy} onChange={cost => save({ preferences: { ...view.preferences, cost } })}
        options={(Object.keys(costNames) as RouteCost[]).map(value => ({ value, label: costNames[value] }))} />
      <Choice label="Speed" value={view.preferences.speed || 'balanced'} disabled={busy} onChange={speed => save({ preferences: { ...view.preferences, speed } })}
        options={(Object.keys(speedNames) as RouteSpeed[]).map(value => ({ value, label: speedNames[value] }))} />
      <Hint error>{error}</Hint>
    </Panel>}
    {view && rankedOptions(view.options).map(option => <RouteCard key={option.id} option={option} busy={busy}
      excluded={view.preferences.excluded?.includes(excludedId(option)) ?? false}
      onExclude={() => save({ preferences: toggleExcluded(view.preferences, excludedId(option)) })} />)}
  </View>
}
function ignore() {}

function RouteCard({ option, busy, excluded, onExclude }: { option: RouteOption; busy: boolean; excluded: boolean; onExclude: () => void }) {
  const { t, language } = useLocale()
  const text = [healthText(option, t, language), billingText(option, t), vendorText(option.vendor, t), option.version].filter(Boolean).join(' · ')
  return <Panel style={option.rank > 0 ? undefined : styles.off}>
    <View style={s.row}><Logo id={option.route.cli || option.vendor} />
      <View style={x.identity}><Text style={x.title}>{option.rank > 0 ? option.rank + '. ' : ''}{option.label}</Text><Text style={s.meta}>{text}</Text></View></View>
    {option.quota?.map(window => {
      const label = windowName(window.name, t), used = Math.round(Math.min(100, Math.max(0, window.usedPercent)))
      const value = [t('{percent}% used', { percent: used }), window.resetsAt && t('resets {time}', { time: resetTime(window.resetsAt, language) })].filter(Boolean).join(' · ')
      return <View key={window.name} accessible accessibilityRole="progressbar" accessibilityLabel={option.label + ' · ' + label} accessibilityValue={{ min: 0, max: 100, now: used, text: value }} style={styles.quota}>
        <View style={styles.quotaText}><Text style={[s.meta, { color: ink }]}>{label}</Text><Text style={s.meta}>{value}</Text></View>
        <View style={styles.bar}><View style={[styles.used, { width: `${used}%` }, used >= 90 && { backgroundColor: danger }]} /></View>
      </View>
    })}
    <View accessibilityLabel={t('What it can do')} style={styles.badges}>{capabilities(option).map(({ feature, support }) =>
      <Text key={feature} style={[styles.badge, support === 'yes' && styles.yes, support === 'no' && styles.no]}>{support === 'yes' ? '✓' : support === 'no' ? '✕' : '?'} {t(featureNames[feature])}</Text>)}</View>
    {option.rank <= 0 && !!(option.why || option.reasons?.length) && <Text style={s.meta}>{[option.why, ...option.reasons ?? []].filter(Boolean).join('; ')}</Text>}
    <View style={x.actions}><TextAction label={excluded ? 'Allow again' : 'Never use'} disabled={busy} onPress={onExclude} /></View>
  </Panel>
}

/** Quota warnings and updates that Kami took back. */
export function RouteNotices() {
  const { t, language } = useLocale(), notices = useRouteNotices(), manager = useRoutesManager()
  return <>{notices.map(notice => <View key={notice.key} accessibilityLiveRegion="polite" style={styles.notice}>
    <Text style={[s.meta, { flex: 1, color: notice.kind === 'warning' && notice.level === 'low' ? ink : danger }]}>{noticeText(notice, t, language)}</Text>
    <TextAction label="Dismiss" onPress={() => manager?.dismiss(notice.key)} />
  </View>)}</>
}

const styles = StyleSheet.create({
  group: { gap: 10 }, off: { opacity: 0.6 },
  fallback: { gap: 4 },
  quota: { gap: 5 }, quotaText: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  bar: { height: 6, borderRadius: 3, backgroundColor: wash, overflow: 'hidden' }, used: { height: 6, borderRadius: 3, backgroundColor: accent },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  badge: { fontSize: 12, color: muted, backgroundColor: wash, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  yes: { color: accent }, no: { textDecorationLine: 'line-through' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, backgroundColor: wash },
})
