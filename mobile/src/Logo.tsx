import Svg, { Path } from 'react-native-svg'
import { Mail, Plug } from 'lucide-react-native'
import { logoOf, plainMail } from '../../frontend/src/brands/logos'
import { ink, muted } from './ui'

/** A service's or agent's logo beside its name, which people find faster than the name. A service
 *  without a logo gets a plain sign, so that the names stay in line. */
export function Logo({ id, mail = false, size = 22 }: { id: string; mail?: boolean; size?: number }) {
  const paths = logoOf(id, mail)
  if (!paths) { const Plain = plainMail.includes(id) ? Mail : Plug; return <Plain size={size - 2} color={muted} /> }
  return <Svg width={size} height={size} viewBox="0 0 24 24" color={ink}>
    {paths.map((path, index) => <Path key={index} d={path.d} fill={path.fill} fillRule={path.evenodd && 'evenodd'} />)}
  </Svg>
}
