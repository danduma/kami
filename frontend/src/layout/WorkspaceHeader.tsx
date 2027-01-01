import type { ReactNode } from 'react'
import { useLocale } from '../locale'
/** The top of a page or chat. With `face` it floats over the chat as on the phone: the face in the middle, and the name below it. */
export function WorkspaceHeader({ title, name, onTitle, face, plate, start, actions }: { title: string; /** The title is a button for this. */ onTitle?: () => void; /** What the owner named, in place of a title of Kami's own. */ name?: string; face?: ReactNode; /** In place of the name. */ plate?: ReactNode; start?: ReactNode; actions?: ReactNode }) {
  const { t } = useLocale(), shown = name ?? t(title)
  return <header className={face ? 'workspace-header has-face' : 'workspace-header'}>
    <div className="workspace-header-start">{start ?? <span className="workspace-label" />}</div>
    <div className="workspace-breadcrumb">{face}{plate ?? (onTitle ? <button type="button" className="workspace-title" aria-haspopup="dialog" onClick={onTitle}><strong>{shown}</strong></button> : (shown || !face) && <strong title={shown}>{shown}</strong>)}</div>
    <div className="workspace-header-actions">{actions}</div>
  </header>
}
