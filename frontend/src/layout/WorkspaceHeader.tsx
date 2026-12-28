import type { ReactNode } from 'react'
import { useLocale } from '../locale'
export function WorkspaceHeader({ title, name, onTitle, start, actions }: { title: string; /** The title is a button for this. */ onTitle?: () => void; /** What the owner named, in place of a title of Kami's own. */ name?: string; start?: ReactNode; actions?: ReactNode }) {
  const { t } = useLocale()
  return <header className="workspace-header">
    <div className="workspace-header-start">{start ?? <span className="workspace-label" />}</div>
    <div className="workspace-breadcrumb">{onTitle ? <button type="button" className="workspace-title" aria-haspopup="dialog" onClick={onTitle}><strong>{name ?? t(title)}</strong></button> : <strong title={name ?? t(title)}>{name ?? t(title)}</strong>}</div>
    <div className="workspace-header-actions">{actions}</div>
  </header>
}
