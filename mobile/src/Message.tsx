import { AppCard } from './AppCard'
import { CardView } from './cards/CardView'
import { useLocale } from './locale'
import { memo, useContext, useRef, type ComponentRef, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type TextProps } from 'react-native'
import { MarkdownText } from './MarkdownText'
import { Arrivals, BubbleGlow, Fold, Grow, Nudge, Roll } from './motion'
import type { Arrival } from '../../frontend/src/chat/arrivals'
import { hasPanel } from './markdownSource'
import { useMentionable } from './topics/DraftTags'
import { quoteOf, type ChatMark, type MessageLink as Link, type MessageQuote, type OfferedReplies } from '../../frontend/src/chat/marks'
import { KamiReaction, LinkRoom, MessageLink, Quote, Reaction, UpdatedLink, type MessageUpdate } from './MessageParts'
import { useRequestPlace } from './cards/requests'
import { Replies } from './Replies'
import { SwipeToReply } from './SwipeToReply'
import { LongPressContext } from './WorkspaceGestures'
import { useLanding } from '../../frontend/src/chat/reaction'
import { splitReplies } from '../../frontend/src/chat/replies'
import { ChatVideo } from './ChatVideo'
import { Ellipsis } from 'lucide-react-native'
import { groupDisplaySections, messageBlocksForDisplay, showsNothing, type DisplayBlock, type Message as Item, type Play, type Transcript } from '../../frontend/src/chat/transcript'
import { Controller } from './api'
import { DocumentCard } from './DocumentViewer'
import { FileTile, Images, ImageTools, type Preview } from './MessageMedia'
export type { Preview } from './MessageMedia'
import { edge, Hint, ink, muted, s, userBubble, userWords, WordsContext } from './messageTheme'
import { chatCardSurface, chatGap } from './chatAppearance'
import { LookContext, useWordGround } from './themes/look'

/** One bot answers in each chat, and the header shows it, so messages carry no picture or name. */
export function MessageLayout({ user, wide, children }: { user?: boolean; wide?: boolean; children: ReactNode }) {
  const look = useContext(LookContext)
  return <View style={[styles.message, user && { alignItems: 'flex-end' }]}>
    <View style={[styles.content, user && [styles.bubble, styles.apart, look && { backgroundColor: look.paint.bubble }], user && wide && { width: styles.bubble.maxWidth }]}>{user && <BubbleGlow shape={styles.bubble} />}<WordsContext.Provider value={user ? look?.paint.words ?? userWords : undefined}>{children}</WordsContext.Provider></View>
  </View>
}

type MessageContentProps = { api: Controller; fileBase?: string; id: string; message: Item; results: Transcript['toolResults']; openImage: (image: Preview) => void; inlineAnchors?: ReadonlySet<string>; renderInline?: (after: string) => Arrival<ReactNode>[]; onOpenApp: (id: string) => void
  /** Texts that fold away once they say nothing new, and whether they do now. */
  folds?: ReadonlyMap<string, boolean>
  /** The topic that the message comes from. It stands over the message, as a tab if that begins with a bubble. */
  topic?: { link: Link; open: (link: Link) => void }
  /** Stands at the end of the last bubble of Kami. */
  below?: ReactNode }

/** `place` is the saved ID of a message. One that is still arriving has none, and nothing can be put on it. */
type MessageViewProps = Omit<MessageContentProps, 'topic' | 'below'> & {
  /** The tasks that stand in the message, with spaces between them. */
  tasks?: string
  highlighted?: boolean; place?: string; mark?: ChatMark & { updated?: MessageUpdate }; offer?: OfferedReplies; busy?: boolean; screenReader: boolean
  frame: (messageId: string, view: ComponentRef<typeof View> | null) => void
  react: (messageId: string, emoji: string) => void; /** Opens the menu of a message that is held. */ act: (message: Item, messageId: string, view: ComponentRef<typeof View>, event: GestureResponderEvent) => void; reply: (message: Item, messageId: string) => void; choose: (text: string, tapped: number, quote?: MessageQuote) => void
  /** Opens the chat that a message is about. */
  openLink: (link: Link) => void
  /** Shows the message that corrects this one. */
  openUpdate: (update: MessageUpdate) => void
}

export const MessageView = memo(function MessageView({ tasks, highlighted, place, mark, offer, busy, screenReader, frame, react, act, reply, choose, openLink, openUpdate, ...props }: MessageViewProps) {
  const { t } = useLocale(), placed = useRequestPlace(props.message.role === 'user' ? undefined : place, props.message.role === 'user' ? undefined : tasks), lands = useLanding(mark?.kami)
  const { message } = props, ground = useWordGround()
  if (message.role === 'notice') return <Grow after={chatGap}><View style={styles.notice}><View style={ground}><Hint>{message.blocks.map(block => block.type === 'text' ? t(block.text) : '').join(' ')}</Hint></View></View></Grow>
  if (!mark?.link && !mark?.updated && !offer && showsNothing(message, props.results, props.inlineAnchors)) return null
  const user = message.role === 'user'
  const emoji = user ? undefined : mark?.user
  const held = useRef<ComponentRef<typeof View>>(null)
  const open = place ? (event: GestureResponderEvent) => { if (held.current) act(message, place, held.current, event) } : undefined
  // Not one element for a screen reader, which would hide the links and buttons inside.
  const body = <LongPressContext value={open}><SwipeToReply onLayout={placed} reply={place ? () => reply(message, place) : undefined}><Pressable ref={view => { held.current = view; if (!user && place) frame(place, view) }} collapsable={false} accessible={false} onLongPress={open}>
    <Nudge on={!!highlighted} side={user ? 'right' : 'left'}>    <MessageLayout user={user} wide={user && message.blocks.some(block => block.type === 'text' && hasPanel(block.text))}>
      <MessageContent {...props} folds={mark?.user ? undefined : props.folds} topic={mark?.link && { link: mark.link, open: openLink }}
        below={offer && <Replies offer={offer} disabled={busy} choose={text => choose(text, performance.now(), offer.apart && place ? quoteOf(message, place) : undefined)} />} />
    </MessageLayout>{user && !!mark?.kami && <KamiReaction key={mark.kami} emoji={mark.kami} lands={lands} />}</Nudge>
    {mark?.updated && <Grow before={6}><UpdatedLink update={mark.updated} open={openUpdate} /></Grow>}
    {(!!emoji || screenReader && open) && <Grow before={6}><View style={[styles.footer, user && { alignSelf: 'flex-end' }]}>
      {!!emoji && <Reaction emoji={emoji} remove={!user && place ? () => react(place, emoji) : undefined} />}
      {screenReader && open && <Pressable accessibilityRole="button" accessibilityLabel={t('Message actions')} onPress={open} style={styles.more}><Ellipsis size={18} color={muted} /></Pressable>}
    </View></Grow>}
  </Pressable></SwipeToReply></LongPressContext>
  // What Kami says rolls in, and makes its own room.
  return user ? <Grow side="right" after={chatGap} place={place} inner={tasks}>{body}</Grow> : <>{body}<Grow><View style={{ height: chatGap }} /></Grow></>
})

/** What Kami says stands in bubbles. Cards, media and tools have a look of their own and stand between them. */
function MessageContent({ api, id, message, results, openImage, onOpenApp, inlineAnchors, renderInline, folds, fileBase, topic, below }: MessageContentProps) {
  const { t } = useLocale(), kamiGround = useContext(LookContext)?.paint.kami
  const parts: Arrival<ReactNode>[] = [], kami = message.role === 'assistant'
  let said: ReactNode[] = [], first = '', play: Play | undefined, take: number | undefined, wide = false, folded = false, tabbed = false
  const say = (key: string, node: ReactNode) => { if (!said.length) first = key; said.push(<View key={key}>{node}</View>) }
  const flush = () => { const tab = topic && !parts.length; if (said.length) { tabbed ||= !!tab; parts.push({ key: 'said-' + first, bare: true, node: <Fold key={'said-' + first} folded={folded} gap={parts.length ? 0 : between}>
    <Roll play={play} take={take} before={parts.length ? between : 0} wide={wide} surface={[styles.assistantBubble, kamiGround && { backgroundColor: kamiGround }, tab && styles.tabbed]} ground={kamiGround ?? chatCardSurface.backgroundColor as string} inside={styles.words} below={wordsBelow} back={<BubbleGlow shape={tab ? { ...styles.assistantBubble, ...styles.tabbed } : styles.assistantBubble} />}>{tab && <LinkRoom link={topic.link} />}{said}</Roll></Fold> }) } said = []; play = take = undefined; wide = folded = false }
  const quote = message.replyTo && <Quote key="quote" quote={message.replyTo} />
  if (quote && kami) say('quote', quote)
  else if (quote) parts.push({ key: 'quote', node: quote })
  for (const section of groupDisplaySections(messageBlocksForDisplay(message), results, inlineAnchors)) {
    for (const block of section.blocks) {
      if (block.type !== 'text' || !kami) { flush(); const node = show(block); if (node) parts.push({ key: block.id, node }); continue }
      const { text } = splitReplies(block.text)
      if (!text.trim()) continue
      say(block.id, <MarkdownText text={text} />)
      play = block.play; take = block.take
      wide ||= hasPanel(text)
      folded ||= !!folds?.get(block.id)
    }
    const inline = renderInline?.(section.after)
    if (inline?.length) { flush(); parts.push(...inline) }
  }
  if (below) say('below', <View style={styles.below}>{below}</View>)
  flush()
  return <>{topic && <MessageLink key="link" tab={tabbed} link={topic.link} open={topic.open} />}{kami ? <Arrivals items={parts} before={between} /> : parts.map(({ node }) => node)}</>

  function show(block: DisplayBlock) {
    if (block.type === 'app') return <AppCard key={block.id} app={block.app} place={id + '/' + block.id} onOpen={onOpenApp} />
    if (block.type === 'card') return <CardView key={block.id} callId={block.callId} card={block.card} api={api} />
    if (block.type === 'text') return <OwnText key={block.id} text={block.text} />
    if (block.type === 'video') return block.file.source === 'presented' && <ChatVideo key={block.id} api={api} sessionId={id} fileBase={fileBase} path={block.file.path} name={block.name} description={block.description} />
    if (block.type === 'file') {
      const delivery = block.file.source === 'presented'
        ? { account: api.profile.account, path: block.file.path }
        : undefined
      const file = { uri: api.fileURL(id, block.file, block.name, fileBase), headers: api.headers, name: block.name || t('附件') }
      if (block.file.source === 'presented' && block.file.document) return <DocumentCard key={block.id} document={{ id: block.file.document, name: file.name, path: block.file.path }} file={file} description={block.description} />
      return <FileTile key={block.id} delivery={delivery} preview={block.own ? { ...file, uri: block.own, headers: {} } : file} />
    }
    if (block.type === 'image-tools') return <ImageTools fileBase={fileBase} key={block.id} tools={block.tools} images={block.images} results={results} api={api} sessionId={id} openImage={openImage} />
    return <Images fileBase={fileBase} key={block.id} images={block.images} api={api} sessionId={id} openImage={openImage} />
  }
}

/** Plain words on the owner's bubble, in its colour of words. */
export function OwnWords({ style, ...props }: TextProps) { return <Text {...props} style={[style, { color: useContext(WordsContext) }]} /> }
/** What the owner wrote, with the topics and apps that it names marked. */
function OwnText({ text }: { text: string }) {
  const mentions = useMentionable()
  return <MarkdownText text={text} mentions={text.includes('@') ? mentions : undefined} />
}

const between = 8, wordsBelow = 10
const styles = StyleSheet.create({
  notice: { alignItems: 'center', paddingVertical: 8 },
  message: { gap: 4 },
  content: { flexShrink: 1, minWidth: 0 },
  apart: { gap: between },
  bubble: { maxWidth: '83%', borderRadius: 20, backgroundColor: userBubble, paddingHorizontal: 15, paddingVertical: 10 },
  assistantBubble: chatCardSurface,
  words: { paddingHorizontal: 15, paddingVertical: wordsBelow, gap: 12 },
  tabbed: { borderTopLeftRadius: 0 },
  below: { gap: 10, paddingBottom: 5 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tools: { alignSelf: 'stretch' },
  toolHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7 },
  toolRow: { minHeight: 38, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopColor: edge, borderTopWidth: StyleSheet.hairlineWidth },
})
