import type { Languages } from '@kami/apps/company'

/** Each language is read only when it is the owner's. The English text is the key. */
export const languages: Languages = {
  de: () => import('./words/de.json'), es: () => import('./words/es.json'), fr: () => import('./words/fr.json'), ja: () => import('./words/ja.json'), ko: () => import('./words/ko.json'),
  'pt-BR': () => import('./words/pt-BR.json'), 'zh-CN': () => import('./words/zh-CN.json'), 'zh-TW': () => import('./words/zh-TW.json'),
}
