import { AppCard } from '../apps/AppCard'
import { MentionText } from '../topics/MentionText'
import { CardView } from './cards/CardView'
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { Check, ChevronLeft, ChevronRight, CircleAlert, Download, Image as Picture, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { MarkdownText } from './MarkdownText'
import { Arrivals, Grow } from './Grow'
import type { Arrival } from './arrivals'
import { Roll } from './Roll'
import { KamiReaction, MessageFooter, MessageLink, OfferButtons, Quote, UpdatedLink, type MessageCalls } from './MessageParts'
import { quoteOf, type ChatMark, type OfferedReplies } from './marks'
import { useLanding } from './reaction'
import { splitReplies } from './replies'
import { readAbout } from './about'
import { AboutChip } from './AboutChip'
import { WorkLine } from './WorkLine'
import { workOf, type Work } from './work'
import { useWide } from '../layout/wide'
import { ChatVideo } from './ChatVideo'
export { MarkdownText } from './MarkdownText'
import { fetchChatFile } from '../api/controller'
import { saveFile } from '../documents/download'
import { inTurn } from './pictures'
import { DocumentCard } from '../documents/DocumentCard'
import { FileIcon } from '../files/FileIcon'
import { groupDisplaySections, messageBlocksForDisplay, messageText, showsNothing, type ChatImage, type DisplayBlock, type FileRef, type Message, type ToolBlock, type Transcript } from './transcript'

type SessionAddress = { userId: string; sessionId?: string; fileBase?: string }

type MessageProps = SessionAddress & { message: Message; work?: Work; inlineAnchors?: ReadonlySet<string>; renderInline?: (after: string) => Arrival<ReactNode>[]; /** Texts that fold away once they say nothing new, and whether they do now. */ folds?: ReadonlyMap<string, boolean>; tools: Transcript['toolResults']; onOpenApp: (id: string) => void; /** Lies over the lower edge of the bubble. */ badge?: ReactNode }
/** `place` is the saved ID of a message. One that is still arriving has none, and nothing can be put on it. */
type BubbleProps = Omit<MessageProps, 'work' | 'badge'> & { /** Its turn goes on. */ running?: boolean; place?: string; mark?: ChatMark; offer?: OfferedReplies; busy?: boolean; calls: MessageCalls }
/** One bot answers in each chat, so messages carry no picture or name. Screen readers still hear who speaks. */
export const MessageBubble=memo(function MessageBubble({place,mark,offer,busy,calls,running=false,...props}:BubbleProps) {
 const {t}=useLocale();const {called}=useChief();const {message}=props;const {replyTo}=message
 const lands=useLanding(mark?.kami)
 const wide=useWide(),{tools}=props,work=useMemo(()=>wide&&message.role==='assistant'?workOf(message,tools,running,t):undefined,[wide,message,tools,running,t])
 if(message.role==='notice')return <Grow><p className="chat-status">{t(messageText(message))}</p></Grow>
 const assistant=message.role==='assistant'
 if(!mark?.link&&!mark?.updated&&!offer&&showsNothing(message,props.tools,props.inlineAnchors))return null
 // What somebody reacted to stays.
 const folds=mark?.user?undefined:work?.folds.size?new Map([...work.folds,...props.folds??[]]):props.folds
 const quiet=assistant&&!!folds&&message.blocks.every(block=>block.type==='tool'||folds.get(block.id))
 const ends=<>{mark?.updated&&<UpdatedLink update={mark.updated} open={calls.update}/>}
 {offer&&<OfferButtons offer={offer} busy={busy} choose={(text,tapped)=>calls.choose(text,tapped,offer.apart&&place?quoteOf(message,place):undefined)}/>}
 {place&&!quiet&&<MessageFooter message={message} place={place} mark={mark} calls={calls}/>}</>
 const body=<article className={'message '+(assistant?'assistant-message':'user-message')+(quiet?' quiet':'')} aria-label={assistant?called:undefined} data-message={message.id} data-place={place} data-turn={message.turn}>
 {replyTo&&<Quote quote={replyTo} onShow={()=>calls.show(replyTo.messageId)}/>}
 {mark?.link&&(assistant?<Grow><MessageLink link={mark.link} open={calls.open}/></Grow>:<MessageLink link={mark.link} open={calls.open}/>)}
 <MessageContent {...props} folds={folds} work={work} badge={!assistant&&mark?.kami&&<KamiReaction key={mark.kami} emoji={mark.kami} lands={lands}/>}/>
 {assistant?<Grow className="message-end">{ends}</Grow>:ends}</article>
 // What Kami says rolls in, and makes its own room.
 return assistant?body:<Grow>{body}</Grow>
})
export function MessageContent({message,tools,onOpenApp,inlineAnchors,renderInline,folds,work,badge,...address}:MessageProps){
 const {t}=useLocale();const isAssistant=message.role==='assistant'
 const show = (block: DisplayBlock): ReactNode => {
          switch (block.type) {
            case 'app':
              return <AppCard key={block.id} app={block.app} place={address.sessionId + '/' + block.id} onOpen={onOpenApp} t={t} />
            case 'card':
              return <CardView key={block.id} callId={block.callId} card={block.card} userId={address.userId} />
            case 'text': {
              if (!isAssistant) { const { about, text } = readAbout(block.text); return <div key={block.id}>{about && <AboutChip about={about} />}<MentionText text={text} /></div> }
              const { text } = splitReplies(block.text)
              // A text can start to fold later, so the elements are the same for each of them.
              return text.trim() && <div key={block.id} className="message-fold" data-folded={folds?.get(block.id)} inert={folds?.get(block.id)}><div><Roll play={block.play} take={block.take}><MarkdownText text={text} /></Roll></div></div>
            }
            case 'image-tools':
              return <ImageToolGroup key={block.id} blocks={block.tools} images={block.images} tools={tools} {...address} />
            case 'video':
              return block.file.source === 'presented' && <ChatVideo key={block.id} path={block.file.path} name={block.name} description={block.description} {...address} />
            case 'file':
              return block.file.source === 'presented' && block.file.document ? <DocumentCard key={block.id} userId={address.userId} document={{ id: block.file.document, name: block.name || t('Attachment'), path: block.file.path, file: () => fetchChatFile(address.userId, address.sessionId!, block.file, block.name, undefined, address.fileBase) }} description={block.description} /> : <FileBlock key={block.id} name={block.name} description={block.description} file={block.file} own={block.own} {...address} />
            case 'image-row':
              return <ImageStrip key={block.id}>
                {block.images.map(image => <ImageBlock key={image.id} image={image} {...address} />)}
              </ImageStrip>
          }
 }
 const anchors = useMemo(() => work ? new Set([...inlineAnchors ?? [], work.after]) : inlineAnchors, [work, inlineAnchors])
 const sections = groupDisplaySections(messageBlocksForDisplay(message), tools, anchors)
 return <div className={isAssistant?'message-blocks markdown':'message-blocks'}>
  {isAssistant ? <Arrivals items={sections.flatMap(section => [...section.blocks.map(block => ({ key: block.id, node: show(block), bare: block.type === 'text' })), ...work && section.after === work.after ? [{ key: 'work', node: <WorkLine work={work} /> }] : [], ...renderInline?.(section.after) ?? []])} />
   : sections.flatMap(section => section.blocks.map(show))}
  {badge}
 </div>
}
export function AttachmentContent({file,kind,name,...address}:SessionAddress & {file:FileRef;kind:'image'|'file';name?:string}){
 return kind==='image'?<ImageStrip><ImageBlock image={{id:name??'image',file,name}} {...address}/></ImageStrip>:<FileBlock name={name} file={file} {...address}/>
}

function FileBlock({ name, description, file, own, userId, sessionId, fileBase }: SessionAddress & { name?: string; description?: string; file: FileRef; own?: string }) {
  const { t } = useLocale()
  const filename = name || t('Attachment')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download() {
    if (!sessionId) return
    setBusy(true)
    setError('')
    try {
      const blob = own ? await (await fetch(own)).blob() : await fetchChatFile(userId, sessionId, file, name, undefined, fileBase)
      const href = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = href
      link.download = filename
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch {
      setError('File unavailable.')
    } finally {
      setBusy(false)
    }
  }
  return <div className="file-delivery">
    <button type="button" className="chat-file" disabled={busy || !sessionId} onClick={() => { void download() }}>
      <FileIcon name={filename} /><span className="chat-file-copy"><strong>{filename}</strong><small>{description || t('Download file')}</small></span>
      {busy ? <LoaderCircle size={17} className="spinner" /> : <Download size={17} aria-hidden="true" />}
    </button>
    {error && <div className="feedback" role="status">{t(error)}</div>}
  </div>
}

function ImageStrip({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const { t } = useLocale()
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: 1, right: 1 })
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setEdges({
      left: 1 - Math.min(1, Math.max(0, node.scrollLeft - 2) / 24),
      right: 1 - Math.min(1, Math.max(0, node.scrollWidth - node.clientWidth - node.scrollLeft - 2) / 24),
    })
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    node.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => { observer.disconnect(); node.removeEventListener('scroll', measure) }
  }, [children])
  const shift = (direction: number) => ref.current?.scrollBy({ left: direction * 140, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  return <div className="chat-image-scroller"><div ref={ref} className={'chat-image-row' + (compact ? ' compact-images' : '')}
    role="region" aria-label={t('Images — scroll horizontally')} tabIndex={0}
    style={{ '--image-edge-left': edges.left, '--image-edge-right': edges.right } as CSSProperties}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      shift(event.key === 'ArrowLeft' ? -1 : 1)
    }}>{children}</div>
    {edges.left < 1 && <button className="image-scroll-arrow previous" type="button" aria-label={t('Previous images')} onClick={() => shift(-1)}><ChevronLeft size={16} /></button>}
    {edges.right < 1 && <button className="image-scroll-arrow next" type="button" aria-label={t('Next images')} onClick={() => shift(1)}><ChevronRight size={16} /></button>}
  </div>
}

function ImageToolGroup({ blocks, images, tools, ...address }: SessionAddress & { blocks: ToolBlock[]; images: ChatImage[]; tools: Transcript['toolResults'] }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(true)
  const running = blocks.filter(block => !tools[block.callId]?.status).length
  const failed = blocks.some(block => tools[block.callId]?.status === 'failed' || tools[block.callId]?.status === 'cancelled')
  const count = images.length + running || blocks.length
  return <section className="image-tool-group">
    <button className="image-tool-header" type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Picture size={15} aria-hidden="true" /><span>{t(blocks[0].name === 'readimage' ? 'View images' : 'Generate image')}</span>
      <small>{count === 1 ? t('1 image') : t('{count} images', { count })}</small>
      {running ? <LoaderCircle size={13} className="spinner image-tool-state" aria-label={t('Running')} />
        : failed ? <CircleAlert size={13} className="image-tool-state" aria-label={t('Failed')} />
          : <Check size={13} className="image-tool-state" aria-label={t('Finished')} />}
      <ChevronRight size={14} className={open ? 'image-tool-chevron expanded' : 'image-tool-chevron'} aria-hidden="true" />
    </button>
    <div className="image-tool-body" hidden={!open}>
      {(images.length > 0 || running > 0) && <ImageStrip compact>
        {images.map(image => <ImageBlock key={image.id} image={image} {...address} />)}
        {Array.from({ length: Math.min(3, running) }, (_, index) => <div className="chat-image-placeholder" key={'pending/' + index} aria-label={t('Loading image')}><LoaderCircle size={18} className="spinner" /></div>)}
      </ImageStrip>}
      {!images.length && !running && <p className="chat-status">{t('No images to display.')}</p>}
    </div>
  </section>
}

function ImageBlock({ image, userId, sessionId, fileBase }: SessionAddress & { image: ChatImage }) {
  const { t } = useLocale()
  const { file, name, width, height } = image
  // What was sent from here is shown from here. If that copy is gone, the server has another.
  const [lost, setLost] = useState(false), own = lost ? undefined : image.own
  const identity = file.source === 'attachment' ? file.attachmentId : file.path
  const [href, setHref] = useState(own ?? '')
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [preview, setPreview] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (preview) dialog.current?.showModal()
    else dialog.current?.close()
  }, [preview])
  useEffect(() => {
    if (own) { setHref(own); setFailed(false); return }
    if (!sessionId) return
    const abort = new AbortController()
    let objectURL = ''
    setHref('')
    setFailed(false)
    void inTurn(() => fetchChatFile(userId, sessionId, file, name, abort.signal, fileBase, 640), abort.signal).then(blob => {
      if (abort.signal.aborted) return
      objectURL = URL.createObjectURL(blob)
      setHref(objectURL)
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => { abort.abort(); if (objectURL) URL.revokeObjectURL(objectURL) }
  }, [userId, sessionId, file.source, own || identity, name, retry, fileBase])
  // The whole screen gets a sharper copy. The one from the chat stands there until it has come.
  const [full, setFull] = useState(''), [trouble, setTrouble] = useState(false), [again, setAgain] = useState(0), [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!preview || own || !sessionId) return
    const abort = new AbortController()
    let made = ''
    setTrouble(false)
    void fetchChatFile(userId, sessionId, file, name, abort.signal, fileBase, 1600).then(blob => { if (!abort.signal.aborted) setFull(made = URL.createObjectURL(blob)) })
      .catch(() => { if (!abort.signal.aborted) setTrouble(true) })
    return () => { abort.abort(); setFull(''); if (made) URL.revokeObjectURL(made) }
  }, [preview, again, userId, sessionId, file.source, own || identity, name, fileBase])
  async function save() {
    setSaving(true)
    try { saveFile(own ? await (await fetch(own)).blob() : await fetchChatFile(userId, sessionId!, file, name, undefined, fileBase), name || 'image') } catch { setTrouble(true) } finally { setSaving(false) }
  }
  if (failed) return file.source === 'presented'
    ? <FileBlock name={name} file={file} userId={userId} sessionId={sessionId} fileBase={fileBase} />
    : <button className="chat-image-retry" type="button" onClick={() => setRetry(value => value + 1)}><RotateCcw size={18} /><span>{t('Image unavailable. Retry')}</span></button>
  if (!href) return <div className="chat-image-placeholder" aria-label={t('Loading image')}><LoaderCircle size={18} className="spinner" /></div>
  return <><button type="button" className="chat-image-button" aria-label={name || t('Open image')} onClick={() => setPreview(true)}>
    <img className="chat-image" src={href} alt={name || t('Attachment')} width={width} height={height} onError={() => { if (own) setLost(true); else setFailed(true) }} />
  </button><dialog ref={dialog} className="image-preview" aria-label={t('Image preview')} onCancel={event => { event.preventDefault(); setPreview(false) }} onClick={event => { if (event.target === event.currentTarget) setPreview(false) }}>
    <div className="image-preview-actions">{!own && !full && !trouble && <LoaderCircle size={21} className="spinner" aria-label={t('Loading image')} />}{trouble && <button type="button" className="text-button" onClick={() => setAgain(value => value + 1)}>{t('Image unavailable. Retry')}</button>}
      <button type="button" className="icon-button" disabled={saving} aria-label={t('Download image')} onClick={() => void save()}>{saving ? <LoaderCircle size={21} className="spinner" /> : <Download size={21} />}</button><button type="button" className="icon-button" aria-label={t('Close image')} onClick={() => setPreview(false)}><X size={23} /></button></div>
    <img src={full || href} alt={name || t('Attachment')} />
  </dialog></>
}
