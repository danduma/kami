// Runs one speech model in its own process: decoding blocks for seconds, and ending the
// process is the only way to get the model's memory back. It answers one line for each line:
// first the model's config, then recordings as base64 of 16 kHz mono 16-bit PCM.
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'

const { OfflineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node')
let recognizer

function answer(line) {
  const message = JSON.parse(line)
  if (message.config) {
    recognizer = new OfflineRecognizer(message.config)
    return { ready: true }
  }
  return {
    texts: message.pieces.map(piece => {
      const pcm = Buffer.from(piece, 'base64'), samples = new Float32Array(pcm.length / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate: message.sampleRate, samples })
      recognizer.decode(stream)
      return recognizer.getResult(stream).text
    }),
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  let reply
  try { reply = answer(line) } catch (error) { reply = { error: error instanceof Error ? error.message : String(error) } }
  process.stdout.write(JSON.stringify(reply) + '\n')
}
