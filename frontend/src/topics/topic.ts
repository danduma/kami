export type Topic = { slug: string; title: string; sessionId: string; path: string; archived: boolean; /** In its lasting chat. */ unread?: number; lastMessageAt?: string }

/** Why a topic could not be saved, for the owner. */
export const topicProblem = (error: unknown) => error instanceof Error && error.message === 'topic_name_taken'
  ? 'Another topic has this name. It may be archived.' : 'Could not save the topic. Try again.'

/** Archived topics too, since their tasks stay in the list. */
export const topicsPath = '/v1/topics?archived=true'
