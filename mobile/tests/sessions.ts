import { readFileSync } from 'node:fs'
import ts from 'typescript'

type Values = Record<string, any>
/** src/session.ts with a phone's secure storage. */
export function sessions(stored = new Map<string, string>()) {
  const js = ts.transpileModule(readFileSync(new URL('../src/session.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: Values = {}, store = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, deleteItemAsync: async (key: string) => { stored.delete(key) } }
  new Function('require', 'exports', js)(() => store, exports)
  return exports as typeof import('../src/session.ts')
}
