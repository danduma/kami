import { postCalls } from '../api/controller'
import { ApprovalBody } from '../chat/cards/ApprovalCard'
import { confirmsRule } from '../chat/cards/approval'
import { DraftBody } from '../chat/cards/DraftCard'
import { PostReview } from '../chat/cards/PostCard'
import { ApprovalPanel } from '../chat/PermissionControls'
import { QuestionPanel } from '../chat/QuestionPanel'
import type { ReviewItem } from './review'

/** All of one request, with the buttons that answer it. Its title stands above. */
export function RequestBody({ item: { title, chat, approval, question }, userId, refresh, titled }: { item: ReviewItem; userId: string; refresh: () => Promise<void>; /** The line above already shows its title. */ titled?: boolean }) {
  return <>
    {approval && confirmsRule(approval) && !(titled && approval.title === title) && <strong>{approval.title}</strong>}
    {approval?.draft ? <DraftBody key={approval.draft.hash} draft={approval.draft} userId={userId} /> : approval?.post ? <PostReview post={approval.post} userId={userId} calls={postCalls(userId)} />
      : approval ? <ApprovalBody key={approval.hash} request={approval} userId={userId} refresh={refresh} />
      : question?.approval ? <ApprovalPanel bare item={question} userId={userId} sessionId={chat} /> : question && <QuestionPanel item={question} userId={userId} sessionId={chat} />}
  </>
}
