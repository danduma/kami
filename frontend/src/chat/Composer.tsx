import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { AppWindow, ArrowUp, AtSign, AudioLines, FileText, LoaderCircle, Mic, Plus, RotateCw, Square, X } from 'lucide-react'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { addMessageFiles, clipboardMessageFiles, isMessageImage } from './attachments'
import { Drafts, joinText, MessageIds, storedDrafts } from './drafts'
import { platform } from '../platform'
import { DraftTags } from '../topics/MentionText'
import { placeText } from '../apps/placeText'
import { deskText } from '../layout/deskText'
import type { MessageQuote } from './marks'
import { withAbout, type About } from './about'
import { AboutChip } from './AboutChip'
import { Quote } from './MessageParts'
import { MentionList, useMentions } from './MentionList'
import { useListening, voiceAvailable } from './voice'
import { joinSpeech } from './voiceStream'
import { useOnCall } from './voiceLine'
import { VoiceStrip } from './VoiceStrip'
import { Waveform } from './Waveform'
import type { Connection } from './whenBack'

export const drafts = new Drafts<{ text: string; files: File[]; replyTo?: MessageQuote; about?: About }>(storedDrafts(platform.storage + '-draft/', () => localStorage))
export const messageIds = new MessageIds()

/** What the chat puts into the message box. */
export type ComposerHandle = { restore: (text: string) => void; suggest: (text: string, others: string[]) => void; quote: (message: MessageQuote) => void; about: (about?: About) => void; stopDictation: () => void }

/** The message box owns its text, so typing and streaming do not render each other. */
export const Composer = memo(function Composer({ handle, input: box, draftKey, blocked, submitting, generating, stopping, deliver, stop, onProblem, onResize, tools, near, connection, chat, onTalk }: {
  handle: Ref<ComposerHandle>; input: RefObject<HTMLTextAreaElement | null>; draftKey: string
  blocked: boolean; submitting: boolean; generating: boolean; stopping: boolean
  deliver: (text: string, files: File[], tapped: number, replyTo?: MessageQuote) => Promise<boolean>; stop: () => void
  onProblem: (message: string) => void; onResize: () => void
  /** Stand in a row of their own below the text, on a wide screen. */ tools?: ReactNode
  /** The window that the owner was in. It goes along only if they add it with the plus. */ near?: Extract<About, { kind: 'window' }>
  /** Begins a spoken conversation in this chat. */ chat?: string; onTalk?: () => void
  /** What is known about the server. A recording is made without it, and waits for it. */ connection?: Connection
}) {
  const { t, language } = useLocale()
  const { called } = useChief(), onCall = useOnCall(chat)
  const [input, setInput] = useState(() => drafts.get(draftKey)?.text ?? '')
  const [files, setFiles] = useState<File[]>(() => drafts.get(draftKey)?.files ?? [])
  const [replyTo, setReplyTo] = useState(() => drafts.get(draftKey)?.replyTo)
  const [about, setAbout] = useState(() => drafts.get(draftKey)?.about)
  const [fileIssues, setFileIssues] = useState<ReturnType<typeof addMessageFiles>['issues']>([])
  const filePicker = useRef<HTMLInputElement>(null), [adding, setAdding] = useState(false)
  useEffect(() => setAdding(false), [near])
  useEffect(() => { drafts.keep(draftKey, input || files.length || replyTo || about ? { text: input, files, ...(replyTo && { replyTo }), ...(about && { about }) } : undefined) }, [draftKey, input, files, replyTo, about])
  // Also reaches a chat that was closed and opened again while its message was on the way.
  useEffect(() => drafts.subscribe((chat, sent, returned) => {
    if (chat !== draftKey) return
    if (returned) { setInput(returned.text); setFiles(returned.files); setReplyTo(returned.replyTo); setAbout(returned.about) }
    if (sent === undefined) return
    setInput(value => value === sent ? '' : value)
    setFiles([])
    setReplyTo(undefined)
    setAbout(undefined)
    setFileIssues([])
  }), [draftKey])

  function addFiles(incoming: File[]) {
    if (!incoming.length) return
    const next = addMessageFiles(files, incoming)
    setFiles(next.files)
    setFileIssues(next.issues)
  }

  const mentions = useMentions(input, setInput, box)

  const beforeDictation = useRef('')
  const dictation = useListening(language, {
    onText: text => setInput(joinSpeech(beforeDictation.current, text)),
    onProblem, onEnd: send => { if (send) setHeard(true); else box.current?.focus({ preventScroll: true }) },
    onResume: () => { beforeDictation.current = input.trim() },
  }, { hints: [called], keep: { chat: draftKey, connection } })
  // Send, pressed while recording, waits for the words, and then until the message before is out.
  const [heard, setHeard] = useState(false)
  useEffect(() => { if (heard && !blocked && !submitting) { setHeard(false); void submit(performance.now()) } }, [heard, blocked, submitting])
  function dictate() { onProblem(''); beforeDictation.current = input.trim(); void dictation.start() }
  function sendRecording() { onProblem(''); dictation.stop(true) }
  function discard() { dictation.cancel(); setInput(beforeDictation.current) }

  useImperativeHandle(handle, () => ({
    restore: text => setInput(value => value || text),
    // Another suggestion takes the place of an untouched one. The user's own words stay.
    suggest: (text, others) => setInput(value => others.includes(value.trim()) ? text : joinText(value, text)),
    quote: setReplyTo, about: setAbout,
    // What was said and waits for the server stays.
    stopDictation: () => { if (dictation.listening) dictation.cancel() },
  }), [dictation.cancel, dictation.listening])

  const pressed = useRef(0)
  async function submit(tapped: number) {
    if ((!input.trim() && !files.length) || submitting || blocked || unheard) return
    dictation.cancel()
    // The message leaves the box at once, and returns only if it cannot be sent.
    drafts.sent(draftKey, input)
    if (!await deliver(withAbout(input.trim(), about), files, tapped, replyTo)) drafts.giveBack(draftKey, { text: input, files, ...(replyTo && { replyTo }), ...(about && { about }) })
  }

  const written = Boolean(input.trim() || files.length)
  const levels = dictation.levels, recording = Boolean(levels)
  useLayoutEffect(onResize, [files.length, replyTo, about, recording, onResize])
  // Browsers that cannot size the box by its text yet.
  useLayoutEffect(() => {
    const field = box.current
    if (!field || CSS.supports('field-sizing', 'content')) return
    field.style.height = 'auto'; field.style.height = field.scrollHeight + 'px'
  }, [input, recording, box])
  // The box can be hidden during a recording, and takes the focus back after it.
  const wasRecording = useRef(false)
  useEffect(() => { if (wasRecording.current && !recording) box.current?.focus({ preventScroll: true }); wasRecording.current = recording }, [recording])
  // Sending now would lose what was said and is not in the box yet.
  const unheard = dictation.silent || dictation.working
  return (
    <form className={'composer' + (recording ? ' recording' : '') + (tools ? ' has-tools' : '')} onSubmit={event => { event.preventDefault(); void submit(pressed.current || event.timeStamp); pressed.current = 0 }}
      onPaste={event => {
        const incoming = clipboardMessageFiles(event.clipboardData)
        if (!incoming.length) return
        event.preventDefault()
        addFiles(incoming)
      }}>
      <input type="file" multiple hidden ref={filePicker} onChange={event => {
        addFiles(Array.from(event.currentTarget.files ?? []))
        event.currentTarget.value = ''
        box.current?.focus()
      }} />
      {chat && <VoiceStrip chat={chat} moved={onResize} />}
      {replyTo && <Quote quote={replyTo} onRemove={() => { setReplyTo(undefined); box.current?.focus() }} />}
      {about && <AboutChip about={about} onRemove={() => { setAbout(undefined); box.current?.focus() }} />}
      {files.length > 0 && <ul className="draft-files" aria-label={t('Attachments to send')}>
        {files.map((file, index) => <li key={file.name + ':' + file.lastModified + ':' + index} className={isMessageImage(file) ? 'draft-picture' : undefined} title={file.name}>
          <DraftFilePreview file={file} />
          {!isMessageImage(file) && <span className="draft-file-label"><strong>{file.name}</strong>
            <small>{file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(file.size / 1024)) + ' KB'}</small>
          </span>}
          <button type="button" aria-label={t('Remove {name}', { name: file.name })} onClick={() => {
            setFiles(current => current.filter((_, i) => i !== index))
            setFileIssues([])
          }}><X size={15} /></button>
        </li>)}
      </ul>}
      {fileIssues.length > 0 && <p role="alert" className="feedback attachment-error">{fileIssues.map(issue => t(issue.message, issue.values)).join(' ')}</p>}
      <DraftTags text={input} />
      <MentionList mentions={mentions} />
      <label className="sr-only" htmlFor="message">{t('Message')}</label>
      <textarea id="message" ref={box} value={input} hidden={recording && !input} readOnly={recording} rows={1} placeholder={t(dictation.working ? 'Transcribing…' : dictation.listening ? 'Listening…' : 'Message {name}', { name: called })}
        onChange={event => { setInput(event.target.value); mentions.follow(event.target) }} onSelect={event => mentions.follow(event.currentTarget)} onBlur={mentions.close} {...mentions.field}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && event.keyCode !== 229 && mentions.key(event.key, event.shiftKey)) { event.preventDefault(); event.stopPropagation(); return }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault()
            if (recording) sendRecording()
            else void submit(event.timeStamp)
          }
        }}
      />
      {levels && dictation.waiting && <p className="recording-waits" role="status">{t('Waiting for the server. Your recording is kept.')}</p>}
      {levels ? <div className="composer-actions" role="group" aria-label={t(dictation.working ? 'Transcribing…' : 'Listening…')}>
        <button type="button" className="voice-button" aria-label={t('Cancel')} title={t('Cancel')} onClick={discard}><X size={19} /></button>
        <Waveform levels={levels} still={!dictation.listening} />
        {dictation.failed ? <button type="button" className="voice-button" aria-label={t('Try again')} title={t('Try again')} onClick={() => { onProblem(''); dictation.stop() }}><RotateCw size={18} /></button>
          : <button type="button" className="voice-button" aria-label={t(dictation.working ? 'Transcribing…' : 'Stop dictation')} title={t(dictation.working ? 'Transcribing…' : 'Stop dictation')} disabled={dictation.working}
            onClick={() => dictation.stop()}>{dictation.working ? <LoaderCircle className="spinner" size={18} /> : <Square size={14} fill="currentColor" />}</button>}
        <button type="button" className="send-button" aria-label={t('Send message')} title={t('Send message')} disabled={dictation.working && dictation.sends}
          onClick={sendRecording}><ArrowUp size={21} /></button>
      </div> : <div className="composer-actions">
        <div className="composer-tools">
          <button type="button" className="attachment-button" aria-label={t('Add attachments')} title={t('Add attachments')}
            aria-expanded={near && adding} onClick={() => { if (near && !about) setAdding(!adding); else filePicker.current?.click() }}><Plus size={tools ? 18 : 21} /></button>
          {tools && <button type="button" className="attachment-button" aria-label={placeText(language, 'tag')} title={placeText(language, 'tag')} disabled={submitting} onClick={mentions.begin}><AtSign size={16} /></button>}
          {tools}
        </div>
        <div className="composer-submit">
          {generating && <button className="stop-generation" type="button" title={t('Stop generating')}
            aria-label={t('Stop generating')} disabled={stopping} onClick={stop}>
            {stopping ? <LoaderCircle className="spinner" size={16} /> : <Square size={15} />}
          </button>}
          {/* The send button takes the place of the microphone when there is something to send. */}
          {onTalk && voiceAvailable && !written && !onCall && !dictation.listening && !dictation.working && <button type="button" className="voice-button" aria-label={t('Talk to {name}', { name: called })} title={t('Talk to {name}', { name: called })} disabled={blocked} onClick={onTalk}><AudioLines size={18} /></button>}
          {voiceAvailable && !onCall && (!written || dictation.listening || dictation.working) && <button type="button" className="voice-button" aria-label={t(dictation.listening ? 'Stop dictation' : 'Dictate')} title={t(dictation.listening ? 'Stop dictation' : 'Dictate')} aria-pressed={dictation.listening} disabled={dictation.working}
            onClick={() => { if (dictation.listening) dictation.stop(); else dictate() }}>{dictation.working ? <LoaderCircle className="spinner" size={18} /> : <Mic size={18} />}</button>}
          {(!voiceAvailable || written || submitting) && <button className="send-button" type="submit" aria-label={t('Send message')} onClick={event => { pressed.current = event.timeStamp }}
            disabled={!written || submitting || blocked || unheard}>
            {submitting ? <LoaderCircle className="spinner" size={20} /> : <ArrowUp size={21} />}
          </button>}
        </div>
      </div>}
      {near && adding && <div className="composer-adds">
        <button type="button" onClick={() => { setAdding(false); filePicker.current?.click() }}><FileText size={16} aria-hidden="true" />{t('Add attachments')}</button>
        <button type="button" onClick={() => { setAdding(false); setAbout(near); box.current?.focus() }}><AppWindow size={16} aria-hidden="true" />{deskText(language, 'sayWhere', { app: near.app })}{near.title && <small>{near.title}</small>}</button>
      </div>}
    </form>
  )
})

function DraftFilePreview({ file }: { file: File }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!isMessageImage(file)) return
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <span className="draft-file-preview">{isMessageImage(file) && src
    ? <img src={src} alt="" onError={() => setSrc('')} />
    : <FileText size={17} aria-hidden="true" />}</span>
}
