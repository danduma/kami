/** What an account is for. In a business account Kami uses its notes in the team's chats. */
export type AccountKind = 'personal' | 'business'
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export const kindLabels: Readonly<Record<AccountKind, string>> = { personal: 'Personal', business: 'Business' }
export const kindHelp = 'In a business account, Kami uses what it knows in new group chats with your team. Notes about you, private notes and your own chats always stay out.'

export function accountKindApi(request: Request) {
  const path = '/v1/settings/account'
  return {
    read: async (signal?: AbortSignal) => (await request<{ kind: AccountKind }>(path, { signal })).kind,
    save: async (kind: AccountKind) => (await request<{ kind: AccountKind }>(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) })).kind,
  }
}
