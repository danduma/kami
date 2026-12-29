import { requireOptionalNativeModule } from 'expo-modules-core'
import { File, Paths } from 'expo-file-system'
import { Keyboard } from 'react-native'
import native from 'kami-native-parts'
import { ChangedApp, type Choices, type Pages, type PagesOpener } from './changedApp'

const opener = requireOptionalNativeModule<PagesOpener>('KamiChangedApp') ?? undefined
const file = new File(Paths.document, 'changed-app.json')

const reasons = new Set<() => boolean>()
/** Tells when starting the pages anew would lose something, such as a message that is being written. */
export function occupiedWhile(reason: () => boolean) { reasons.add(reason); return () => { reasons.delete(reason) } }

function load(): Choices {
  try { const { servers, from } = JSON.parse(file.textSync()); return { servers: { ...servers }, ...(typeof from === 'string' && { from }) } } catch { return { servers: {} } }
}
function save(choices: Choices) {
  if (!file.exists) file.create()
  file.write(JSON.stringify(choices))
}
async function offered(server: string): Promise<Pages | undefined> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The server did not answer')), 10_000) })
  const response = await Promise.race([fetch(server + '/v1/interface', { credentials: 'omit' }), late]).finally(() => clearTimeout(timer))
  if (response.status === 404) return undefined // A Kami from before it could be changed.
  if (!response.ok) throw new Error('The server answered ' + response.status)
  return (await response.json()).phone?.android
}

/** The pages that this app shows: its own, or those of a Kami that its owner changed. */
export const phonePages = new ChangedApp({ opener, native, offered, load, save, occupied: () => Keyboard.isVisible() || [...reasons].some(reason => reason()) })
/** Pages that never come this far do not start again, and the app opens its own. */
export const pagesStarted = () => { try { opener?.started() } catch { /* It counts as a failed start then. */ } }
