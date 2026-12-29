import type { CSSProperties } from 'react'
import { BookOpen, Briefcase, Building2, ChessKnight, HeartPulse, Landmark, Layers2, LayoutDashboard, Map, Megaphone, MessageCircle, ReceiptText, Share2, ShoppingCart, Users, Wallet } from 'lucide-react'
import type { AppRow } from './bridge'
import { appIconName } from './icons'

export const icons = { book: BookOpen, cart: ShoppingCart, dashboard: LayoutDashboard, layers: Layers2, map: Map, chess: ChessKnight, briefcase: Briefcase, wallet: Wallet, heart: HeartPulse,
  people: Users, receipt: ReceiptText, bank: Landmark, message: MessageCircle, megaphone: Megaphone, building: Building2, share: Share2 }

export function AppIcon({ app, size = 19 }: { app: Pick<AppRow, 'type' | 'presentation'>; size?: number }) {
  const Icon = icons[appIconName(app.type, app.presentation?.icon)], accent = app.presentation?.accent
  return <span className="app-icon" aria-hidden="true" style={accent ? { '--app-tint': accent } as CSSProperties : undefined}><Icon size={size} strokeWidth={1.65} /></span>
}
