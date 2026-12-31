import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, Text, View } from 'react-native'
import { CalendarClock, Hammer, Lightbulb, ShieldAlert } from 'lucide-react-native'
import { reviewText } from '../../../frontend/src/agents/review'
import { approvalTitle, ChatApprovals, confirmsRule, foldedDetail, splitDetail, visibleApprovals, type SavedApproval } from '../../../frontend/src/chat/cards/approval'
import { eventAction, eventNotes, eventRows, eventText, type SavedEvent } from '../../../frontend/src/chat/cards/event'
import type { TranscriptCache } from '../../../frontend/src/chat/transcriptCache'
import type { Controller } from '../api'
import { useLocale } from '../locale'
import { accent, Button, Hint, s, wash } from '../ui'
import { TextAction } from '../extensions/shared'
import { changesKami } from '../../../frontend/src/self/changes'
import { selfText } from '../../../frontend/src/self/words'
import { ChangeFacts, ChangePlaces } from '../self/ChangeFacts'
import { chatGap } from '../chatAppearance'
import { Arrivals, Grow } from '../motion'
import { CardFrame } from './CardView'
import { LessonBody } from './LessonCard'
import { lessonText } from '../../../frontend/src/chat/cards/lesson'

export function WaitingApprovalCards({ chat, api, cache, drafts }: { chat: string; api: Controller; cache: TranscriptCache; drafts?: readonly { id: string }[] }) {
  const { t } = useLocale()
  const list = useMemo(() => new ChatApprovals(chat, () => api.waiting()), [chat, api])
  const state = useSyncExternalStore(list.subscribe, list.get)
  useEffect(() => list.follow(cache), [list, cache])
  return <>
    {state.error && <Grow after={chatGap}><View style={[s.row, { justifyContent: 'space-between' }]}><View style={{ flex: 1 }}><Hint>{t('Could not check whether something waits for your approval.')}</Hint></View><TextAction label="Retry" onPress={() => void list.refresh()} /></View></Grow>}
    <Arrivals after={chatGap} items={visibleApprovals(state.requests, drafts).map(request =>
      ({ key: request.id, place: request.id, node: <ApprovalCard key={request.hash} request={request} api={api} refresh={list.refresh} /> }))} />
  </>
}

function ApprovalCard({ request, api, refresh }: { request: SavedApproval; api: Controller; refresh: () => Promise<void> }) {
  const { t, language } = useLocale(), rule = confirmsRule(request), decision = useDecision(request, api, refresh)
  if (request.lesson) return <CardFrame icon={Lightbulb} title={lessonText(language, 'ask')}>
    <Text selectable style={[s.body, { fontWeight: '600' }]}>{request.title}</Text>
    <LessonBody request={request} lesson={request.lesson} api={api} refresh={refresh} />
  </CardFrame>
  return <CardFrame icon={changesKami(request) ? Hammer : request.event ? CalendarClock : ShieldAlert} title={rule ? t('Who may do what') : approvalTitle(request, language)} note={[request.event?.account, request.scheduled && reviewText(language, 'task', request.scheduled)].filter(Boolean).join(' · ')}>
    {rule && <Text selectable style={s.body}>{request.title}</Text>}
    <ApprovalWords request={request} />
    <ApprovalButtons request={request} decision={decision} />
  </CardFrame>
}

export function useDecision(request: SavedApproval, api: Controller, refresh: () => Promise<void>) {
  const held = useRef(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function decide(allow: boolean, always?: boolean) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    try { await api.answerApproval(request, allow, always); await refresh() }
    catch { setError('The decision could not be sent. Try again.'); await refresh(); held.current = false; setBusy(false) }
  }
  return { busy, error, decide }
}

/** The entry of a calendar as the owner would say it. */
function EventWords({ event }: { event: SavedEvent }) {
  const { language } = useLocale()
  return <View style={{ gap: 8 }}>
    {eventRows(event, language).map(({ key, text, before }) => <View key={key}><Text style={s.meta}>{eventText(language, key)}</Text><Text selectable style={s.body}>{text}</Text>{before !== undefined && <Text style={s.meta}>{eventText(language, 'before', before)}</Text>}</View>)}
    {eventNotes(event, language).map(line => <Text key={line} style={s.meta}>{line}</Text>)}
  </View>
}

/** What will be done. The title above it asks the question. */
export function ApprovalWords({ request }: { request: SavedApproval }) {
  const { t, language } = useLocale(), rule = confirmsRule(request), kami = changesKami(request), plain = rule || !!kami, [whole, setWhole] = useState(false), [exactly, setExactly] = useState(false)
  const { event, anywhere } = request, { plain: said, exact } = splitDetail(request.detail ?? '')
  const detail = event ? '' : kami === 'install' && request.change ? request.change.said || request.change.plan || '' : said, shown = whole || rule ? detail : foldedDetail(detail)
  return <>
    {!!request.reason && <Text selectable style={s.body}>{request.reason}</Text>}
    {!!event && <EventWords event={event} />}
    {!!shown && <View style={!plain && { padding: 12, borderRadius: 12, backgroundColor: wash }}><Text selectable style={s.body}>{shown}</Text></View>}
    {shown !== detail && <Pressable accessibilityRole="button" onPress={() => setWhole(true)} hitSlop={10} style={({ pressed }) => pressed && s.pressed}><Text style={[s.body, { color: accent, fontWeight: '600' }]}>{t('Show everything')}</Text></Pressable>}
    {kami === 'make' && !!request.change && <ChangePlaces change={request.change} />}
    {kami === 'install' && !!request.change && <ChangeFacts change={request.change} />}
    {!!exact && !exactly && <Pressable accessibilityRole="button" onPress={() => setExactly(true)} hitSlop={10} style={({ pressed }) => pressed && s.pressed}><Text style={[s.body, { color: accent, fontWeight: '600' }]}>{eventText(language, 'exact')}</Text></Pressable>}
    {exactly && <View style={{ padding: 12, borderRadius: 12, backgroundColor: wash }}><Text selectable style={s.body}>{exact}</Text></View>}
    <Hint>{kami ? selfText(language, kami === 'make' ? 'makeHint' : 'installHint') : rule ? t('To change it, tell Kami in this chat.') : request.always ? reviewText(language, 'covers', request.always) : anywhere === 'events' ? eventText(language, 'covers') : t('Allow once applies to this operation only.')}</Hint>
  </>
}

export function ApprovalButtons({ request, decision: { busy, error, decide } }: { request: SavedApproval; decision: ReturnType<typeof useDecision> }) {
  const { t, language } = useLocale(), kami = changesKami(request)
  return <View style={{ gap: 8 }}>
    {!!error && <Hint error>{t(error)}</Hint>}
    <Button primary label={kami ? selfText(language, kami) : request.event ? eventAction(language, request.event) : t(confirmsRule(request) ? 'Confirm' : 'Allow once')} busy={busy} disabled={busy} onPress={() => void decide(true)} />
    {!!(request.always || request.anywhere) && <Button label={request.always ? reviewText(language, 'always') : eventText(language, 'always')} disabled={busy} onPress={() => void decide(true, true)} />}
    <Button label={kami ? selfText(language, kami === 'make' ? 'no' : 'later') : t('Don’t allow')} disabled={busy} onPress={() => void decide(false)} />
  </View>
}
