/** A message waiting for the owner to send it, as the Host saved it: an approval request with
 *  its ID and the hash of this version. It comes only in the chat's own state from the Host
 *  (`drafts.state` and the transcript page), never from a tool result, so no model can make one. */
export type SavedDraft = DraftText & { id: string; hash: string; account?: string; attachments?: string[]; fixed?: string[]; reason?: string
  /** The scheduled task that sends it, and who its messages can always go to if the owner says so. */
  scheduled?: string; always?: string }
export type DraftText = { to: string; cc?: string; bcc?: string; subject?: string; body: string }
export const draftFields = ['to', 'cc', 'bcc', 'subject', 'body'] as const

export function draftText(draft: DraftText): DraftText {
  return Object.fromEntries(draftFields.filter(field => field === 'to' || field === 'body' || draft[field]).map(field => [field, draft[field] ?? ''])) as DraftText
}

/** The owner's answer. Send is the approval, so it has the text on the screen and the version it was made from. */
export function draftAnswer(draft: SavedDraft, text?: DraftText, always = false) {
  return { path: '/v1/approvals/' + encodeURIComponent(draft.id), body: text ? { allow: true, hash: draft.hash, draft: draftText(text), ...(always && { always }) } : { allow: false, hash: draft.hash } }
}

/** Save keeps the text on the Host. The message goes on waiting, as a new version. */
export function draftSave(draft: SavedDraft, text: DraftText) {
  return { path: '/v1/approvals/' + encodeURIComponent(draft.id) + '/draft', body: { hash: draft.hash, draft: draftText(text) } }
}

/** What the owner can write into: a mail can also get a copy recipient or a subject that it does not have yet. */
export const editableFields = (draft: SavedDraft) => draftFields.filter(field => !draft.fixed?.includes(field) && (draft[field] || field === 'body' || !draft.fixed?.length && field !== 'bcc'))
/** For the people whom the Host named. With others it would be for those, so Always is not offered then. */
export const canAlways = (draft: SavedDraft, text: DraftText) => !!draft.always && (['to', 'cc', 'bcc'] as const).every(field => (text[field] ?? '') === (draft[field] ?? ''))
export const canSend = (draft: SavedDraft, text: DraftText) => !!(draft.fixed?.length ? text.body : text.to).trim()
/** What the Host said about a text that it did not take. */
export const draftProblem = (error: unknown) => error instanceof Error && error.message === 'invalid_address' ? 'Check the addresses. One of them is not a mail address.' : 'This could not be saved or sent. Try again.'

// Edits outlive the card, because a chat can be left before sending.
const edits = new Map<string, DraftText>()
const editKey = (draft: SavedDraft) => draft.id + '/' + draft.hash
export const hasEdits = (draft: SavedDraft) => edits.has(editKey(draft))
export const editedDraft = (draft: SavedDraft) => edits.get(editKey(draft)) ?? draftText(draft)
export function keepDraft(draft: SavedDraft, text: DraftText | undefined) {
  if (text) edits.set(editKey(draft), text)
  else edits.delete(editKey(draft))
}
