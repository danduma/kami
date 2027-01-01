import type { SignIn } from '../api/controller.ts'
import { platform } from '../platform.ts'
import type { AppCache } from './cache.ts'

/** Tells the desktop app which mini apps there are, so that it brings their files here before they are opened. */
export function keepApps(cache: Pick<AppCache, 'list' | 'subscribe'>, account: SignIn) {
  const { apps } = platform
  if (!apps) return () => {}
  let told = ''
  const tell = () => {
    const rows = cache.list.rows
    if (!rows) return
    const wanted = [...rows].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .flatMap(({ id, build }) => build ? [{ app: id, build }] : [])
    const text = JSON.stringify([...wanted].sort((a, b) => a.app < b.app ? -1 : 1))
    if (text === told) return
    told = text
    apps.keep({ userId: account.userId, access: account.appAccess, apps: wanted })
  }
  tell()
  return cache.subscribe('@apps', tell)
}
