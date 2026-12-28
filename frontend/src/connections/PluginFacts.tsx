import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLocale } from '../locale'
import { trusts } from './market'
import './connect.css'

export function Steps({ steps, help, children }: { steps: string[]; help?: string; children?: ReactNode }) {
  const { t } = useLocale()
  return <div className="connection-steps">
    <ol>{steps.map(step => <li key={step}>{t(step)}</li>)}</ol>
    {children}
    {help && <a className="provider-doc-link" href={help} target="_blank" rel="noreferrer">{t('Open the setup page')}<ExternalLink size={13} aria-hidden="true" /></a>}
  </div>
}

/** The setup instructions of something that was added already. They are always there, because a mistake at the
 *  service often shows only later, and they are open until it has worked for the first time. */
export function SetupGuide({ open, children }: { open: boolean; children: ReactNode }) {
  const { t } = useLocale()
  return <details className="connection-guide" open={open || undefined}><summary>{t('Connection setup')}</summary>{children}</details>
}

/** What a plugin that did not come with Kami does with the account. */
export function Trust({ lines }: { lines?: string[] }) {
  const { t } = useLocale()
  if (!lines?.length) return null
  return <details className="connection-trust"><summary>{t('What this plugin does with your account')}</summary>
    <ul>{trusts(lines).map(([what, detail]) => <li key={what + detail}>{t(what)}: <span>{t(detail)}</span></li>)}</ul></details>
}
