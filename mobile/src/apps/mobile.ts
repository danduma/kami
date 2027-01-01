import { Directory, File, Paths } from 'expo-file-system'
import { sha256 } from 'js-sha256'
import { deleteAppData } from '../../modules/app-view'
import { appPath } from '../../../frontend/src/apps/bridge'
import { mobileAppStorage, mobileBuildDisk } from '../appStorage'
import { MobileAppMedia } from '../appMedia'
import type { Controller } from '../api'
import { noStream, pagePatience, whenBack } from '../../../frontend/src/chat/whenBack'
import { appDeadline, downloadDeadline } from '../deadline'
import { AppLibrary } from './library'
import { MobileAppCache } from './cache'

// Native page storage may remain busy until next launch. Remember deletions on disk.
function pendingDeletions(account: string) {
  const folder = new Directory(Paths.document, 'app-deletions', sha256(account))
  return {
    async run(id: string) {
      folder.create({ intermediates: true, idempotent: true })
      const file = new File(folder, encodeURIComponent(id))
      await file.write(id)
      try { await deleteAppData(id); if (file.exists) file.delete() } catch { /* Retry on next start. */ }
    },
    async retry() {
      if (!folder.exists) return
      for (const file of folder.list()) {
        if (!(file instanceof File)) continue
        try { await deleteAppData(await file.text()); file.delete() } catch { /* Still in use, or iOS 16. */ }
      }
    },
  }
}

const isPage = (path: string) => /^\/v1\/apps\/[^/]+\/(view|builds\/[^/]+)$/.test(path)

export function mobileAppCache(api: Controller) {
  const account = api.profile.server + '/' + api.profile.account
  const pending = pendingDeletions(account), storage = mobileAppStorage(account)
  const builds = new AppLibrary(mobileBuildDisk(account), (id, build, path, size, part) => whenBack(async signal => {
    const stop = new AbortController(), leave = () => stop.abort()
    signal.addEventListener('abort', leave)
    const timer = setTimeout(leave, downloadDeadline(part?.size ?? size))
    try {
      const response = await api.response(appPath(id) + '/builds/' + encodeURIComponent(build) + '/files/' + path.split('/').map(encodeURIComponent).join('/'),
        { signal: stop.signal, headers: part && { Range: `bytes=${part.from}-${part.from + part.size - 1}` } })
      const data = new Uint8Array(await response.arrayBuffer())
      const wanted = part && response.status !== 206 ? data.slice(part.from, part.from + part.size) : data
      // A connection that breaks can look like the end of the file. Then it is asked for again.
      if (wanted.length !== (part?.size ?? size)) throw Error('Part of a file is missing: ' + path)
      return wanted
    } finally { clearTimeout(timer); signal.removeEventListener('abort', leave) }
  }, api.server ?? noStream, { ...pagePatience, tries: 5, grace: 30_000 }), value => sha256(value))
  void pending.retry().catch(() => {})
  // Without its page and its files an app shows nothing, so these wait for the server. All else has a copy to show.
  return new MobileAppCache((path, options) => (isPage(path) ? api.request : api.requestNow).call(api, path, options, appDeadline(path)) as Promise<never>, {
    ...storage,
    async remove(id) { await storage.remove(id); await pending.run(id) },
  }, builds, new MobileAppMedia(api), api.kept.kept('apps'))
}
