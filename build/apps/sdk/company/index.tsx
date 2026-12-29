/**
 * What the Apps of a business share: live records, forms that follow the definitions, amounts, days and the languages
 * of Kami. Every App over `app.shared('company')` can use it, also one that Kami builds for its owner.
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../ui/index.jsx'
import './style.ts'
import { speak, type Languages } from './words.ts'
import type { ReactNode } from 'react'

export * from './words.ts'
export * from './format.ts'
export * from './data.ts'
export * from './parts.tsx'
export * from './fields.tsx'
export * from './begin.tsx'

/** Reads the words of the owner's language and shows the App in #root. */
export async function start(page: ReactNode, languages: Languages = {}) {
  await speak(languages)
  createRoot(document.getElementById('root')!).render(<React.StrictMode>{page}</React.StrictMode>)
}
