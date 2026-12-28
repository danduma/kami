/** The width of the panel. A document or app takes a part of the place beside the sidebar, and the work a fixed width. The chat always keeps enough to be read. */
export const chatRoom = 400
export const workWidth = { min: 280, usual: 340, max: 480 }
export const partWidth = { min: 420, usual: .56 }

export function panelWidth(kind: 'work' | 'part', room: number, wanted: number) {
  const most = Math.max(kind === 'work' ? workWidth.min : partWidth.min, room - chatRoom)
  return kind === 'work' ? Math.round(Math.min(most, workWidth.max, Math.max(workWidth.min, wanted))) : Math.round(Math.min(most, Math.max(partWidth.min, wanted * room)))
}
/** What is kept of a width that the owner chose. */
export const wantedOf = (kind: 'work' | 'part', width: number, room: number) => kind === 'work' ? width : width / room
export const savedWanted = (kind: 'work' | 'part', saved: string | null) => {
  const value = Number(saved)
  return saved && Number.isFinite(value) && (kind === 'work' ? value >= workWidth.min && value <= workWidth.max : value > .2 && value < .9) ? value : kind === 'work' ? workWidth.usual : partWidth.usual
}
