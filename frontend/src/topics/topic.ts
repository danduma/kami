export type Topic = { slug: string; title: string; sessionId: string; path: string; archived: boolean; /** In its lasting chat. */ unread?: number; lastMessageAt?: string }

/** Archived topics too, since their tasks stay in the list. */
export const topicsPath = '/v1/topics?archived=true'
