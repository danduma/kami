// The editor as a page of its own, which the phone shows. The phone reads and saves the document: this page
// gets its text and says what was written, and has no sign-in.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MarkdownEditor, type EditorWords, type MarkdownEditorHandle } from './MarkdownEditor'
import type { PageMessage, PageText } from './pageMessages'
import './page.css'

declare global { interface Window { ReactNativeWebView?: { postMessage: (message: string) => void }; kamiEditor: { show: (page: PageText) => void; flush: () => void } } }
const tell = (message: PageMessage) => window.ReactNativeWebView?.postMessage(JSON.stringify(message))

function Page() {
  const [page, setPage] = useState<PageText>(), editor = useRef<MarkdownEditorHandle>(null)
  useEffect(() => {
    window.kamiEditor = { show: setPage, flush: () => { editor.current?.flush(); tell({ type: 'flushed' }) } }
    tell({ type: 'ready' })
  }, [])
  useEffect(() => {
    if (!page) return
    document.documentElement.lang = page.language
    document.documentElement.style.colorScheme = page.dark ? 'dark' : 'light'
    for (const [name, value] of Object.entries(page.colors)) document.documentElement.style.setProperty('--' + name, value)
  }, [page])
  return page && <MarkdownEditor ref={editor} text={page.text} load={page.load} words={page.words as EditorWords} onChange={text => tell({ type: 'text', text })} onOpenLink={href => tell({ type: 'link', href })} />
}
createRoot(document.getElementById('root')!).render(<Page />)
