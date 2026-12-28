import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'
import { ShieldAlert } from 'lucide-react-native'
import { ChatApprovals, confirmsRule, visibleApprovals, type SavedApproval } from '../../../frontend/src/chat/cards/approval'
import type { TranscriptCache } from '../../../frontend/src/chat/transcriptCache'
import type { Controller } from '../api'
import { useLocale } from '../locale'
import { Button, Hint, s } from '../ui'
import { chatGap } from '../chatAppearance'
import { Arrivals, Grow } from '../motion'
import { CardFrame } from './CardView'

export function WaitingApprovalCards({ chat, api, cache, drafts }: { chat: string; api: Controller; cache: TranscriptCache; drafts?: readonly { id: string }[] }) {
  const { t } = useLocale()
  const list = useMemo(() => new ChatApprovals(chat, () => api.waiting()), [chat, api])
  const state = useSyncExternalStore(list.subscribe, list.get)
  useEffect(() => list.follow(cache), [list, cache])
  return <>
    {state.error && <Grow after={chatGap}><Hint error>{t('Could not load approvals.')}</Hint><Button label={t('Retry')} onPress={() => void list.refresh()} /></Grow>}
    <Arrivals after={chatGap} items={visibleApprovals(state.requests, drafts).map(request =>
      ({ key: request.id, place: request.id, node: <ApprovalCard key={request.hash} request={request} api={api} refresh={list.refresh} /> }))} />
  </>
}

function ApprovalCard({ request, api, refresh }: { request: SavedApproval; api: Controller; refresh: () => Promise<void> }) {
  const { t } = useLocale()
  const held = useRef(false), rule = confirmsRule(request)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function decide(allow: boolean) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    try { await api.answerApproval(request, allow); await refresh() }
    catch { setError('The decision could not be sent. Try again.'); await refresh(); held.current = false; setBusy(false) }
  }
  return <CardFrame icon={ShieldAlert} title={t(rule ? 'Who may do what' : 'Approval required')} note={request.connection}>
    <Text selectable style={s.body}>{request.title}</Text>
    {!!request.reason && <Text selectable style={s.body}>{request.reason}</Text>}
    {!!request.detail && <Text selectable style={s.body}>{request.detail}</Text>}
    <Hint>{t(rule ? 'To change it, tell Kami in this chat.' : 'Allow once applies to this operation only.')}</Hint>
    {!!error && <Hint error>{t(error)}</Hint>}
    <View style={[s.row, { justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
      <Button label={t('Don’t allow')} disabled={busy} onPress={() => void decide(false)} />
      <Button primary label={t(rule ? 'Confirm' : 'Allow once')} busy={busy} disabled={busy} onPress={() => void decide(true)} />
    </View>
  </CardFrame>
}
