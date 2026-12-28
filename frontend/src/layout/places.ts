import { FileText, Goal, Layers2, MessageCircle, Newspaper } from 'lucide-react'

export type RailPage = 'chats' | 'today' | 'plans' | 'documents' | 'apps'
/** The five places of Kami. */
export const places = [
  { id: 'chats', label: 'Chats', Icon: MessageCircle },
  { id: 'today', label: 'Today', Icon: Newspaper },
  { id: 'plans', label: 'Plans', Icon: Goal },
  { id: 'documents', label: 'Documents', Icon: FileText },
  { id: 'apps', label: 'Apps', Icon: Layers2 },
] as const
