// The map with its pins. The page around it owns the places and which one is chosen; this owns MapLibre.
import maplibre from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { paper, streets } from './style.ts'
import { useTiles } from './tiles.ts'
import type { Place } from './types.ts'

export type Edges = { top: number; right: number; bottom: number; left: number }
export type Options = {
  dark: boolean; still: boolean; language: string
  /** In a chat one finger scrolls the chat, and two move the map. */ shared: boolean
  /** What lies over the map at its edges. */ edges: () => Edges
  gestures: { touch: string; mouse: string; mac: string }
  onPick(place: Place): void
  /** Whether the streets are there. */ onStreets(there: boolean): void
  /** Whether the owner moved the map away from where it began. */ onMoved(moved: boolean): void
}
type Pin = { place: Place; mark: boolean; node: HTMLElement; marker: maplibre.Marker; size?: { width: number; height: number } }

const at = (place: Place): [number, number] => [place.lng, place.lat]

export class StreetMap {
  private map: maplibre.Map
  private pins: Pin[] = []
  private picked?: Place
  private moved = false
  private sizes: ResizeObserver
  private frame = 0

  constructor(private box: HTMLElement, private options: Options) {
    useTiles()
    const map = this.map = new maplibre.Map({
      container: box, style: paper(options.dark), center: [10, 25], zoom: 1, minZoom: 1, maxZoom: 19, attributionControl: false,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, cooperativeGestures: options.shared, fadeDuration: options.still ? 0 : 200,
      locale: { 'CooperativeGesturesHandler.WindowsHelpText': options.gestures.mouse, 'CooperativeGesturesHandler.MacHelpText': options.gestures.mac, 'CooperativeGesturesHandler.MobileHelpText': options.gestures.touch },
    })
    map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation()
    // A part that is missing is no error of the page: the map says it once, and the pins are there without it.
    let there = false
    map.on('error', () => { if (!there) options.onStreets(false) })
    map.on('sourcedata', event => { if (event.sourceId === 'streets' && event.tile) { there = true; options.onStreets(true) } })
    map.on('movestart', event => { if ('originalEvent' in event && event.originalEvent) { this.moved = true; options.onMoved(true) } })
    map.on('move', () => { this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.arrange() }) })
    this.sizes = new ResizeObserver(() => { map.resize(); if (!this.moved) this.all(false); this.arrange() })
    this.sizes.observe(box)
    this.dress(options.dark)
  }

  /** The streets in light or dark. Also tries again after they could not be loaded. */
  dress(dark: boolean) { this.map.setStyle(streets(dark, this.options.language), { diff: false }) }

  show(places: Place[], landmarks: Place[]) {
    for (const pin of this.pins) pin.marker.remove()
    const add = (place: Place, mark: boolean): Pin => {
      const node = document.createElement(mark ? 'div' : 'button'), inner = node.appendChild(document.createElement('span'))
      node.className = mark ? 'mark' : 'pin'
      if (mark) inner.textContent = place.name
      else {
        const number = inner.appendChild(document.createElement('i'))
        number.textContent = String(place.number)
        if (place.price) inner.append(place.price)
        else node.classList.add('bare')
        node.setAttribute('aria-label', [place.number + '. ' + place.name, place.price].filter(Boolean).join(', '))
        node.classList.toggle('pin-best', Boolean(place.label))
        node.onclick = event => { event.stopPropagation(); this.options.onPick(place) }
      }
      return { place, mark, node, marker: new maplibre.Marker({ element: node, anchor: mark ? 'left' : 'center', offset: mark ? [-4.5, 0] : [0, 0] }).setLngLat(at(place)).addTo(this.map) }
    }
    // Landmarks come first, so that a pin lies over them.
    this.pins = [...landmarks.map(place => add(place, true)), ...places.map(place => add(place, false))]
    this.all(false); this.arrange()
  }

  pick(place: Place | undefined) {
    this.picked = place
    for (const pin of this.pins) { pin.node.classList.toggle('pin-picked', pin.place === place); if (!pin.mark) pin.node.setAttribute('aria-pressed', String(pin.place === place)) }
    this.arrange()
    if (!place) return
    // The map goes there only if the pin is not in sight: the others should stay in view for comparing.
    const { x, y } = this.map.project(at(place)), { top, right, bottom, left } = this.options.edges(), { clientWidth: width, clientHeight: height } = this.box
    if (x < left + 12 || y < top + 12 || x > width - right - 12 || y > height - bottom - 12) this.map.easeTo({ center: at(place), padding: this.room(), duration: this.time(500) })
  }

  /** All of it into view. */
  all(motion = true) {
    const points = this.pins.map(pin => at(pin.place))
    if (!points.length) return
    this.moved = false; this.options.onMoved(false)
    const bounds = points.reduce((all, point) => all.extend(point), new maplibre.LngLatBounds(points[0], points[0]))
    this.map.fitBounds(bounds, { padding: this.room(), maxZoom: 15, duration: motion ? this.time(600) : 0 })
  }
  zoom(by: number) { this.moved = true; this.options.onMoved(true); this.map.easeTo({ zoom: this.map.getZoom() + by, duration: this.time(250) }) }
  end() { cancelAnimationFrame(this.frame); this.sizes.disconnect(); this.map.remove() }

  private time(milliseconds: number) { return this.options.still ? 0 : milliseconds }
  /** What must stay free around the points, so that a whole pin fits. It never takes more than the map has. */
  private room(): Edges {
    const { top, right, bottom, left } = this.options.edges(), { clientWidth: width, clientHeight: height } = this.box
    return { top: Math.min(top + 26, height * 0.3), bottom: Math.min(bottom + 26, height * 0.6), left: Math.min(left + 46, width * 0.45), right: Math.min(right + 46, width * 0.25) }
  }

  /** Where pins would lie over each other, the less important one is only its number until there is room. */
  private arrange() {
    const taken: { x: number; y: number; width: number; height: number }[] = []
    const weight = (pin: Pin) => pin.place === this.picked ? 0 : pin.mark ? 3 : pin.place.label ? 1 : 2
    for (const pin of [...this.pins].sort((a, b) => weight(a) - weight(b))) {
      if (!pin.size) { pin.node.classList.remove('small'); const inner = pin.node.firstElementChild as HTMLElement; if (inner.offsetWidth) pin.size = { width: inner.offsetWidth, height: inner.offsetHeight } }
      const { x: point, y } = this.map.project(at(pin.place)), full = pin.size ?? { width: 60, height: 26 }
      // The sign of a landmark stands on its place, with the name beside it.
      const x = (size: { width: number }) => pin.mark ? point + size.width / 2 - 4.5 : point
      const free = (size: { width: number; height: number }) => !taken.some(one => Math.abs(one.x - x(size)) * 2 < one.width + size.width && Math.abs(one.y - y) * 2 < one.height + size.height)
      const small = pin.place !== this.picked && !free(full)
      pin.node.classList.toggle('small', small)
      const size = small ? pin.mark ? { width: 9, height: 9 } : { width: 22, height: 22 } : full
      taken.push({ x: x(size), y, ...size })
    }
  }
}
