import { requireOptionalNativeModule } from 'expo'

type Native = {
  /** Remembers the text at a place in the window. `active` is text that is being selected already. */
  mark: (x: number, y: number) => Promise<'none' | 'text' | 'active'>
  /** Selects the word there, with Android's handles and its bar. Resolves when the selection is over. */
  select: () => Promise<void>
  end: () => Promise<void>
}
/** Not on an iPhone, and not in an app that was built before it. */
export const textSelect = requireOptionalNativeModule<Native>('KamiTextSelect') ?? undefined
