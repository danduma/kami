import type { RecordStorage, RecordStatus } from '../../../frontend/src/apps/records.ts'
import type { SourceStorage } from '../../../frontend/src/apps/sources.ts'
import type { AppCache } from '../../../frontend/src/apps/cache.ts'
export type RecordDisk = {
  read(path: string): Promise<string | undefined>
  write(path: string, value: string): Promise<void>
  remove(path: string): Promise<void>
}

/** A single subscription feeds both the SDK's watches and Kami's sync notice. */
export function watchMobileRecords(cache: AppCache, id: string, tell: (message: unknown) => void, status: (value: RecordStatus) => void) {
  const records = cache.records(id), sources = cache.sources(id), saves = cache.unsent(id)
  let live = true
  const update = () => { tell({ channel: 'kami-app-records-changed' }); noted() }
  const noted = () => {
    void saves.status().then(value => { if (live) status(value) }, () => {
      if (live) status({ pending: 0, error: 'storage_failed' })
    })
  }
  const stops = [records.watch(update), sources.watch(source => { tell({ channel: 'kami-app-source-changed', source }); noted() })]
  update()
  void cache.syncRecords(id).catch(() => {})
  void sources.sync().catch(() => {})
  return () => { live = false; stops.forEach(stop => stop()) }
}

/** The account's native disk is outside every page origin and build folder. */
export function mobileRecordStorage(disk: RecordDisk): RecordStorage {
  const folder = (id: string) => encodeURIComponent(id)
  return {
    async read(id) {
      const text = await disk.read(folder(id) + '/records.json')
      return text === undefined ? undefined : JSON.parse(text)
    },
    async write(id, value) {
      await disk.write(folder(id) + '/records.json', JSON.stringify(value))
    },
    remove: id => disk.remove(folder(id)),
  }
}

/** Beside the app's records, and removed with them. */
export function mobileSourceStorage(disk: RecordDisk): SourceStorage {
  const file = (id: string) => encodeURIComponent(id) + '/sources.json'
  return {
    async read(id) {
      const text = await disk.read(file(id))
      return text === undefined ? undefined : JSON.parse(text)
    },
    write: (id, value) => disk.write(file(id), JSON.stringify(value)),
    remove: id => disk.remove(encodeURIComponent(id)),
  }
}
