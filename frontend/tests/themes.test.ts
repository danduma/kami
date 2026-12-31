import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import languages from '../src/i18n/languages.json' with { type: 'json' }
import type { Language } from '../src/i18n/languages.cjs'
import { themePaint } from '../src/themes/paint.ts'
import { ThemesStore, type ThemesView } from '../src/themes/store.ts'
import { themeColours } from '../src/themes/useThemePicker.ts'
import { themeName, themeText, type ThemeWord } from '../src/themes/words.ts'

const shipped = new URL('../../internal/themes/shipped/', import.meta.url)
const slugs = readdirSync(shipped)
const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, at) => sum + c * [.2126, .7152, .0722][at], 0)
const contrast = (a: string, b: string) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + .05) / (low + .05) }

test('words are easy to read in every colour', () => {
  const own = slugs.map(slug => JSON.parse(readFileSync(new URL(slug + '/theme.json', shipped), 'utf8')).color as string)
  for (const colour of [...own, ...themeColours.map(item => item.colour), '#ffff00', '#0000ff', '#ff0000', '#000000', '#ffffff', 'nonsense']) {
    for (const [mode, ink] of [['light', '#1f1f24'], ['dark', '#ececf0']] as const) {
      const paint = themePaint(colour, mode)
      for (const strength of [0, 50, 100]) { const { bubble, words } = themePaint(colour, mode, strength); assert.ok(contrast(words, bubble) >= 4.5, `${colour} ${mode} ${strength}: ${words} on ${bubble}`) }
      for (const ground of [paint.kami, ...paint.ground]) assert.ok(contrast(ink, ground) >= 7, `${colour} ${mode} ${ground}`)
      for (const ground of [paint.kami, paint.soft]) assert.ok(contrast(paint.accent, ground) >= 4.5, `${colour} ${mode} accent on ${ground}`)
    }
  }
})

test('every shipped theme has a name in every language', () => {
  for (const { id } of languages as { id: Language }[]) {
    assert.ok(themeText(id, 'title'))
    for (const slug of slugs) {
      const name = themeName(id, { slug, name: '' })
      if (id !== 'en') assert.ok(name, id + ' ' + slug)
    }
  }
  assert.equal(themeName('de', { slug: 'work', name: 'My desk', own: true }), 'My desk')
  assert.equal(themeText('en', 'removeAsk' satisfies ThemeWord, '$& train'), 'Delete “$& train”? Chats with it go back to the standard look.')
})

const theme = (slug: string, color: string) => ({ slug, name: slug, color, fit: 'tile' as const, picture: `/v1/themes/${slug}/light?v=1` })
const events = () => { const heard = new Map<string, () => void>(); return { connecting: false, subscribe: (key: string, listener: () => void) => { heard.set(key, listener); return () => { heard.delete(key) } }, tell: (key: string) => heard.get(key)?.() } }
const settled = () => new Promise(resolve => setTimeout(resolve, 5))

test('a chat has its own look, or that of its topic, or none', async () => {
  const view: ThemesView = { themes: [theme('work', '#4a78b5'), theme('sea', '#3f8fb5')], chats: { topic: { theme: 'work' }, plain: { theme: 'standard' }, own: { theme: 'sea', color: '#ff0000' }, colour: { theme: '', color: '#00ff00' }, gone: { theme: 'deleted' } } }
  const store = new ThemesStore(async <T>() => view as T), feed = events(), stop = store.start(feed)
  await settled()
  assert.deepEqual(['topic', 'plain', 'own', 'colour', 'gone', 'other'].map(chat => store.look(chat, 'topic')).map(look => look && [look.theme?.slug, look.colour]),
    [['work', '#4a78b5'], undefined, ['sea', '#ff0000'], [undefined, '#00ff00'], undefined, ['work', '#4a78b5']])
  assert.equal(store.look('other'), undefined)
  // What is only looked at stays in its chat, and can be the look of the topic again.
  store.try('topic', { theme: 'sea' })
  assert.equal(store.look('topic', 'topic')?.theme?.slug, 'sea'); assert.equal(store.look('other', 'topic')?.theme?.slug, 'work')
  store.leave('other'); assert.ok(store.trying)
  store.leave('topic'); assert.equal(store.look('topic', 'topic')?.theme?.slug, 'work')
  store.try('own', { theme: '' }); assert.equal(store.look('own', 'topic')?.theme?.slug, 'work')
  stop()
})

test('a choice counts at once, an older list does not undo it, and it is there after a restart', async () => {
  let answer: ((view: ThemesView) => void) | undefined, kept: ThemesView | undefined
  const before: ThemesView = { themes: [theme('work', '#4a78b5')], chats: {} }, after: ThemesView = { ...before, chats: { a: { theme: 'work' } } }
  const calls: string[] = [], disk = { read: () => kept, write: (view: ThemesView) => { kept = view } }
  const store = new ThemesStore(<T>(path: string, options?: RequestInit) => {
    calls.push((options?.method ?? 'GET') + ' ' + path + (options?.body ? ' ' + options.body : ''))
    return options?.method ? Promise.resolve(after as T) : new Promise<T>(resolve => { answer = resolve as typeof answer })
  }, disk)
  const feed = events(), stop = store.start(feed)
  answer!(before); await settled()
  feed.tell('@themes')
  await store.choose('a', { theme: 'work' })
  answer!(before); await settled()
  assert.equal(store.look('a')?.theme?.slug, 'work')
  assert.deepEqual(calls, ['GET /v1/themes', 'GET /v1/themes', 'PUT /v1/themes/chats/a {"theme":"work"}'])
  assert.equal(new ThemesStore(async () => { throw Error('away') }, disk).look('a')?.theme?.slug, 'work')
  assert.equal(new ThemesStore(async () => { throw Error('away') }, { ...disk, read: () => ({ old: true }) as never }).look('a'), undefined)
  stop()
})
