import { Directory, File, Paths } from 'expo-file-system'
import { sha256 } from 'js-sha256'
import type { Recordings, SettingsMemory } from '../../frontend/src/chat/recording'
import type { SpeechSettings } from '../../frontend/src/chat/voiceStream'

const folder = new Directory(Paths.document, 'recordings')
const attempt = <T,>(work: () => T) => { try { return work() } catch { return undefined } }
const piecesOf = (chat: string) => folder.exists ? folder.list().filter(item => item instanceof File).filter(file => file.name.startsWith(sha256(chat))).sort((a, b) => a.name < b.name ? -1 : 1) : []

/** What was said and is not text yet. It is still there when the app was closed. The name of a file says which chat it belongs to,
 *  its place, and whether it goes out by itself. */
export const phoneRecordings: Recordings = {
  read: chat => attempt(() => {
    const files = piecesOf(chat)
    if (!files.length) return
    return { send: files[0].name.endsWith('-send.wav'), chunks: files.map(file => { const bytes = file.bytesSync(); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }) }
  }),
  write(chat, { chunks, send }) {
    attempt(() => {
      folder.create({ intermediates: true, idempotent: true })
      const old = piecesOf(chat), names = chunks.map((_, at) => `${sha256(chat)}-${String(at).padStart(4, '0')}${send ? '-send' : ''}.wav`)
      names.forEach((name, at) => { const file = new File(folder, name); if (!file.exists || file.size !== chunks[at].byteLength) file.write(new Uint8Array(chunks[at])) })
      for (const file of old) if (!names.includes(file.name)) file.delete()
    })
  },
  remove(chat) { attempt(() => piecesOf(chat).forEach(file => file.delete())) },
}

/** What this phone last knew of the speech settings of an account. */
export function speechMemory({ server, account }: { server: string; account: string }): SettingsMemory {
  const file = new File(Paths.document, 'speech-' + sha256(server + '/' + account) + '.json')
  return {
    read: () => attempt(() => file.exists ? JSON.parse(file.textSync()) as SpeechSettings : undefined),
    write({ source, localUrl, hasApiKey, chatgpt, models }) { attempt(() => file.write(JSON.stringify({ source, localUrl, hasApiKey, chatgpt, models }))) },
  }
}
