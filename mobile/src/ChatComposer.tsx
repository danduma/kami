import { effortName, keptEffort, routeEfforts } from '../../frontend/src/settings/effort'
import { useState, type ComponentRef, type ReactNode, type Ref } from 'react'
import { Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { ChevronDown, FileText, ImagePlus, Images, X } from 'lucide-react-native'
import type { ChatQuestion, Route, RouteOption } from '../../frontend/src/api/routeCalls'
import { chatRouteState, chosenModel, healthText, modelChoices, nativeRoute, optionFor, routeOf, waitingText } from '../../frontend/src/agents/routes'
import { useRoutes } from '../../frontend/src/agents/useRoutes'
import { Choice } from './extensions/Choice'
import { EffortSlider } from './EffortSlider'
import { FileIcon } from './FileIcon'
import type { LibraryEntry } from './library'
import { useLocale } from './locale'
import { dark } from './theme'
import { accent, Button, edge, glass, Hint, IconButton, ink, muted, Panel, s, Sheet, SheetScroll, TintIcon } from './ui'
import { SideScroll } from './WorkspaceGestures'

type Props = TextInputProps & { inputRef?: Ref<ComponentRef<typeof TextInput>>; children: ReactNode; /** Stands before the text, and makes the box one row with everything in it. */ start?: ReactNode }

export function ChatComposer({ inputRef, start, children, style, ...input }: Props) {
  if (start) return <View style={[composerStyles.composer, composerStyles.row]}>
    {start}<TextInput ref={inputRef} multiline placeholderTextColor={muted} {...input} style={[composerStyles.input, composerStyles.words, style]} />{children}
  </View>
  return <View style={composerStyles.composer}>
    <TextInput ref={inputRef} multiline placeholderTextColor={muted} {...input} style={[composerStyles.input, style]} />
    <View style={composerStyles.toolbar}>{children}</View>
  </View>
}

export function DraftAttachments({ items, remove }: { items: LibraryEntry[]; remove: (id: string) => void }) {
  const { t } = useLocale()
  if (!items.length) return null
  return <View style={composerStyles.draftRail}>
    <Text style={s.caption}>{t('草稿')} ({items.length})</Text>
    <SideScroll keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: 'center', gap: 6 }}>
      {items.map(item => <View key={item.id} style={composerStyles.chip}>
        {item.kind === 'image' ? <Image source={{ uri: item.uri }} style={{ width: 29, height: 29, borderRadius: 7 }} /> : <FileIcon name={item.name} size={29} />}
        <Text style={composerStyles.chipName} numberOfLines={1}>{item.name}</Text>
        <IconButton label={t('移除') + ' ' + item.name} onPress={() => remove(item.id)}><X size={15} color={muted} /></IconButton>
      </View>)}
    </SideScroll>
  </View>
}

export function AttachmentToolbarSheet({ close, photos, images, files }: { close: () => void; photos: () => void; images: () => void; files: () => void }) {
  const { t } = useLocale()
  return <Sheet title={t('工具栏')} raised={122} onClose={close}>{afterClose => <SheetScroll>
    <Panel style={{ paddingHorizontal: 12, paddingVertical: 2, gap: 0 }}>
      {([
        ['相册', ImagePlus, photos],
        ['图片', Images, images],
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
  row: { flexDirection: 'row', alignItems: 'flex-end', padding: 4, gap: 2, borderRadius: 27 }, words: { flex: 1, minHeight: 44, paddingVertical: 11, paddingHorizontal: 6 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolButton: { backgroundColor: 'transparent' },
  send: { backgroundColor: accent },
  draftRail: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderRadius: 17, borderWidth: 1, borderColor: '#fff', backgroundColor: glass },
  chip: { flexDirection: 'row', alignItems: 'center', maxWidth: 166, borderRadius: 13, paddingLeft: 8, gap: 5, backgroundColor: '#f1f2f3' },
  chipName: { flexShrink: 1, color: ink, fontSize: 12 },
})
