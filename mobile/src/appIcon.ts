import { requireOptionalNativeModule } from 'expo-modules-core'
import type { ChiefStore } from '../../frontend/src/bots/chiefStore'

const icon = requireOptionalNativeModule<{ show(look: string): void }>('KamiAppIcon')

/** Gives the app the icon with the shape and colour of the user's own Kami. Android changes it when the user leaves the app.
 *  The names are those of `lookName` in modules/app-icon/android/looks.mjs. */
export function followLook(store: ChiefStore) {
  if (!icon) return () => {}
  const show = () => { const { look } = store.snapshot(); icon.show(`${look.body}_${look.colour}_dot`) }
  show()
  return store.subscribe(show)
}
