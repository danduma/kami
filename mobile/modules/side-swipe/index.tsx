import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { ReactNode } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'

type Props = { /** Whether something here is opened or moved by a sideways swipe. */ on: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }
const Native = requireOptionalNativeModule('KamiSideSwipe') ? requireNativeView<Props>('KamiSideSwipe') : undefined

/** Around lists that scroll up and down: a swipe that goes mostly sideways is not taken by them. Only Android needs it. */
export function SideSwipe({ on, ...props }: Props) { return Native ? <Native on={on} {...props} /> : <View {...props} /> }
