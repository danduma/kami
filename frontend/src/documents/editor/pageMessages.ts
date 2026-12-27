/** What the phone gives to the editor's page, and what it hears from it. */
export type PageText = { text: string; load: number; words: Record<string, string>; colors: Record<string, string>; dark: boolean; language: string }
export type PageMessage = { type: 'ready' } | { type: 'flushed' } | { type: 'text'; text: string } | { type: 'link'; href: string }
export const editorPage = '/document-editor'
