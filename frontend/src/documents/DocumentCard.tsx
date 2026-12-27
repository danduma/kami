import { useState } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import { FileIcon } from '../files/FileIcon'
import { useLocale } from '../locale'
import { documentFile, saveFile } from './download'
import { openDocument, opensHere, type OpenedDocument } from './open'
import { documentTitle } from './text'
import './documents.css'

/** In a chat: something that Kami made. It opens here, and lies in Documents. */
export function DocumentCard({ userId, document, description }: { userId: string; document: OpenedDocument; description?: string }) {
  const { t } = useLocale(), here = opensHere(document)
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  async function press() {
    if (here) { openDocument(document); return }
    setBusy(true); setFailed(false)
    try { saveFile(await documentFile(userId, document), document.name) } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <button type="button" className="document-card" disabled={busy} onClick={() => void press()}>
    <FileIcon name={document.name} />
    <span><strong>{documentTitle(document.name)}</strong><small role={failed ? 'alert' : undefined}>{failed ? t('File unavailable.') : description || t('Saved in Documents')}</small></span>
    <b>{busy ? <LoaderCircle size={16} className="spinner" /> : here ? t('Open') : <Download size={17} aria-label={t('Download')} />}</b>
  </button>
}
