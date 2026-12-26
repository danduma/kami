import { test } from 'node:test'
import assert from 'node:assert/strict'
import { barSeconds, follow, VoiceLevels } from '../src/chat/voiceLevels.ts'

const tone = (seconds: number, loudness: number, rate = 16000) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => loudness * Math.sin(i / 5))

test('bars rise with the voice and stay down in silence, however the samples are cut', () => {
  const whole = new VoiceLevels(), cut = new VoiceLevels()
  const samples = new Float32Array([...tone(0.64, 0), ...tone(0.64, 0.02), ...tone(0.64, 0.3)])
  whole.push(samples, 16000)
  for (let at = 0; at < samples.length; at += 700) cut.push(samples.subarray(at, at + 700), 16000)
  assert.equal(whole.total, 30)
  assert.deepEqual(cut.bars, whole.bars)
  assert.equal(whole.at(5), 0)
  assert.ok(whole.at(15) > 0.2 && whole.at(15) < whole.at(25) && whole.at(25) <= 1)
  assert.equal(whole.at(-1), 0); assert.equal(whole.at(30), 0)
})

test('a long recording keeps only its latest bars', () => {
  const levels = new VoiceLevels()
  for (let i = 0; i < 60; i++) levels.push(tone(barSeconds * 10, 0.1, 48000), 48000)
  assert.equal(levels.total, 600); assert.equal(levels.bars.length, 400)
  assert.ok(levels.at(599) > 0); assert.equal(levels.at(100), 0)
})

test('the picture moves evenly, never past the sound, and catches up', () => {
  assert.equal(follow(0, 2, barSeconds / 2), 0.5)
  assert.equal(follow(1.9, 2, barSeconds), 2)
  assert.ok(follow(0, 20, barSeconds) > 10)
})
