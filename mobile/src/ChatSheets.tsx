import { activeEffort, effortNames, efforts, type ReasoningEffort } from '../../frontend/src/settings/effort'
import { namedModels } from '../../frontend/src/settings/modelName'
import { find } from '../../frontend/src/layout/find'
import { useLocale } from './locale'
import { sameRoute } from '../../frontend/src/agents/routes'
import type { Route } from '../../frontend/src/api/routeCalls'
import { EffortSlider } from './EffortSlider'
import { useRoutes } from '../../frontend/src/agents/useRoutes'
import { ChatRouteChoice } from './ChatComposer'
import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Check, Plus, Settings, Share2, Trash2 } from 'lucide-react-native'
import { Controller, problem, type ModelSelection, type ModelSettings } from './api'
import type { Answer, PendingQuestion } from '../../frontend/src/chat/transcript'
import { FileIcon } from './FileIcon'
import { deleteLibrarySelection, formatSize, pickFiles, pickPhotos, readLibrary, shareLibrarySelection, subscribeLibrary, type Kind, type LibraryEntry } from './library'
import { accent, Button, Field, edge, glass, Hint, IconButton, ink, muted, Panel, s, Sheet, SheetScroll, wash } from './ui'

const sameSelection = (a?: ModelSelection | null, b?: ModelSelection | null) => a?.endpointId === b?.endpointId && a?.modelId === b?.modelId && (a?.reasoningEffort ?? '') === (b?.reasoningEffort ?? '')

/** The harness, model and effort of a chat. What the owner changes here is saved together with Apply. */
export function ModelSheet({ api, chat, choice, close, choose, settingsOpen }: {
  api: Controller; chat?: string; choice?: ModelSelection | null; close: () => void; choose: (choice: ModelSelection) => Promise<void>; settingsOpen: () => void
}) {
  const { t } = useLocale()
  const { view: routes, manager } = useRoutes(chat, Boolean(chat))
  const [data, setData] = useState<ModelSettings>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [draftRoute, setDraftRoute] = useState<Route>()
  const [draftModel, setDraftModel] = useState<ModelSelection>()
  useEffect(() => {
    api.modelSettings().then(setData).catch(e => setError(problem(e, '无法读取模型列表。')))
  }, [api])
  const saved = routes?.chat?.preferred, route = draftRoute ?? saved
  // Kami's models do not matter to a chat that a coding agent answers.
  const harness = Boolean(chat && route?.engine && route.engine !== 'native')
  const usual: { endpointId: string; modelId?: string; reasoningEffort?: ReasoningEffort } = { endpointId: data?.defaultEndpointId ?? '', modelId: data?.endpoints[data.defaultEndpointId]?.models[0] }
  const selected = draftModel ?? choice ?? usual
  const endpoints = Object.entries(data?.endpoints ?? {}), all = endpoints.reduce((sum, [, endpoint]) => sum + endpoint.models.length, 0)
  const groups = endpoints.map(([endpointId, endpoint]) => ({ endpointId, name: endpoint.name,
    models: find(namedModels(endpoint.models.map(id => ({ id }))).map(model => ({ modelId: model.id, title: model.name, also: model.id })), search, Infinity) })).filter(group => group.models.length)
  const effort = activeEffort(data, selected.modelId ? { ...selected, modelId: selected.modelId } : undefined)
  /** Saves what was changed, however the sheet is closed. Only Cancel drops it. */
  async function apply(done: () => void) {
    if (busy) return
    const routeChanged = Boolean(chat && draftRoute && saved && !sameRoute(draftRoute, saved))
    const modelChanged = Boolean(draftModel && !sameSelection(draftModel, choice))
    if (!routeChanged && !modelChanged) return done()
    setBusy(true); setError('')
    try {
      if (modelChanged) {
        try { await choose(draftModel!) }
        catch (e) { throw new Error(problem(e, '无法切换模型。')) }
      }
      if (routeChanged) {
        try { await manager!.saveChat(chat!, draftRoute!) }
        catch { throw new Error('Could not switch the harness. Try again.') }
      }
      done()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <Sheet title={t('选择模型')} onClose={close} beforeDismiss={proceed => { void apply(proceed) }}>{afterClose => <>
    <SheetScroll>
      {!!chat && routes && route && <ChatRouteChoice options={routes.options} value={route} disabled={busy} onChange={setDraftRoute} />}
      {!harness && data && !Object.keys(data.endpoints).length && <Hint>{t('请先添加端点并设置默认模型。')}</Hint>}
      {!harness && all > 1 && <TextInput accessibilityLabel={t('Search models')} placeholder={t('Search models')} placeholderTextColor={muted} value={search} onChangeText={setSearch}
        autoCapitalize="none" autoCorrect={false} style={[s.field, styles.search]} />}
      {!harness && !!search.trim() && !groups.length && <Hint>{t('No matching models.')}</Hint>}
      {!harness && groups.map(({ endpointId, name, models }) => <View key={endpointId} style={{ gap: 4 }}>
        {/* Which endpoint a model comes from only matters when there are several. */}
        {endpoints.length > 1 && <Text style={s.caption}>{name}</Text>}
        {models.map(({ modelId, title }) => {
          const active = endpointId === selected.endpointId && modelId === selected.modelId
          return <Pressable key={modelId} accessibilityRole="button" accessibilityState={{ selected: active }} disabled={busy}
            onPress={() => setDraftModel({ endpointId, modelId, ...(selected.reasoningEffort && { reasoningEffort: selected.reasoningEffort }) })}
            style={[s.row, styles.model, { backgroundColor: active ? wash : glass }]}>
            <Text numberOfLines={1} style={[styles.modelName, active && { fontWeight: '600' }]}>{title}</Text>{active && <Check size={16} color={accent} />}
          </Pressable>
        })}
      </View>)}
    </SheetScroll>
    {/* The effort stays in view beside Apply while the list of models scrolls. */}
    {!harness && effort && selected.modelId && <View style={styles.effort}><EffortSlider label="Effort" value={effort} disabled={busy} options={efforts.map(value => ({ value, label: t(effortNames[value]) }))}
      onChange={value => setDraftModel({ ...selected, modelId: selected.modelId!, reasoningEffort: value as ReasoningEffort })} /></View>}
    <Hint error>{t(error)}</Hint>
    <View style={styles.actions}>
      <IconButton label={t('打开模型设置')} disabled={busy} onPress={() => { void apply(() => afterClose(settingsOpen)) }}><Settings color={muted} size={20} /></IconButton>
      <View style={{ flex: 1 }}><Button label={t('Cancel')} disabled={busy} onPress={() => afterClose(() => {})} /></View>
      <View style={{ flex: 1 }}><Button primary label={t('Apply')} busy={busy} onPress={() => { void apply(() => afterClose(() => {})) }} /></View>
    </View>
  </>}</Sheet>
}

const styles = StyleSheet.create({
  search: { minHeight: 42, fontSize: 15, paddingVertical: 8 },
  model: { minHeight: 42, paddingHorizontal: 12, borderRadius: 12, gap: 8 },
  modelName: { flex: 1, color: ink, fontSize: 15, lineHeight: 20 },
  effort: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8 },
})

export function LibrarySheet({ kind, close, add, remove }: {
  kind: Kind; close: () => void; add: (items: LibraryEntry[]) => void; remove: (ids: string[]) => void
}) {
  const { t, language } = useLocale()
  const [items, setItems] = useState(() => readLibrary(kind))
  useEffect(() => {
    const refresh = () => setItems(readLibrary(kind))
    const unsubscribe = subscribeLibrary(kind, refresh)
    refresh()
    return unsubscribe
  }, [kind])
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function importItems() {
    setBusy(true)
    setError('')
    try {
      const imported = await (kind === 'image' ? pickPhotos() : pickFiles())
      setItems(readLibrary(kind))
      setSelected(previous => [...previous, ...imported.filter(item => item.kind === kind).map(item => item.id)])
      if (imported.some(item => item.kind !== kind)) setError('图片已存入本地图片库。')
    } catch { setError('导入失败，请重试。') } finally { setBusy(false) }
  }
  const selection = selected.flatMap(id => items.find(item => item.id === id) ?? [])
  const title = t(kind === 'image' ? '本地图片' : '本地文件')

  async function share() {
    setBusy(true)
    setError('')
    try { await shareLibrarySelection(selection) }
    catch { setError('无法分享所选项目，请重试。') }
    finally { setBusy(false) }
  }

  function confirmDelete() {
    Alert.alert(t('删除所选项目？'), t('将从 App 的本地库中删除所选项目。'), [
      { text: t('取消'), style: 'cancel' },
      { text: t('删除'), style: 'destructive', onPress: () => {
        const { deleted, failed } = deleteLibrarySelection(selection)
        remove(deleted)
        setSelected(previous => previous.filter(id => !deleted.includes(id)))
        setError(failed ? '部分项目无法删除，请重试。' : '')
      } },
    ])
  }

  return <Sheet title={title} onClose={close} headerAction={<IconButton style={{ backgroundColor: glass, borderWidth: 1, borderColor: '#fff' }}
      label={t(kind === 'image' ? '从图库导入' : '从设备导入')} disabled={busy} onPress={importItems}><Plus size={22} color={ink} /></IconButton>
  }><>
    <SheetScroll>
      {!items.length && <Hint>{t(kind === 'image' ? '还没有导入图片。' : '还没有导入文件。')}</Hint>}
      <View style={kind === 'image' ? { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } : { gap: 6 }}>
        {items.map(item => {
          const active = selected.includes(item.id)
          return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ selected: active }} disabled={busy}
            onPress={() => setSelected(previous => active ? previous.filter(id => id !== item.id) : [...previous, item.id])}
            style={kind === 'image' ? { width: '31.6%', aspectRatio: 1, overflow: 'hidden', borderRadius: 12, borderWidth: 2, borderColor: active ? '#33363a' : '#fff' }
              : [s.row, { minHeight: 66, borderRadius: 15, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: glass, borderWidth: 1, borderColor: active ? '#33363a' : edge }]}>
            {kind === 'image'
              ? <Image source={{ uri: item.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              : <><FileIcon name={item.name} /><View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={s.body}>{item.name}</Text>
                <Text style={s.meta}>{formatSize(item.size)}{item.savedAt > 0 && ' · ' + new Date(item.savedAt).toLocaleString(language)}</Text>
              </View></>}
            {(kind === 'file' || active) && <View style={[{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
              borderColor: active ? '#33363a' : '#c8cbd0', backgroundColor: active ? '#33363a' : 'transparent', borderRadius: 5 },
              kind === 'image' && { position: 'absolute', right: 4, top: 4, borderRadius: 10, borderColor: '#fff' }]}>
              {active && <Check size={13} color="#fff" strokeWidth={2.5} />}
            </View>}
          </Pressable>
        })}
      </View>
    </SheetScroll>
    {!!selection.length && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge }}>
      <View style={{ flex: 1 }}>
        <Button label={t('添加到输入框') + ' · ' + selection.length} soft disabled={busy} onPress={() => {
          try { add(selection); close() }
          catch (e) { setError(e instanceof Error ? e.message : '无法添加附件。') }
        }} />
      </View>
      <Button label={t('分享')} disabled={busy} onPress={share}><Share2 size={17} color={accent} /></Button>
      <Button label={t('删除')} disabled={busy} onPress={confirmDelete}><Trash2 size={16} color={muted} /></Button>
    </View>}
    <Hint>{t(error)}</Hint>
  </></Sheet>
}

export function QuestionSheet({ pending, close, submit, cancel, from }: {
  /** Where it comes from, when that is another chat. */ from?: ReactNode
  pending: PendingQuestion; close: () => void; submit: (answers: Answer[]) => Promise<unknown>; cancel: () => Promise<unknown>
}) {
  const { t } = useLocale()
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const complete = pending.questions.every(question => answers[question.id]?.selected.length || answers[question.id]?.custom?.trim())
  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await work(); close() }
    catch (e) { setError(problem(e, '无法提交，请重试。')) }
    finally { setBusy(false) }
  }
  return <Sheet title={t('助手需要你的确认')} onClose={close} raised={64}><SheetScroll>
    {from}
    {pending.questions.map(question => {
      const a = answers[question.id] ?? { id: question.id, selected: [] }
      return <View key={question.id} style={{ gap: 8 }}>
        {!!question.header && <Text style={s.caption}>{question.header}</Text>}
        <Text style={[s.body, { fontWeight: '600' }]}>{t(question.question)}</Text>
        <Hint>{question.detail}</Hint>
        {question.options?.map(option => {
          const active = a.selected.includes(option.label)
          return <Pressable accessibilityRole={question.multiSelect ? 'checkbox' : 'radio'} accessibilityState={{ checked: active }}
            key={option.label} style={[s.row, { padding: 10, minHeight: 45, borderRadius: 13, backgroundColor: active ? wash : glass }]} onPress={() => {
              const selected = active ? a.selected.filter(label => label !== option.label) : question.multiSelect ? [...a.selected, option.label] : [option.label]
              setAnswers(previous => ({ ...previous, [question.id]: { ...a, selected, ...(!question.multiSelect && { custom: '' }) } }))
            }}>
            <View style={{ width: 19, height: 19, borderRadius: question.multiSelect ? 5 : 10, borderWidth: 1.5,
              borderColor: active ? accent : '#92969d', alignItems: 'center', justifyContent: 'center' }}>
              {active && (question.multiSelect ? <Check size={12} color={accent} strokeWidth={2.4} />
                : <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: accent }} />)}
            </View>
            <View style={{ flex: 1 }}><Text style={{ color: ink, fontSize: 15 }}>{t(option.label)}</Text><Hint>{t(option.description ?? '')}</Hint></View>
          </Pressable>
        })}
        <Field label={t(question.options?.length ? '其他答案' : '你的回答')} multiline style={{ minHeight: 54 }} value={a.custom ?? ''} onChangeText={custom =>
          setAnswers(previous => ({ ...previous, [question.id]: { ...a, custom, ...(!question.multiSelect && { selected: [] }) } }))} />
      </View>
    })}
    <Button primary label={t('提交答案')} busy={busy} disabled={!complete} onPress={() => run(() => submit(pending.questions.map(question => answers[question.id])))} />
    <Button label={t('取消此次提问')} disabled={busy} onPress={() => run(cancel)} />
    <Hint error>{t(error)}</Hint>
  </SheetScroll></Sheet>
}
