import { createContext, useContext, useState, type ReactNode } from 'react'
import { File, Paths } from 'expo-file-system'
import { getLocales } from 'expo-localization'
import locale from '../../frontend/src/i18n/languages.cjs'
import type { Language } from '../../frontend/src/i18n/languages.cjs'
import { translate } from './translations'

export type { Language } from '../../frontend/src/i18n/languages.cjs'
export const { languages } = locale
const { isLanguage, resolveLanguage } = locale
const preference = new File(Paths.document, 'ui-language.txt')
const Locale = createContext({ language: 'en' as Language, changeLanguage: async (_language: Language) => {}, t: (key: string, _values?: Record<string, string | number>) => key })

function deviceLanguage(): Language {
  return resolveLanguage(getLocales().map(locale => locale.languageTag))
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  // Read at once: the first picture of the app waits for nothing.
  const [language, setLanguage] = useState(() => {
    try { const value = preference.textSync(); if (isLanguage(value)) return value } catch { /* Nothing was chosen. */ }
    return deviceLanguage()
  })
  async function changeLanguage(next: Language) {
    if (!preference.exists) preference.create()
    preference.write(next)
    setLanguage(next)
  }
  const t = (key: string, values?: Record<string, string | number>) => translate(language, key, values)
  return <Locale.Provider value={{ language, changeLanguage, t }}>{children}</Locale.Provider>
}

export const useLocale = () => useContext(Locale)
