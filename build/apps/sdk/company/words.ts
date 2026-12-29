import { app } from '../index.jsx'

/** Words of one language. The English text is the key, with places such as {name}. */
export type Words = Record<string, string>
export type Languages = Record<string, () => Promise<{ default: Words }>>

const own: Languages = {
  de: () => import('./words/de.json'), es: () => import('./words/es.json'), fr: () => import('./words/fr.json'), ja: () => import('./words/ja.json'), ko: () => import('./words/ko.json'),
  'pt-BR': () => import('./words/pt-BR.json'), 'zh-CN': () => import('./words/zh-CN.json'), 'zh-TW': () => import('./words/zh-TW.json'),
}
let words: Words = {}

export const language = () => app.environment.language || 'en'

const loader = (languages: Languages, name: string) => {
  const short = name.split('-')[0]
  return languages[name] ?? languages[short] ?? (short === 'zh' ? languages[/tw|hk|mo|hant/i.test(name) ? 'zh-TW' : 'zh-CN'] : short === 'pt' ? languages['pt-BR'] : undefined)
}

/** Reads the words of the owner's language, those of this kit and those of the app. */
export async function speak(languages: Languages = {}) {
  const parts = await Promise.all([own, languages].map(all => loader(all, language())?.()))
  words = Object.assign({}, ...parts.map(part => part?.default ?? {}))
  document.documentElement.lang = language()
}

/** Marks a text that reaches t() later, so that build/apps/words.mjs finds it. */
export const say = (text: string) => text

/** The text in the owner's language. What has no translation, such as the owner's own fields, stays as it is. */
export function t(text: string, values: Record<string, string | number> = {}) {
  return (words[text] ?? text).replace(/\{(\w+)\}/g, (all, name: string) => name in values ? String(values[name]) : all)
}
