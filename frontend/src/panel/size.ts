/** What can be given a width beside the page: Kami's work, a document or app beside the chat, and the chat of an app beside the app. */
export type Side = 'work' | 'part' | 'talk'
/** A document or app takes a part of the place beside the sidebar, and the others a fixed width. What is beside them always keeps enough to be read. */
export const chatRoom = 400
export const fixedWidth = { work: { min: 280, usual: 340, max: 480 }, talk: { min: 320, usual: 420, max: 900 } }
export const partWidth = { min: 420, usual: .56 }

export function panelWidth(kind: Side, room: number, wanted: number) {
  const most = Math.max(kind === 'part' ? partWidth.min : fixedWidth[kind].min, room - chatRoom)
  return kind === 'part' ? Math.round(Math.min(most, Math.max(partWidth.min, wanted * room))) : Math.round(Math.min(most, fixedWidth[kind].max, Math.max(fixedWidth[kind].min, wanted)))
}
/** What is kept of a width that the owner chose. */
export const wantedOf = (kind: Side, width: number, room: number) => kind === 'part' ? width / room : width
export const savedWanted = (kind: Side, saved: string | null) => {
  const value = Number(saved), fixed = kind === 'part' ? undefined : fixedWidth[kind]
  return saved && Number.isFinite(value) && (fixed ? value >= fixed.min && value <= fixed.max : value > .2 && value < .9) ? value : fixed?.usual ?? partWidth.usual
}
