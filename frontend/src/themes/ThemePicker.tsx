import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ImagePlus, LoaderCircle, Sparkles, X } from 'lucide-react'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { useThemeMode } from '../layout/Theme'
import { themePaint } from './paint'
import type { ChatLook } from './store'
import { themeColours, useThemePicker } from './useThemePicker'
import { Wallpaper } from './Wallpaper'
import { themeName, themeText, type ThemeWord } from './words'

/** Stands beside the chat, which shows each look while it is chosen. */
export function ThemePicker({ userId, chat, topicChat, close, onMake }: { userId: string; chat: string; topicChat?: string; close: () => void; onMake: (text: string) => void }) {
  const { t, language } = useLocale(), mode = useThemeMode(), dark = mode === 'dark', picker = useThemePicker(chat, topicChat, close)
  const say = (word: ThemeWord, name?: string) => themeText(language, word, name), [removing, setRemoving] = useState(false)
  const { accentStrength } = useChief(), root = useRef<HTMLElement>(null), file = useRef<HTMLInputElement>(null), { theme, colour, busy } = picker
  useEffect(() => { root.current?.querySelector<HTMLElement>('[aria-checked=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); root.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => setRemoving(false), [theme])
  const tile = (key: string, name: string, look: ChatLook | undefined, chosen: boolean, pick: () => void) => {
    const paint = look && themePaint(look.colour, mode, accentStrength)
    return <button key={key} type="button" role="radio" aria-checked={chosen} className="theme-tile" onClick={pick}>
      <span className="theme-sample" style={paint && { '--bubble': paint.bubble, '--sample': paint.kami } as CSSProperties}>{paint && <Wallpaper look={{ paint, theme: look.theme }} userId={userId} dark={dark} />}<i /><i /></span>
      <span className="theme-name">{name}</span>
    </button>
  }
  return <section ref={root} className="theme-picker" role="dialog" aria-label={say('title')} tabIndex={-1} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
    <header><h2>{say('title')}</h2><button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={close}><X size={18} /></button></header>
    <div className="theme-own">
      <button type="button" disabled={busy} onClick={() => file.current?.click()}><ImagePlus size={16} />{say('photo')}</button>
      <button type="button" onClick={() => { close(); onMake(say('ask')) }}><Sparkles size={16} />{say('make')}</button>
      <input ref={file} type="file" accept="image/*" hidden onChange={event => { const picture = event.target.files?.[0]; event.target.value = ''; if (picture) void picker.add(async () => picture, say('mine')) }} />
    </div>
    <div className="theme-tiles" role="radiogroup" aria-label={say('title')}>
      {picker.tiles.map(kind => tile(kind, say(kind), kind === 'likeTopic' ? picker.inherited : undefined, picker.tile === kind, () => picker.pickTile(kind)))}
      {picker.list.map(item => { const chosen = item === theme; return tile('theme/' + item.slug, themeName(language, item), { colour: chosen && colour || item.color, theme: item }, chosen, () => picker.pickTheme(item)) })}
    </div>
    <div className="look-colours theme-colours" role="radiogroup" aria-label={say('colour')}>
      {theme && <button type="button" role="radio" aria-checked={!colour} aria-label={say('own')} title={say('own')} style={{ background: theme.color }} onClick={() => picker.pickColour()} />}
      {themeColours.map(item => <button key={item.colour} type="button" role="radio" aria-checked={colour === item.colour} aria-label={t(item.name)} title={t(item.name)} style={{ background: item.colour }} onClick={() => picker.pickColour(item.colour)} />)}
    </div>
    {picker.failed && <p className="feedback" role="alert">{say(picker.failed)}</p>}
    {removing && theme ? <footer><p>{say('removeAsk', theme.name)}</p>
      <button type="button" className="text-button" onClick={() => setRemoving(false)}>{say('cancel')}</button>
      <button type="button" className="danger-button" disabled={busy} onClick={() => void picker.remove()}>{say('remove')}</button>
    </footer> : <footer>
      {theme?.own ? <button type="button" className="text-button" disabled={busy} onClick={() => setRemoving(true)}>{say('remove')}</button> : topicChat === chat && <p>{say('topicToo')}</p>}
      <button type="button" className="primary-button" disabled={busy || !picker.changed} onClick={() => void picker.apply()}>{busy && <LoaderCircle size={15} className="spinner" />}{say('apply')}</button>
    </footer>}
  </section>
}
