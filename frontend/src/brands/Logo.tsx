import { Mail, Plug } from 'lucide-react'
import { logoOf, plainMail } from './logos'

/** A service's or agent's logo beside its name, which people find faster than the name. A service
 *  without a logo gets a plain sign, so that the names stay in line. */
export function Logo({ id, mail = false, size = 20 }: { id: string; mail?: boolean; size?: number }) {
  const paths = logoOf(id, mail)
  if (!paths) { const Plain = plainMail.includes(id) ? Mail : Plug; return <Plain className="brand-logo" size={size - 2} aria-hidden="true" /> }
  return <svg className="brand-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {paths.map((path, index) => <path key={index} d={path.d} fill={path.fill} fillRule={path.evenodd && 'evenodd'} />)}
  </svg>
}
