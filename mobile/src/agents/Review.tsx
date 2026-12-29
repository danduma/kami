import { useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { reviewText, type ReviewItem } from '../../../frontend/src/agents/review'
import { waitingTitle } from '../../../frontend/src/agents/waiting'
import { approvalTitle, confirmsRule } from '../../../frontend/src/chat/cards/approval'
import type { Controller } from '../api'
import { ApprovalButtons, ApprovalWords, useDecision } from '../cards/ApprovalCard'
import { DraftBody } from '../cards/DraftCard'
import { LessonBody } from '../cards/LessonCard'
import { PostReview } from '../cards/PostCard'
import { QuestionSheet } from '../ChatSheets'
import { useLocale } from '../locale'
import { Appear } from '../motion'
import { ApprovalSheet } from '../PermissionSheets'
import { accent, ink, muted, s, Sheet, SheetScroll } from '../ui'
import { BellContext } from './Bell'

/** Says above the message box what waits for the owner but is not in sight, and opens it over the chat. */
export function ReviewLine({ waiting }: { waiting: readonly ReviewItem[] }) {
  const { language } = useLocale(), { onOpen } = useContext(BellContext)!, [first] = waiting, review = reviewText(language, 'review')
  return <Appear><Pressable testID="review-line" accessibilityRole="button" accessibilityLabel={review + ': ' + waitingTitle(first, language)} onPress={() => onOpen(first)} style={({ pressed }) => [styles.line, pressed && { backgroundColor: '#e3e5e8' }]}>
    <Text numberOfLines={1} style={styles.title}>{waitingTitle(first, language)}</Text>{waiting.length > 1 && <Text style={styles.more}>+{waiting.length - 1}</Text>}<Text style={styles.review}>{review}</Text>
  </Pressable></Appear>
}

/** One request over the page that the owner is on. It closes when the request is answered, here or on another device. */
export function ReviewSheet({ id, api, place, onChat, close }: { id: string; api: Controller; place: (chat: string) => string; onChat: (item: ReviewItem) => void; close: () => void }) {
  const { t, language } = useLocale(), { list } = useContext(BellContext)!, { items } = useSyncExternalStore(list.subscribe, list.get)
  const now = items.find((item): item is ReviewItem => item.key === id && item.kind !== 'sign-in'), kept = useRef(now), gone = !now
  if (now) kept.current = now
  // It stays as it was while its sheet goes away.
  const item = kept.current, ended = gone && (!item || !!item.question)
  useEffect(() => { if (ended) close() }, [ended, close])
  if (!item || ended) return null
  const { approval, question } = item, name = place(item.chat)
  const from = (leave: (then: () => void) => void, more?: ReactNode) => <View style={{ gap: 4 }}>
    {more}<View style={[s.row, { flexWrap: 'wrap', gap: 10 }]}>{!!name && <Text style={s.meta}>{name}</Text>}
      <Pressable accessibilityRole="button" hitSlop={10} onPress={() => leave(() => onChat(item))} style={({ pressed }) => pressed && s.pressed}><Text style={styles.link}>{t('Open chat')}</Text></Pressable></View></View>
  const away = (then: () => void) => { close(); then() }
  if (question?.approval) return <ApprovalSheet item={question} close={close} from={from(away)} decide={async decision => { await api.answer(item.chat, question.callId, [{ id: 'approval', selected: [decision] }]); await list.refresh() }} />
  if (question) return <QuestionSheet pending={question} close={close} from={from(away)} submit={async answers => { await api.answer(item.chat, question.callId, answers); await list.refresh() }} cancel={() => api.cancelQuestion(item.chat, question.callId)} />
  if (!approval) return null
  const { draft, post, lesson } = approval, rule = confirmsRule(approval)
  const task = !!approval.scheduled && <Text style={s.meta}>{reviewText(language, 'task', approval.scheduled)}</Text>
  return <Sheet title={draft ? reviewText(language, 'send') : post ? reviewText(language, 'post') : rule ? t('Who may do what') : approvalTitle(approval, language)} onClose={close}>{afterClose => <>
    <Gone gone={gone} leave={() => afterClose(() => {})} />
    <SheetScroll>
      {from(afterClose, <>{!!draft?.account && <Text style={s.meta}>{t('From {account}', { account: draft.account })}</Text>}{!!approval.event?.account && <Text style={s.meta}>{approval.event.account}</Text>}{task}</>)}
      {rule && <Text selectable style={s.body}>{approval.title}</Text>}
      {draft ? <DraftBody key={draft.hash} draft={draft} api={api} answered={() => void list.refresh()} /> : post ? <PostReview post={post} api={api} /> : lesson ? <LessonBody key={approval.hash} request={approval} lesson={lesson} api={api} refresh={list.refresh} /> : <ApprovalWords request={approval} />}
    </SheetScroll>
    {!draft && !post && !lesson && <Buttons key={approval.hash} item={item} api={api} refresh={list.refresh} />}
  </>}</Sheet>
}
function Gone({ gone, leave }: { gone: boolean; leave: () => void }) {
  useEffect(() => { if (gone) leave() }, [gone])
  return null
}
/** They stay in sight below a long request. */
function Buttons({ item, api, refresh }: { item: ReviewItem; api: Controller; refresh: () => Promise<void> }) {
  const decision = useDecision(item.approval!, api, refresh)
  return <View style={{ paddingTop: 10, paddingBottom: 14 }}><ApprovalButtons request={item.approval!} decision={decision} /></View>
}

const styles = StyleSheet.create({
  // The message box lies over its lower half, as if it grew out of it.
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: -26, paddingHorizontal: 20, paddingTop: 11, paddingBottom: 37, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: StyleSheet.hairlineWidth, borderColor: '#d1d4d8', backgroundColor: '#ebedef' },
  title: { flex: 1, color: muted, fontSize: 14, lineHeight: 19 }, more: { color: muted, fontSize: 13 }, review: { color: accent, fontSize: 14, fontWeight: '700' },
  link: { color: ink, fontSize: 13, lineHeight: 18, fontWeight: '600', textDecorationLine: 'underline' },
})
