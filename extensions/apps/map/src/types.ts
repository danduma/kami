export type Place = { name: string; number?: number; lat: number; lng: number; address?: string; price?: string; note?: string; label?: string; url?: string; picture?: string }
/** What `show_map` gives. See internal/host/show_map_tool.go. */
export type MapInput = { title?: string; near?: string; choose?: boolean; places: Place[]; landmarks?: Place[] }

const list = (value: unknown): Place[] => Array.isArray(value) ? value.filter(one => one && typeof one.name === 'string' && Number.isFinite(one.lat) && Number.isFinite(one.lng)) : []
const text = (value: unknown) => typeof value === 'string' && value ? value : undefined

/** An old card keeps its old input, and Kami can give anything, so only what fits is used. */
export function read(input: any): MapInput | undefined {
  const places = list(input?.places)
  if (places.length) return { title: text(input.title), near: text(input.near), choose: input.choose === true, places: places.map((one, at) => ({ ...one, number: one.number ?? at + 1 })), landmarks: list(input.landmarks) }
}

/** The place in Google Maps, with its pictures and reviews. */
export const inGoogleMaps = (place: Place, near?: string) =>
  'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([place.name, place.address ?? near ?? `${place.lat},${place.lng}`].join(', '))
