import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { Bold, ExternalLink, Heading, Italic, Link2, List, ListChecks, ListOrdered, Quote, Redo2, Undo2, X } from 'lucide-react'
import { commandsCtx, type CmdKey, defaultValueCtx, Editor, editorViewCtx, editorViewOptionsCtx, preserveSourceCtx, remarkStringifyOptionsCtx, rootCtx } from '@milkdown/kit/core'
import { frontmatter } from '@milkdown/kit/plugin/frontmatter'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { history, redoCommand, undoCommand } from '@milkdown/kit/plugin/history'
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener'
import { commonmark, imageSchema, removeLinkCommand, setLinkCommand, toggleBlockquoteCommand, toggleBulletListCommand, toggleEmphasisCommand, toggleOrderedListCommand, toggleStrongCommand, turnIntoTextCommand, wrapInHeadingCommand } from '@milkdown/kit/preset/commonmark'
import { getGfmFormat, gfm, taskCheckboxPlugin, toggleTaskListCommand, type GfmFormat } from '@milkdown/kit/preset/gfm'
import { $view, setMarkdown } from '@milkdown/kit/utils'
import type { EditorView } from '@milkdown/kit/prose/view'
import { blocksOf, changedBlocks, changesPlugin, markChanges } from './changes'
import type { EditorWords } from './words'
import './editor.css'

export type { EditorWords } from './words'

export type MarkdownEditorHandle = { /** Gives what was just written to `onChange` at once. */ flush: () => void }

// A picture in the web would tell its server that the document is open, so its name stands here.
const pictureName = $view(imageSchema.node, () => node => {
  const dom = document.createElement('span')
  dom.className = 'editor-picture'; dom.textContent = String(node.attrs.alt || node.attrs.title || node.attrs.src)
  return { dom }
})
const address = (value: string) => { const text = value.trim(); return !text || /^(https?:|mailto:|#)/i.test(text) ? text : 'https://' + text }
const safe = (href: string) => /^(https?:|mailto:)/i.test(href)

/** A Markdown text, shown as it reads and written in directly. `load` rises when `text` is to replace what is here. */
export function MarkdownEditor({ ref, text, load, words, onChange, onOpenLink, showChanges, passage }: {
  /** Marks what the last `load` changed. */ showChanges?: boolean; /** A button beside the selected text, which gives it. */ passage?: { label: string; onAsk: (quote: string) => void }
  ref?: Ref<MarkdownEditorHandle>; text: string; load: number; words: EditorWords
  onChange: (text: string) => void; onOpenLink: (href: string) => void
}) {
  const root = useRef<HTMLDivElement>(null), editor = useRef<Editor>(undefined)
  const [format, setFormat] = useState<GfmFormat>(), [focused, setFocused] = useState(false), [empty, setEmpty] = useState(false)
  const [linking, setLinking] = useState<string>(), [picked, setPicked] = useState<{ text: string; left: number; top: number }>()
  const current = useRef({ onChange, onOpenLink, passage }), first = useRef({ text, load }), latest = useRef(text)
  current.current = { onChange, onOpenLink, passage }; latest.current = text

  useEffect(() => {
    let gone = false
    const pick = (view: EditorView) => {
      const { selection, doc } = view.state, text = selection.empty || !current.current.passage ? '' : doc.textBetween(selection.from, selection.to, '\n').trim()
      if (!text) { setPicked(undefined); return }
      const place = root.current!.parentElement!, page = place.getBoundingClientRect(), start = view.coordsAtPos(selection.from), end = view.coordsAtPos(selection.to)
      setPicked({ text, left: Math.max(0, Math.min((start.top === end.top ? (start.left + end.left) / 2 : end.left) - page.left - 48, page.width - 130)), top: end.bottom - page.top + place.scrollTop + 6 })
    }
    const look = (view: EditorView) => setEmpty(!view.state.doc.textContent.trim() && view.state.doc.childCount <= 1)
    const making = Editor.make().config(ctx => {
      ctx.set(rootCtx, root.current!)
      ctx.set(defaultValueCtx, first.current.text)
      // What is not touched stays as an agent wrote it, to the letter.
      ctx.set(preserveSourceCtx, true)
      ctx.update(remarkStringifyOptionsCtx, options => ({ ...options, bullet: '-' as const, rule: '-' as const }))
      ctx.update(editorViewOptionsCtx, options => ({ ...options, attributes: { class: 'editor-text', spellcheck: 'true' }, handleDOMEvents: {
        // A link opens while one reads. While one writes it only takes the cursor, and the bar offers to open it.
        mousedown: (view, event) => {
          const link = (event.target as Element).closest('a')
          if (!link || view.hasFocus() && !event.metaKey && !event.ctrlKey) return false
          event.preventDefault(); return true
        },
        click: (view, event) => {
          const link = (event.target as Element).closest('a')
          if (!link) return false
          event.preventDefault()
          const href = link.getAttribute('href') ?? ''
          if ((!view.hasFocus() || event.metaKey || event.ctrlKey) && safe(href)) current.current.onOpenLink(href)
          return true
        },
      } }))
      ctx.get(listenerCtx)
        .markdownUpdated((_, markdown) => current.current.onChange(markdown))
        .stateUpdated((inner, state) => { setFormat(getGfmFormat(inner, state)); look(inner.get(editorViewCtx)); pick(inner.get(editorViewCtx)) })
        .focus(() => setFocused(true)).blur(() => setFocused(false))
        .mounted(inner => { const view = inner.get(editorViewCtx); setFormat(getGfmFormat(inner, view.state)); look(view) })
    }).use(commonmark).use(gfm).use(frontmatter).use(taskCheckboxPlugin).use(pictureName).use(changesPlugin).use(history).use(clipboard).use(listener).create()
    void making.then(made => {
      if (gone) return
      editor.current = made
      // It can have changed while the editor was made.
      if (latest.current !== first.current.text) made.action(setMarkdown(latest.current, { addToHistory: false }))
    })
    return () => { gone = true; editor.current = undefined; void making.then(made => made.destroy()) }
  }, [])
  const marking = useRef(showChanges); marking.current = showChanges
  useEffect(() => {
    if (load === first.current.load) return
    first.current.load = load
    editor.current?.action(ctx => {
      const view = ctx.get(editorViewCtx), before = blocksOf(view.state.doc)
      setMarkdown(latest.current, { addToHistory: false })(ctx)
      markChanges(view, marking.current ? changedBlocks(before, blocksOf(view.state.doc)) : [])
    })
  }, [load])
  useEffect(() => { if (!showChanges) editor.current?.action(ctx => markChanges(ctx.get(editorViewCtx), [])) }, [showChanges])
  useImperativeHandle(ref, () => ({ flush: () => editor.current?.action(ctx => ctx.get(listenerCtx).flush()) }), [])

  const run = <T,>(key: CmdKey<T>, payload?: T) => editor.current?.action(ctx => { ctx.get(commandsCtx).call(key, payload); ctx.get(editorViewCtx).focus() })
  // The first press makes a heading, the next ones smaller ones, and the last one text again.
  const heading = () => { const level = format?.headingLevel ?? 0; if (level >= 3) run(turnIntoTextCommand.key); else run(wrapInHeadingCommand.key, level + 1) }
  const applyLink = () => {
    const href = address(linking ?? '')
    setLinking(undefined)
    if (!href) { if (format?.link) run(removeLinkCommand.key); return }
    const selected = editor.current?.action(ctx => !ctx.get(editorViewCtx).state.selection.empty)
    run(setLinkCommand.key, { href, ...(!selected && !format?.link && { text: href.replace(/^https?:\/\//, '') }) })
  }
  const button = (label: keyof EditorWords, icon: ReactNode, press: () => void, on?: boolean) =>
    // The text keeps its selection and the keyboard of a phone stays.
    <button type="button" aria-label={words[label]} title={words[label]} aria-pressed={on === undefined ? undefined : on && focused} onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} onClick={press}>{icon}</button>
  const link = format?.link?.href
  return <div className="editor" data-focused={focused || linking !== undefined}>
    <div className="editor-page"><div ref={root} data-placeholder={empty ? words['Write something…'] : undefined} />
      {passage && picked && linking === undefined && <button type="button" className="editor-ask" style={{ left: picked.left, top: picked.top }} onMouseDown={event => event.preventDefault()} onClick={() => { passage.onAsk(picked.text); setPicked(undefined) }}>{passage.label}</button>}</div>
    <div className="editor-bar" role="toolbar" aria-label={words.Formatting}>
      {linking !== undefined ? <form className="editor-link" onSubmit={event => { event.preventDefault(); applyLink() }}>
        <input autoFocus type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" aria-label={words.Address} placeholder="https://" value={linking} onChange={event => setLinking(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setLinking(undefined) } }} />
        <button type="submit" className="editor-done">{words.Done}</button>
      </form> : <>
        {link && focused && <span className="editor-where"><button type="button" onPointerDown={event => event.preventDefault()} onClick={() => safe(link) && onOpenLink(link)} title={link}><ExternalLink size={15} /><span>{words['Open link']}</span></button>{button('Remove link', <X size={16} />, () => run(removeLinkCommand.key))}</span>}
        {button('Undo', <Undo2 size={19} />, () => run(undoCommand.key))}
        {button('Redo', <Redo2 size={19} />, () => run(redoCommand.key))}
        <i />
        {button('Heading', <span className="editor-heading"><Heading size={19} />{focused && format?.headingLevel && <sub>{format.headingLevel}</sub>}</span>, heading, !!format?.headingLevel)}
        {button('Bold', <Bold size={19} />, () => run(toggleStrongCommand.key), format?.strong)}
        {button('Italic', <Italic size={19} />, () => run(toggleEmphasisCommand.key), format?.emphasis)}
        {button('Link', <Link2 size={19} />, () => setLinking(link ?? ''), !!link)}
        <i />
        {button('Bulleted list', <List size={19} />, () => run(toggleBulletListCommand.key), format?.list === 'bullet')}
        {button('Numbered list', <ListOrdered size={19} />, () => run(toggleOrderedListCommand.key), format?.list === 'ordered')}
        {button('Checklist', <ListChecks size={19} />, () => run(toggleTaskListCommand.key), format?.list === 'task')}
        {button('Quote', <Quote size={18} />, () => run(toggleBlockquoteCommand.key), format?.blockquote)}
      </>}
    </div>
  </div>
}
