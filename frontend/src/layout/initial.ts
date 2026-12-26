/** What stands for an account without a picture. */
export const initial = (account: string) => (Array.from(account.trim())[0] ?? '').toUpperCase()
