// How the streets look: quiet, so that the pins stand out. The layers are those of OpenMapTiles.
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl'

const day = { land: '#f4f3ef', town: '#eeece6', green: '#dcebd3', water: '#b9d8ea', house: '#e6e3da', edge: '#ddd8cc', road: '#ffffff', main: '#ffffff', fast: '#fbe3b0', rail: '#cfcac0', border: '#a9a49a', ink: '#3b3f46', soft: '#7b7e84', sea: '#4d7f9e', halo: '#f9f8f5' }
const night: typeof day = { land: '#1b1e24', town: '#1f2329', green: '#1f2b26', water: '#10202e', house: '#262b32', edge: '#15181c', road: '#343a43', main: '#434a55', fast: '#5c5a4c', rail: '#3a3f47', border: '#626973', ink: '#dfe3e8', soft: '#99a1ac', sea: '#7ba6c4', halo: '#15181d' }

/** Before the streets are there, and without the network. */
export const paper = (dark: boolean): StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: 'land', type: 'background', paint: { 'background-color': (dark ? night : day).land } }] })

export function streets(dark: boolean, language: string): StyleSpecification {
  const c = dark ? night : day, short = language.split('-')[0]
  const from = { source: 'streets' as const }
  // The owner's language, then Latin letters unless theirs are others, then what stands on the signs.
  const name = ['coalesce', ...[short === 'zh' ? (/tw|hk|hant/i.test(language) ? 'name:zh-Hant' : 'name:zh-Hans') : 'name:' + short, 'name:' + short, 'name:en', 'name:latin', 'name'].map(key => ['get', key])] as unknown as ExpressionSpecification
  const kind = (...classes: string[]) => ['in', ['get', 'class'], ['literal', classes]] as unknown as FilterSpecification
  const wide = (...stops: number[]) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as unknown as ExpressionSpecification
  const road = (id: string, filter: FilterSpecification, color: string, width: ExpressionSpecification, more: object = {}): LayerSpecification => ({ id, type: 'line', ...from, 'source-layer': 'transportation', filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width }, ...more })
  const words = (id: string, layer: string, filter: FilterSpecification | undefined, size: ExpressionSpecification | number, color: string, layout: object = {}, more: object = {}): LayerSpecification => ({
    id, type: 'symbol', ...from, 'source-layer': layer, ...(filter && { filter }), layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...layout }, paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.3 }, ...more })
  const minor = kind('minor', 'service'), main = kind('primary', 'secondary', 'tertiary', 'trunk'), fast = kind('motorway')
  return {
    version: 8, glyphs: 'ofm://fonts/{fontstack}/{range}.pbf',
    sources: { streets: { type: 'vector', url: 'ofm://planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { id: 'town', type: 'fill', ...from, 'source-layer': 'landuse', filter: kind('residential', 'suburb', 'neighbourhood'), paint: { 'fill-color': c.town } },
      { id: 'wood', type: 'fill', ...from, 'source-layer': 'landcover', filter: kind('wood', 'grass'), paint: { 'fill-color': c.green, 'fill-opacity': 0.7 } },
      { id: 'park', type: 'fill', ...from, 'source-layer': 'park', paint: { 'fill-color': c.green, 'fill-opacity': 0.8 } },
      { id: 'water', type: 'fill', ...from, 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'river', type: 'line', ...from, 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': wide(9, 0.6, 16, 4) } },
      { id: 'runway', type: 'line', ...from, 'source-layer': 'aeroway', minzoom: 11, paint: { 'line-color': c.edge, 'line-width': wide(11, 2, 16, 30) } },
      { id: 'house', type: 'fill', ...from, 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.house, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      road('path', kind('path', 'track'), c.road, wide(14, 0.5, 18, 3), { minzoom: 14 }),
      road('minor-edge', minor, c.edge, wide(13, 1.4, 18, 15), { minzoom: 13 }),
      road('main-edge', main, c.edge, wide(8, 1, 13, 4.4, 18, 25), { minzoom: 9 }),
      road('fast-edge', fast, c.edge, wide(6, 1, 13, 5.4, 18, 29), { minzoom: 7 }),
      road('minor', minor, c.road, wide(12, 0.6, 18, 12.5), { minzoom: 12 }),
      road('main', main, c.main, wide(6, 0.5, 13, 3.2, 18, 22), { minzoom: 7 }),
      road('fast', fast, c.fast, wide(5, 0.6, 13, 4, 18, 26), { minzoom: 5 }),
      road('rail', kind('rail', 'transit'), c.rail, wide(11, 0.7, 18, 2.5), { minzoom: 11 }),
      { id: 'border', type: 'line', ...from, 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': ['case', ['==', ['get', 'admin_level'], 2], 1.1, 0.5], 'line-dasharray': [3, 2] } },
      words('road-name', 'transportation_name', kind('primary', 'secondary', 'tertiary', 'trunk', 'motorway'), wide(12, 10, 18, 14), c.soft, { 'symbol-placement': 'line' }, { minzoom: 12.5 }),
      words('street-name', 'transportation_name', kind('minor', 'service'), wide(15, 10, 18, 13), c.soft, { 'symbol-placement': 'line' }, { minzoom: 15 }),
      words('water-name', 'water_name', undefined, 11.5, c.sea),
      words('quarter', 'place', kind('suburb', 'neighbourhood', 'quarter', 'village', 'hamlet'), wide(10, 10, 15, 13), c.soft, {}, { minzoom: 11, maxzoom: 16 }),
      words('town-name', 'place', kind('city', 'town'), wide(4, 11, 12, 18), c.ink, { 'text-font': ['Noto Sans Bold'] }, { maxzoom: 14 }),
      words('state', 'place', kind('state', 'province'), 11, c.soft, {}, { minzoom: 5, maxzoom: 8 }),
      words('country', 'place', kind('country'), wide(1, 9, 6, 15), c.ink, { 'text-font': ['Noto Sans Bold'] }, { maxzoom: 7 }),
    ],
  }
}
