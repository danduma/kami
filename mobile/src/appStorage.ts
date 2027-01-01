import { Directory, File, Paths } from 'expo-file-system'
import type { StateDisk } from './keptState'
import type { LibraryEntry } from './library'
import type { DraftStore } from '../../frontend/src/chat/drafts'
import type { MessageQuote } from '../../frontend/src/chat/marks'
import { sha256 } from 'js-sha256'
import type { AppStorage, StoredApp } from '../../frontend/src/apps/cache'
import type { ChatDisk } from '../../frontend/src/chat/keptChats'
import type { KeptThemes } from '../../frontend/src/themes/store'
import { mobileRecordStorage, mobileSourceStorage } from './apps/records'

export function mobileAppStorage(account: string): AppStorage {
  const root = new Directory(Paths.document, 'app-cache', sha256(account))
  return {
    records: mobileRecordStorage(mobileRecordDisk(account)),
    sources: mobileSourceStorage(mobileRecordDisk(account)),
    async read(id) {
      const file = new File(root, encodeURIComponent(id) + '.json')
      return file.exists ? JSON.parse(await file.text()) as StoredApp : undefined
    },
    async remove(id) {
      const file = new File(root, encodeURIComponent(id) + '.json')
      if (file.exists) file.delete()
    },
    async write(id, value) {
      root.create({ intermediates: true, idempotent: true })
      const file = new File(root, encodeURIComponent(id) + '.json')
      await file.write(JSON.stringify(value))
    },
  }
}

// What the app opens with. Android clears its cache when space is short, so there it lies among the files, which Android
// does not back up: the rules of expo-secure-store only name the settings. An iPhone backs up all files, so there it is in the cache.
const lasting = process.env.EXPO_OS === 'android' ? new Directory(Paths.document, 'kept') : Paths.cache
// Where the chats and their looks were before. They move once.
if (lasting !== Paths.cache) for (const name of ['chats', 'themes']) try {
  const before = new Directory(Paths.cache, name), now = new Directory(lasting, name)
  if (before.exists && !now.exists) { lasting.create({ intermediates: true, idempotent: true }); before.moveSync(now) }
} catch { /* They come from the server. */ }
const chatFolder = (account: string) => new Directory(lasting, 'chats', sha256(account))
/** The end of each chat, for when the app opens. It is in no backup of the phone. */
export function mobileChatDisk(account: string): ChatDisk {
  const root = chatFolder(account), fileOf = (id: string) => new File(root, sha256(id) + '.json')
  return {
    read: id => { const file = fileOf(id); return file.exists ? file.textSync() : null },
    write(id, text) {
      root.create({ intermediates: true, idempotent: true })
      const file = fileOf(id), isNew = !file.exists
      file.write(text)
      if (isNew) for (const old of root.list().filter(item => item instanceof File).sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0)).slice(20)) old.delete()
    },
    remove(id) { const file = fileOf(id); if (file.exists) file.delete() },
  }
}
const stateFolder = (account: string) => new Directory(lasting, 'pages', sha256(account))
/** What the other pages showed last. */
export function mobileStateDisk(account: string): StateDisk {
  const root = stateFolder(account), fileOf = (name: string) => new File(root, sha256(name) + '.json')
  return {
    read: name => { const file = fileOf(name); return file.exists ? file.textSync() : null },
    write(name, text) {
      const file = fileOf(name), isNew = !file.exists
      if (isNew) root.create({ intermediates: true, idempotent: true })
      file.write(text)
      // Each chat has some of its own. The oldest make way.
      if (isNew) for (const old of root.list().filter(item => item instanceof File).sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0)).slice(150)) old.delete()
    },
  }
}
type Draft = { text: string; files: LibraryEntry[]; replyTo?: MessageQuote }
const draftsFile = new File(lasting, 'drafts.json')
let drafts: Record<string, Draft> | undefined, savingDrafts: ReturnType<typeof setTimeout> | undefined
const allDrafts = () => { try { return drafts ??= JSON.parse(draftsFile.textSync()) as Record<string, Draft> } catch { return drafts ??= {} } }
function saveDrafts() {
  clearTimeout(savingDrafts); savingDrafts = undefined
  try { lasting.create({ intermediates: true, idempotent: true }); draftsFile.write(JSON.stringify(drafts)) } catch { /* They last as long as the app is open. */ }
}
const changedDrafts = () => { savingDrafts ??= setTimeout(saveDrafts, 800) }
/** What was written and not sent. Its name begins with the account. */
export const draftStore: DraftStore<Draft> = {
  read(chat) {
    const draft = allDrafts()[chat]
    return draft && { ...draft, files: (draft.files ?? []).filter(file => { try { return new File(file.uri).exists } catch { return false } }) }
  },
  write(chat, draft) { if (draft) allDrafts()[chat] = draft; else if (chat in allDrafts()) delete allDrafts()[chat]; else return; changedDrafts() },
  forget(prefix) { for (const chat of Object.keys(allDrafts())) if (chat.startsWith(prefix)) delete allDrafts()[chat]; saveDrafts() },
}
/** Saves what is not saved yet, for when the app may end. */
export function flushDrafts() { if (savingDrafts) saveDrafts() }

const themesFile = (account: string) => new File(lasting, 'themes', sha256(account) + '.json')
/** What the chats look like, for the first moment after the app opens. */
export function mobileThemes(account: string): KeptThemes {
  const file = themesFile(account)
  return {
    read: () => file.exists ? JSON.parse(file.textSync()) : undefined,
    write(view) { file.parentDirectory.create({ intermediates: true, idempotent: true }); file.write(JSON.stringify(view)) },
  }
}
export function forgetChats(account: string) {
  try { chatFolder(account).delete() } catch { /* Nothing was kept. */ }
  try { stateFolder(account).delete() } catch { /* Nothing was kept. */ }
  draftStore.forget(account + '/')
  try { themesFile(account).delete() } catch { /* Nothing was kept. */ }
}

const timingFile = new File(Paths.document, 'chat-timings.json')
/** How long recent messages took. It holds no message and no name. */
export const chatTimingStore = {
  read: () => timingFile.exists ? timingFile.textSync() : null,
  write: (text: string) => { timingFile.write(text) },
}

const widgetHeightFile = new File(Paths.document, 'widget-heights.json')
/** How tall the apps in chats were. Another height only moves the chat once. */
export const widgetHeightStore = {
  read: () => widgetHeightFile.exists ? widgetHeightFile.textSync() : null,
  write: (text: string) => { widgetHeightFile.write(text) },
}

// The app has the files of the mini apps that come with Kami inside. See scripts/ready-apps.cjs.
const fromTheApp = (content: string) => process.env.EXPO_OS === 'android' ? new File('asset:///ready-apps/' + content) : new File(Paths.bundle, 'KamiReadyApps.bundle', content)

/** Metadata and complete immutable builds live beside the existing page cache. */
export function mobileBuildDisk(account: string): import('./apps/download').BuildDisk {
  const root = new Directory(Paths.document, 'app-builds', sha256(account))
  return {
    async read(path) {
      const file = new File(root, path)
      if (file.exists) return file.bytes()
      const [, content] = /\/blobs\/([a-f0-9]{64})$/.exec(path) ?? [], inside = content && fromTheApp(content)
      return inside && inside.exists ? inside.bytes() : undefined
    },
    async write(path, value) {
      const file = new File(root, path)
      file.parentDirectory.create({ intermediates: true, idempotent: true })
      const temporary = new File(file.uri + '.new')
      await temporary.write(value)
      await temporary.move(file, { overwrite: true })
    },
    async remove(path) {
      const folder = new Directory(root, path)
      if (folder.exists) folder.delete()
    },
    folder: path => new Directory(root, path).uri,
  }
}

/** Write the whole outbox and replay cursor before acknowledging a page save. */
export function mobileRecordDisk(account: string): import('./apps/records').RecordDisk {
  const root = new Directory(Paths.document, 'app-records', sha256(account))
  return {
    async read(path) {
      const file = new File(root, path)
      const backup = new File(file.uri + '.bak')
      return file.exists ? file.text() : backup.exists ? backup.text() : undefined
    },
    async write(path, value) {
      const file = new File(root, path)
      file.parentDirectory.create({ intermediates: true, idempotent: true })
      const temporary = new File(file.uri + '.new')
      await temporary.write(value)
      // Expo iOS deletes the destination before moving. Keep the last complete
      // snapshot so a kill in that gap cannot lose acknowledged pending writes.
      if (file.exists) await file.copy(new File(file.uri + '.bak'), { overwrite: true })
      await temporary.move(file, { overwrite: true })
    },
    async remove(path) {
      const folder = new Directory(root, path)
      if (folder.exists) folder.delete()
    },
  }
}
