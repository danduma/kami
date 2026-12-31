import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accentBubble, ACCENTS, strengthOf, strengths } from '../src/bots/accent.ts'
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

test('words on the owner’s messages can be read at every strength, and at the strongest the colour is bright', () => {
  const chroma = (colour: string) => { const parts = [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16)); return Math.max(...parts) - Math.min(...parts) }
  for (const accent of ['', ...colourIds] as const) for (const mode of ['light', 'dark'] as const) {
    const at = (strength: number) => accentBubble(accent, strength, mode, { colour: '#7863be', soft: mode === 'light' ? '#eae3fb' : '#393044' })
    for (const strength of strengths) { const { bubble, words } = at(strength); assert.ok(contrast(bubble, words) >= 4.5, `${accent} ${mode} ${strength}: ${words} on ${bubble}`) }
    if (accent) assert.equal(at(0).bubble, ACCENTS[accent][mode].bubble)
    if (accent !== 'stone') assert.ok(chroma(at(100).bubble) >= 120, `${accent} ${mode}: ${at(100).bubble}`)
  }
  assert.deepEqual([undefined, 0, 40.4, 101, '50'].map(strengthOf), [100, 0, 40, 100, 100])
})
