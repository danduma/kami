import { BookOpen, Briefcase, Building2, ChessKnight, HeartPulse, Landmark, Layers2, LayoutDashboard, Map, Megaphone, MessageCircle, ReceiptText, Share2, ShoppingCart, Users, Wallet } from 'lucide-react-native'
import { View } from 'react-native'
import type { AppRow } from '../../frontend/src/apps/bridge'
import { appIconName } from '../../frontend/src/apps/icons'

const icons = { book: BookOpen, cart: ShoppingCart, dashboard: LayoutDashboard, layers: Layers2, map: Map, chess: ChessKnight, briefcase: Briefcase, wallet: Wallet, heart: HeartPulse,
  people: Users, receipt: ReceiptText, bank: Landmark, message: MessageCircle, megaphone: Megaphone, building: Building2, share: Share2 }

export const appIcon = (type?: string, icon?: string) => icons[appIconName(type, icon)]

/** The icon on a tile in the app's own colour, if it has one. */
export function AppIcon({ app, box, size }: { app: Pick<AppRow, 'type' | 'presentation'>; box: number; size: number }) {
  const Icon = appIcon(app.type, app.presentation?.icon), accent = app.presentation?.accent
  return <View style={{ width: box, height: box, borderRadius: box * .3, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: '#f6f6f7' }}>
    {!!accent && <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: accent, opacity: .16 }} />}
    <Icon size={size} color="#494949" strokeWidth={1.65} />
  </View>
}
