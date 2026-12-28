import type { ReactNode } from 'react'
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Check, Pencil, Share2 } from 'lucide-react-native'
import { canPost, chosen, postLabel, postPicture, type PostForm, type PostTarget, type SavedPost } from '../../../frontend/src/chat/cards/post'
import { useFinishedPost, usePost } from '../../../frontend/src/chat/cards/usePost'
import { reviewText } from '../../../frontend/src/agents/review'
import type { Controller } from '../api'
import { AppWidget } from '../apps/AppWidget'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { accent, Button, danger, Field, Hint, line, muted, s } from '../ui'
import { CardFrame } from './CardView'

type Post = ReturnType<typeof usePost>

/** A post for social networks. It waits here until the owner presses Post, who can first write in it.
 *  Afterwards it shows what became of it on each network, until nothing is left to do. */
export function PostCard({ post: sent, api }: { post: SavedPost; api: Controller }) {
  const { t, language } = useLocale(), state = usePost(sent, api.posts), { post } = state
  return <CardFrame icon={Share2} title={post.state === 'waiting' ? reviewText(language, 'post') : t(post.state === 'posting' ? 'Posting…' : 'Not posted everywhere')}><PostBody state={state} api={api} /></CardFrame>
}
export function PostReview({ post, api }: { post: SavedPost; api: Controller }) { return <PostBody state={usePost(post, api.posts)} api={api} /> }

function PostBody({ state, api }: { state: Post; api: Controller }) {
  const { t } = useLocale(), { post, form, busy, error, drawing, previews } = state
  const waiting = post.state === 'waiting'
  return <>
    {!!post.reason && <Text style={s.body}>{post.reason}</Text>}
    {!!drawing.app && <View pointerEvents={previews ? 'auto' : 'none'} importantForAccessibility={previews ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!previews} style={previews ? styles.previews : styles.drawing}>
      <AppWidget app={drawing.app} place={'post/' + post.id} input={drawing.input} flush onSaving={drawing.onSaving} onProblem={drawing.onProblem} /></View>}
    {previews ? chosen(post).filter(target => target.problem).map(target => <Hint key={target.connection} error>{target.network}: {t(target.problem!.text, target.problem!.values)}</Hint>) : form ? <Editor state={state} form={form} api={api} /> : <>
      {post.targets.some(target => !target.own) && !!post.text && <Text selectable style={s.body}>{post.text}</Text>}
      {!!post.pictures.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {post.pictures.map(picture => <Picture key={picture.hash} id={pictureOf(post, picture.hash)} alt={picture.alt} api={api} />)}</ScrollView>}
      <View>{post.targets.map(target => <Network key={target.connection} target={target} state={state} />)}</View>
    </>}
    {drawing.drawn && !form && <Small label={t(previews ? 'Show as text' : 'Show previews')} disabled={busy} onPress={() => drawing.showText(previews)} />}
    {waiting && <Hint>{t('Nothing is posted until you press Post.')}</Hint>}
    {!!error && <Hint error>{t(error)}</Hint>}
    {waiting && <View style={[s.row, { justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
      {form
        ? <><Button label={t('Cancel')} disabled={busy} onPress={state.cancel} />
          <Button label={t('Save')} disabled={busy} onPress={state.save} /></>
        : <><Button label={t('Don’t post')} disabled={busy} onPress={state.refuse} />
          {!previews && <Button label={t('Edit')} disabled={busy} onPress={state.edit}><Pencil size={15} color={accent} /></Button>}</>}
      <Button primary label={form ? t('Post') : postLabel(post, t)} busy={busy} disabled={!form && !canPost(post)} onPress={state.send} />
    </View>}
  </>
}

/** A network's line: its name with a tick while the post waits, and on the right what there is to say. */
function Line({ target, ticked, disabled, onTick, children }: { target: PostTarget; ticked?: boolean; disabled?: boolean; onTick?: () => void; children?: ReactNode }) {
  const name = <>
    {onTick && <View style={[styles.box, ticked && styles.ticked]}>{ticked && <Check size={15} color="#fff" strokeWidth={3} />}</View>}
    <Logo id={target.service} size={19} />
    <Text style={styles.name}>{target.network}</Text><Text numberOfLines={1} style={[s.meta, { flex: 1 }]}>{target.handle || target.name}</Text>
  </>
  return <View style={styles.line}>
    {onTick ? <Pressable accessibilityRole="checkbox" accessibilityLabel={target.network} accessibilityState={{ checked: ticked, disabled }} disabled={disabled} onPress={onTick} style={({ pressed }) => [styles.who, pressed && s.pressed]}>{name}</Pressable>
      : <View style={styles.who}>{name}</View>}
    {children}
  </View>
}

const Count = ({ length, limit }: { length: number; limit: number }) => <Text style={[s.meta, styles.count, length > limit && { color: danger }]}>{length} / {limit}</Text>
const openLink = (url: string) => { void Linking.openURL(url).catch(() => {}) }

function Network({ target, state: { busy, tick, settle } }: { target: PostTarget; state: Post }) {
  const { t } = useLocale()
  const waiting = target.state === 'waiting', sending = target.state === 'pending' || target.state === 'posting'
  return <View style={styles.network}>
    <Line target={target} ticked={target.on} disabled={busy} onTick={waiting ? () => tick(target.connection) : undefined}>
      {waiting ? target.on && <Count length={target.length} limit={target.limit} />
        : target.state !== 'left' && <View accessibilityLiveRegion="polite" style={[s.row, { gap: 5 }]}>{sending && <ActivityIndicator size="small" color={muted} />}
          <Text style={s.meta}>{t(sending ? 'Posting…' : target.state === 'posted' ? 'Posted' : target.state === 'failed' ? 'Not posted' : 'Maybe posted')}</Text></View>}
    </Line>
    {target.on && target.own && <Text selectable style={s.body}>{target.text}</Text>}
    {target.on && !!target.link && <Text numberOfLines={2} style={[s.meta, styles.link]}>{target.link.title}</Text>}
    {target.on && !!target.problem && <Hint error>{t(target.problem.text, target.problem.values)}</Hint>}
    {target.state === 'unclear' && <Hint>{t('Look whether it is there before you post it again.')}</Hint>}
    {(!!target.url || target.state === 'failed' || target.state === 'unclear') && <View style={[s.row, { flexWrap: 'wrap' }]}>
      {!!target.url && <Button label={t('Open')} accessibilityLabel={t('Open') + ': ' + target.network} onPress={() => openLink(target.url!)} />}
      {target.state === 'unclear' && <Button label={t('It’s there')} disabled={busy} onPress={() => settle(target.connection, 'posted')} />}
      {(target.state === 'failed' || target.state === 'unclear') && <>
        <Button label={t(target.state === 'failed' ? 'Try again' : 'Post again')} disabled={busy} onPress={() => settle(target.connection, 'retry')} />
        <Button label={t('Leave it')} disabled={busy} onPress={() => settle(target.connection, 'leave')} /></>}
    </View>}
  </View>
}

function Editor({ state: { post, busy, change }, form, api }: { state: Post; form: PostForm; api: Controller }) {
  const { t } = useLocale()
  const set = (connection: string, patch: Partial<PostForm['targets'][number]>) => change({ targets: form.targets.map(target => target.connection === connection ? { ...target, ...patch } : target) })
  const writing = { multiline: true, editable: !busy, autoCapitalize: 'sentences', autoCorrect: true } as const
  return <>
    <Field label={t('Text')} value={form.text} {...writing} onChangeText={text => change({ text })} />
    {form.pictures.map(picture => <View key={picture.hash} style={{ gap: 6 }}>
      <View style={[s.row, { alignItems: 'flex-start' }]}><Picture id={pictureOf(post, picture.hash)} alt={picture.alt} api={api} small />
        <View style={{ flex: 1 }}><Field label={t('What the picture shows')} value={picture.alt} {...writing} style={{ minHeight: 64 }}
          onChangeText={alt => change({ pictures: form.pictures.map(item => item.hash === picture.hash ? { ...item, alt } : item) })} /></View></View>
      <Small label={t('Remove')} about={picture.alt} disabled={busy} onPress={() => change({ pictures: form.pictures.filter(item => item.hash !== picture.hash) })} />
    </View>)}
    <View>{post.targets.map(target => {
      const item = form.targets.find(one => one.connection === target.connection)
      return item && <View key={target.connection} style={styles.network}>
        <Line target={target} ticked={item.on} disabled={busy} onTick={() => set(target.connection, { on: !item.on })}>
          {item.on && <Count length={Array.from(item.text ?? form.text).length} limit={target.limit} />}</Line>
        {item.on && item.text !== null && <Field label={t('Text for {network}', { network: target.network })} value={item.text} {...writing} onChangeText={text => set(target.connection, { text })} />}
        {item.on && <Small label={item.text === null ? t('Write another text for {network}', { network: target.network }) : t('Use the same text')} disabled={busy} onPress={() => set(target.connection, { text: item.text === null ? form.text : null })} />}
      </View>
    })}</View>
  </>
}

const Small = ({ label, about, disabled, onPress }: { label: string; about?: string; disabled?: boolean; onPress: () => void }) =>
  <Pressable accessibilityRole="button" accessibilityLabel={about ? label + ': ' + about : label} disabled={disabled} onPress={onPress} hitSlop={8} style={({ pressed }) => [styles.small, pressed && s.pressed]}><Text style={s.meta}>{label}</Text></Pressable>

/** The prepared picture for the original one: the first network that has them all, in the same order. */
function pictureOf(post: SavedPost, hash: string) {
  const index = post.pictures.findIndex(picture => picture.hash === hash)
  return post.targets.find(target => target.pictures.length === post.pictures.length)?.pictures[index]?.id
}

function Picture({ id, alt, api, small }: { id?: string; alt: string; api: Controller; small?: boolean }) {
  return <Image accessibilityLabel={alt} source={id ? { uri: api.profile.server + postPicture(id, 480), headers: api.headers } : undefined} style={[styles.picture, small && { width: 72, height: 72 }]} />
}

/** What stays at the place where Kami wrote the post: where it can be seen. */
export function FinishedPost({ id }: { id: string }) {
  const { t } = useLocale(), post = useFinishedPost(id)
  const posted = post && chosen(post).filter(target => target.state === 'posted')
  if (!post || !posted?.length) return null
  return <CardFrame icon={Check} title={t('Posted')}>
    <Text selectable style={s.body}>{posted.length === 1 ? posted[0].text : post.text}</Text>
    <View style={[s.row, { flexWrap: 'wrap' }]}>{posted.map(target => target.url
      ? <Button key={target.connection} label={target.network} accessibilityLabel={t('Open') + ': ' + target.network} onPress={() => openLink(target.url!)}><Logo id={target.service} size={17} /></Button>
      : <View key={target.connection} style={[s.row, { gap: 6 }]}><Logo id={target.service} size={17} /><Text style={s.meta}>{target.network}</Text></View>)}</View>
  </CardFrame>
}

const styles = StyleSheet.create({
  previews: { marginHorizontal: -14, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: line },
  // It draws out of sight, at its real width, until it says that it is done.
  drawing: { position: 'absolute', left: 0, right: 0, opacity: 0 },
  network: { gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: line },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34 },
  who: { flex: 1, minWidth: 0, minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 15, fontWeight: '600', color: accent },
  count: { fontVariant: ['tabular-nums'] },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: muted, alignItems: 'center', justifyContent: 'center' },
  ticked: { backgroundColor: accent, borderColor: accent },
  link: { padding: 8, borderWidth: 1, borderColor: line, borderRadius: 10 },
  small: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  picture: { width: 112, height: 112, borderRadius: 12, backgroundColor: line },
})
