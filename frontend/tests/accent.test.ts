import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACCENTS } from '../src/bots/accent.ts'
import { colourIds } from '../src/bots/looks.ts'

const light = (colour: string) => [.2126, .7152, .0722].reduce((sum, share, i) => {
  const x = parseInt(colour.slice(1 + i * 2, 3 + i * 2), 16) / 255
  return sum + share * (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
}, 0)
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }

test('every accent colour can be read in both themes', () => {
  assert.deepEqual(Object.keys(ACCENTS).sort(), [...colourIds].sort())
  for (const id of colourIds) for (const [theme, page, ink] of [['light', '#ffffff', '#202024'], ['dark', '#141416', '#ececf1']] as const) {
    const { accent, bubble, soft } = ACCENTS[id][theme]
    assert.ok(contrast(accent, page) >= 4.5, `${id} ${theme}: the accent on the page, and the page's colour on the accent`)
    assert.ok(contrast(accent, soft) >= 4.5, `${id} ${theme}: the accent on its soft ground`)
    assert.ok(contrast(ink, bubble) >= 6.5, `${id} ${theme}: words on a message`)
  }
})
