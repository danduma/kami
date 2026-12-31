// Places on a map, as `show_map` gives them: in the chat, and larger as a page of its own.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { app } from '@kami/apps'
import { language, start, t } from '@kami/apps/company'
import type { StreetMap } from './map.ts'
import { inGoogleMaps, read, type MapInput, type Place } from './types.ts'
import { languages } from './words.ts'
import './map.css'

const inChat = app.place === 'chat'
type Kept = { at: number; input: MapInput }
const kept = app.records.collection<Kept>('maps')

/** Every map that was in a chat, so that the App can show it again later. */
async function remember(input: MapInput) {
  let one = 7, two = 11 // The same map has the same name. The browser's own digest is missing on a plain http address.
  for (const letter of JSON.stringify(input)) { one = Math.imul(one ^ letter.codePointAt(0)!, 2654435761); two = Math.imul(two ^ letter.codePointAt(0)!, 1597334677) }
  const id = 'map-' + (one >>> 0).toString(36) + (two >>> 0).toString(36)
  if (!await kept.get(id)) await kept.put({ at: Date.now(), input }, id)
}

function Shapes({ name }: { name: 'out' | 'back' | 'plus' | 'minus' | 'check' }) {
  const paths = { out: 'M8 5h11v11M19 5 6 18', back: 'M4 5v5h5M4.600 10a8 8 0 1 1-.4 4', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', check: 'm5 12.500 4.500 4.500L19 7.500' }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>
}

function Photo({ place }: { place: Place }) {
  const [shown, setShown] = useState('')
  useEffect(() => {
    let here = true
    if (place.picture) void import('./tiles.ts').then(tiles => tiles.picture(place.picture!)).then(url => { if (here) setShown(url) }, () => {})
    return () => { here = false }
  }, [place.picture])
  return <span className={'photo' + (shown ? ' photo-there' : '')}>{shown && <img src={shown} alt="" onError={() => setShown('')} />}<i>{place.number}</i></span>
}

function Card({ place, map, picked, chosen, onPick, onChoose }: { place: Place; map: MapInput; picked: boolean; chosen: boolean; onPick(): void; onChoose(): void }) {
  return <article className="card" aria-current={picked || undefined}>
    <button className="card-about" onClick={onPick}>
      <Photo place={place} />
      <span className="card-words">
        {place.label && <em>{place.label}</em>}
        <strong>{place.name}</strong>
        {place.price && <b>{place.price}</b>}
        {place.note && <small>{place.note}</small>}
      </span>
    </button>
    <div className="card-do">
      {map.choose && <button className={chosen ? 'main done' : 'main'} onClick={onChoose}>{chosen ? <><Shapes name="check" />{t('Chosen')}</> : t('Choose')}</button>}
      {place.url && <a href={place.url} target="_blank" rel="noreferrer">{t('Details')}<Shapes name="out" /></a>}
      <a href={inGoogleMaps(place, map.near)} target="_blank" rel="noreferrer">Google Maps<Shapes name="out" /></a>
    </div>
  </article>
}

function Places({ map }: { map: MapInput }) {
  const [picked, setPicked] = useState(map.places[0]), [chosen, setChosen] = useState<Place>(), [streets, setStreets] = useState<boolean>(), [drawn, setDrawn] = useState<boolean>(), [moved, setMoved] = useState(false)
  const box = useRef<HTMLDivElement>(null), row = useRef<HTMLDivElement>(null), street = useRef<StreetMap>(null), going = useRef(0)
  const card = (place: Place) => row.current!.children[map.places.indexOf(place)] as HTMLElement
  const sideways = () => row.current!.scrollWidth > row.current!.clientWidth + 1

  useEffect(() => {
    let here = true, stop = () => {}
    void import('./map.ts').then(({ StreetMap }) => {
      if (!here) return
      const { dark, reducedMotion } = app.environment
      const made = street.current = new StreetMap(box.current!, {
        dark, still: reducedMotion, language: language(), shared: inChat,
        // Under the cards the map goes on, but nothing that counts lies there.
        edges: () => { const over = getComputedStyle(row.current!).position === 'absolute', wide = matchMedia('(min-width:820px)').matches && !inChat; return { top: 8, right: 8, bottom: over && !wide ? row.current!.offsetHeight + 16 : 16, left: over && wide ? row.current!.offsetWidth : 8 } },
        gestures: { touch: t('Use two fingers to move the map'), mouse: t('Use Ctrl and the wheel to zoom the map'), mac: t('Use ⌘ and the wheel to zoom the map') },
        onPick: place => pick(place), onStreets: setStreets, onMoved: setMoved,
      })
      made.show(map.places, map.landmarks ?? []); made.pick(map.places[0]); setDrawn(true)
      let night = dark
      const watching = app.watchEnvironment(next => { if (next.dark !== night) made.dress(night = next.dark) })
      stop = () => { watching(); made.end(); street.current = null }
    }).catch(error => { if (here) { setDrawn(false); app.reportError(error) } })
    return () => { here = false; stop() }
  }, [map])

  /** `from` says who chose it: the row of cards that is being swiped is not moved as well. */
  function pick(place: Place, from?: 'row') {
    setPicked(place); street.current?.pick(place)
    if (from) return
    going.current = Date.now()
    const one = card(place), motion = app.environment.reducedMotion ? 'auto' : 'smooth'
    if (sideways()) row.current!.scrollTo({ left: one.offsetLeft - (row.current!.clientWidth - one.offsetWidth) / 2, behavior: motion })
    else if (!inChat) one.scrollIntoView({ block: 'nearest', behavior: motion })
  }
  const settled = useRef(0)
  const swiped = () => {
    clearTimeout(settled.current)
    settled.current = window.setTimeout(() => {
      if (!row.current || !sideways() || Date.now() - going.current < 700) return
      const { scrollLeft, clientWidth, scrollWidth } = row.current, middle = scrollLeft + clientWidth / 2
      const near = scrollLeft < 8 ? map.places[0] : scrollLeft + clientWidth > scrollWidth - 8 ? map.places.at(-1)! : map.places.reduce((best, place) => { const away = (one: Place) => Math.abs(card(one).offsetLeft + card(one).offsetWidth / 2 - middle); return away(place) < away(best) ? place : best })
      if (near !== picked) pick(near, 'row')
    }, 120)
  }
  async function choose(place: Place) {
    if (chosen === place) return
    pick(place)
    const sent = await app.chat.send(t('I choose number {number}, {name}.', { number: place.number!, name: place.name }))
    if (sent === 'unavailable') app.ui.message(t('Say it in the chat with Kami.'))
    else setChosen(place)
  }

  return <main className={'map-page' + (drawn === false ? ' no-map' : '')}>
    <div className="map" ref={box} role="region" aria-label={map.title ?? t('Map')} />
    <div className="map-buttons">
      <button className="zoom" aria-label={t('Zoom in')} onClick={() => street.current?.zoom(1)}><Shapes name="plus" /></button>
      <button className="zoom" aria-label={t('Zoom out')} onClick={() => street.current?.zoom(-1)}><Shapes name="minus" /></button>
      {moved && <button aria-label={t('Show all places')} onClick={() => street.current?.all()}><Shapes name="back" /></button>}
    </div>
    {(streets === false || drawn === false) && <p className="map-note" role="status">{t('The streets could not be loaded.')}{drawn !== false && <button onClick={() => { setStreets(undefined); street.current?.dress(app.environment.dark) }}>{t('Try again')}</button>}</p>}
    <div className="cards" ref={row} onScroll={swiped}>
      {map.places.map((place, at) => <Card key={at} place={place} map={map} picked={place === picked} chosen={place === chosen} onPick={() => pick(place)} onChoose={() => void choose(place)} />)}
    </div>
    <p className="map-source"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a></p>
  </main>
}

/** Opened by itself: the maps from the chats, the newest first. */
function Earlier({ onOpen }: { onOpen(map: MapInput): void }) {
  const [maps, setMaps] = useState<{ id: string; value: Kept }[]>()
  useEffect(() => kept.watch({ orderBy: '-at', limit: 50 }, setMaps), [])
  if (!maps) return null
  const day = new Intl.DateTimeFormat(language(), { day: 'numeric', month: 'long', year: 'numeric' })
  return <main className="earlier">
    {!maps.length && <p>{t('Ask Kami for places, such as hotels, restaurants or the stops of a trip. They come on a map, which you find here again.')}</p>}
    {maps.map(({ id, value }) => { const map = read(value.input); return map && <button key={id} onClick={() => onOpen(map)}><strong>{map.title ?? map.near ?? map.places[0].name}</strong><small>{t('{count} places', { count: map.places.length })} · {day.format(value.at)}</small></button> })}
  </main>
}

function MapApp() {
  const [input, setInput] = useState<unknown>(app.input), [open, setOpen] = useState<MapInput>()
  useEffect(() => app.watchInput(setInput), [])
  const text = JSON.stringify(input), given = useMemo(() => read(input), [text]), map = given ?? open
  useEffect(() => { if (inChat && given) void remember(given).catch(() => {}) }, [given])
  useEffect(() => { if (!inChat) app.ui.setTitle(map?.title ?? t('Map')) }, [map])
  useEffect(() => { if (open && !given) return app.ui.onBack(() => { setOpen(undefined); return true }) }, [open, given])
  if (map) return <Places key={given ? text : JSON.stringify(open)} map={map} />
  return <Earlier onOpen={setOpen} />
}

void start(<MapApp />, languages)
