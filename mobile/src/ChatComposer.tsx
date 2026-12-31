import { effortName, keptEffort, routeEfforts } from '../../frontend/src/settings/effort'
import { useState, type ComponentRef, type ReactNode, type Ref } from 'react'
import { Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { Camera, ChevronDown, FileText, Images, X } from 'lucide-react-native'
import type { ChatQuestion, Route, RouteOption } from '../../frontend/src/api/routeCalls'
import { chatRouteState, chosenModel, healthText, modelChoices, nativeRoute, optionFor, routeOf, waitingText } from '../../frontend/src/agents/routes'
import { useRoutes } from '../../frontend/src/agents/useRoutes'
import { Choice } from './extensions/Choice'
import { EffortSlider } from './EffortSlider'
import { FileIcon } from './FileIcon'
import type { LibraryEntry } from './library'
import { useLocale } from './locale'
import { dark } from './theme'
import { Appear, Arrivals, LiveContext } from './motion'
import { accent, Button, edge, Hint, IconButton, ink, muted, Panel, s, Sheet, SheetScroll, TintIcon } from './ui'
import { SideScroll } from './WorkspaceGestures'

type Props = TextInputProps & { inputRef?: Ref<ComponentRef<typeof TextInput>>; children: ReactNode; /** Stands before the text, and makes the box one row with everything in it. */ start?: ReactNode; /** Lies in the box over the text. */ above?: ReactNode }

export function ChatComposer({ inputRef, start, above, children, style, ...input }: Props) {
  if (start) return <View style={[composerStyles.composer, composerStyles.slim]}>{above}<View style={composerStyles.row}>
    {start}<TextInput ref={inputRef} multiline placeholderTextColor={muted} {...input} style={[composerStyles.input, composerStyles.words, style]} />{children}
  </View></View>
  return <View style={composerStyles.composer}>{above}
    <TextInput ref={inputRef} multiline placeholderTextColor={muted} {...input} style={[composerStyles.input, style]} />
    <View style={composerStyles.toolbar}>{children}</View>
  </View>
}

const always = () => true
/** What goes along with the message, as part of the message box. The box opens for it and closes after it. */
export function DraftAttachments({ items, remove }: { items: LibraryEntry[]; remove: (id: string) => void }) {
  const { t } = useLocale()
  return <LiveContext value={always}><Arrivals items={items.length ? [{ key: 'files', node: <SideScroll keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={composerStyles.files}>
    {items.map(item => <Appear key={item.id} as="pop" style={[composerStyles.file, item.kind === 'file' && composerStyles.document]}>
      {item.kind === 'image' ? <Image accessibilityLabel={item.name} source={{ uri: item.uri }} resizeMethod="resize" style={{ width: '100%', height: '100%' }} />
        : <><FileIcon name={item.name} size={32} /><Text style={composerStyles.fileName} numberOfLines={2}>{item.name}</Text></>}
      <Pressable accessibilityRole="button" accessibilityLabel={t('移除') + ' ' + item.name} hitSlop={10} onPress={() => remove(item.id)} style={composerStyles.remove}><X size={13} strokeWidth={2.6} color="#fff" /></Pressable>
    </Appear>)}
  </SideScroll> }] : []} /></LiveContext>
}

export function AttachmentToolbarSheet({ close, camera, photos, files }: { close: () => void; camera: () => void; photos: () => void; files: () => void }) {
  const { t } = useLocale()
  return <Sheet title={t('工具栏')} raised={122} onClose={close}>{afterClose => <SheetScroll>
    <Panel style={{ paddingHorizontal: 12, paddingVertical: 2, gap: 0 }}>
      {([
        ['拍照', Camera, camera],
        ['相册', Images, photos],
        ['文件', FileText, files],
      ] as const).map(([label, Icon, action], index) => <Pressable key={label} accessibilityRole="button" onPress={() => afterClose(action)}
        style={[s.row, { minHeight: 52 }, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: edge }]}>
        <TintIcon background="#f1f2f3"><Icon color={ink} size={20} strokeWidth={1.8} /></TintIcon>
        <Text style={s.body}>{t(label)}</Text>
      </Pressable>)}
    </Panel>
  </SheetScroll>}</Sheet>
}

/** Chooses the harness of one chat: Kami's own, Kami's automatic choice or a coding agent's account, with its model and effort.
 * Nothing is saved here; the sheet applies the choice. */
export function ChatRouteChoice({ options, value, disabled, onChange }: { options: readonly RouteOption[]; value: Route; disabled?: boolean; onChange: (route: Route) => void }) {
  const { t, language } = useLocale()
  const clis = options.filter(option => option.engine === 'cli')
  if (!clis.length) return null
  const chosen = optionFor(options, value), cli = chosen?.engine === 'cli' ? chosen : undefined
  return <View style={{ gap: 10 }}>
    <Choice label="Harness" value={value.engine === 'auto' ? 'auto' : cli ? cli.id : 'native'} disabled={disabled} onChange={next => {
      const option = clis.find(item => item.id === next)
      onChange(next === 'auto' ? { engine: 'auto' } : option ? routeOf(option) : nativeRoute)
    }} options={[{ value: 'native', label: 'Kami, with the chat’s model' }, { value: 'auto', label: 'Automatic' },
      ...clis.map(option => ({ value: option.id, label: option.label + (option.health === 'ready' ? '' : ' · ' + healthText(option, t, language)) }))]} />
    {cli && !!cli.models?.length && <Choice label="Model" value={chosenModel(value)} disabled={disabled} onChange={model => onChange(routeOf(cli, model, keptEffort(value.effort, cli, model)))}
      options={modelChoices(cli, t).map(item => ({ value: item.id, label: item.name }))} />}
    {cli && <EffortSlider label="Effort" value={value.effort ?? ''} disabled={disabled} onChange={effort => onChange(routeOf(cli, value.model, effort))}
      options={[{ value: '', label: t('Default') }, ...routeEfforts(cli, value.model).map(effort => ({ value: effort, label: effortName(effort, t) }))]} />}
  </View>
}

/** Who writes the next answer, always in view above the message box. A tap changes it. */
export function AnswersWith({ name, onPress }: { name: string; onPress: () => void }) {
  const { t } = useLocale()
  return <Pressable accessibilityRole="button" accessibilityLabel={t('选择模型') + ': ' + name} hitSlop={{ top: 8, bottom: 4, left: 8, right: 8 }} onPress={onPress}
    style={({ pressed }) => [composerStyles.note, composerStyles.answers, pressed && s.pressed]}>
    <Text numberOfLines={1} style={[s.meta, { flexShrink: 1 }]}>{name}</Text><ChevronDown size={14} color={muted} />
  </Pressable>
}

/** What answered the chat if it moved, a switch that waits for the running turn, and a chat that no harness can answer. */
export function ChatRouteState({ chat }: { chat: string }) {
  const { t, language } = useLocale(), { view, waiting } = useRoutes(chat), state = chatRouteState(view, t)
  if (!state || !state.pending && !state.moved && !waiting) return null
  return <View accessibilityLiveRegion="polite" style={[composerStyles.note, { gap: 2 }]}>
    {state.moved && <Text style={s.meta}>{t('Answered by {name}', { name: state.active })} · {state.reason}</Text>}
    {!!state.pending && <Text style={s.meta}>{t('Switches to {name} after this turn', { name: state.pending })}</Text>}
    {waiting && <Text style={s.meta}>{waitingText(waiting, t, language)}</Text>}
  </View>
}

/** Questions that a chat's harness asks the owner. */
export function RouteQuestionCards({ chat }: { chat: string }) {
  const { view } = useRoutes(chat), questions = view?.chat?.questions ?? []
  return <>{questions.map(question => <RouteQuestionCard key={question.id} chat={chat} question={question} />)}</>
}

function RouteQuestionCard({ chat, question }: { chat: string; question: ChatQuestion }) {
  const { t } = useLocale(), { manager } = useRoutes(chat)
  const [text, setText] = useState(''), [sending, setSending] = useState(false), [error, setError] = useState('')
  async function answer(value: string) {
    if (!value.trim() || sending || !manager) return
    setSending(true); setError('')
    try { await manager.answer(chat, question.id, value.trim()) }
    catch { setError(t('The answer could not be sent. Try again.')); setSending(false) }
  }
  return <Panel style={{ gap: 8, padding: 12 }}>
    <Text style={[s.body, { fontWeight: '600' }]}>{question.title}</Text>
    {!!question.options?.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{question.options.map(option =>
      <Button key={option} label={option} disabled={sending} onPress={() => { void answer(option) }} />)}</View>}
    <View style={[s.row, { gap: 6 }]}>
      <TextInput accessibilityLabel={t('Your answer')} placeholder={t('Your answer')} placeholderTextColor={muted} value={text} editable={!sending} maxLength={2000}
        onChangeText={setText} onSubmitEditing={() => { void answer(text) }} style={[s.field, { flex: 1 }]} />
      <Button label={t('Send')} disabled={sending || !text.trim()} onPress={() => { void answer(text) }} />
    </View>
    <Hint error>{error}</Hint>
  </Panel>
}

export const composerStyles = StyleSheet.create({
  shell: { gap: 7, paddingHorizontal: 14, paddingBottom: 1, alignSelf: 'center', width: '100%', maxWidth: 760 },
  composer: { backgroundColor: dark ? '#f1f1f2' : '#fff', borderRadius: 26, padding: 8, gap: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: '#d1d4d8', boxShadow: '0 4px 20px rgba(23,25,28,0.1)' },
  // Words over the chat need a ground of their own.
  note: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 15, backgroundColor: '#fff', borderWidth: StyleSheet.hairlineWidth, borderColor: '#d1d4d8' },
  answers: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  input: { minHeight: 42, maxHeight: 124, fontSize: 16, lineHeight: 22, color: ink, paddingHorizontal: 10, paddingVertical: 8 },
  // The controls stay at the last line while the text grows.
  slim: { padding: 4, gap: 0, borderRadius: 27 }, row: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 }, words: { flex: 1, minHeight: 44, paddingVertical: 11, paddingHorizontal: 6 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolButton: { backgroundColor: 'transparent' },
  send: { backgroundColor: accent },
  files: { flexDirection: 'row', gap: 8, padding: 6, paddingBottom: 4 },
  file: { width: 72, height: 72, borderRadius: 17, overflow: 'hidden', backgroundColor: '#f1f2f3' },
  document: { width: 176, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, paddingRight: 30 },
  fileName: { flexShrink: 1, color: ink, fontSize: 13, lineHeight: 17 },
  remove: { position: 'absolute', top: 5, right: 5, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(20,22,25,0.62)' },
})
