import { useRef, useState } from 'react'
import { WebView } from 'react-native-webview'
import type { Peer } from '../../frontend/src/chat/liveCall'
import { allowMicrophone } from './voice'

// The web's openPeer, in frontend/src/chat/peer.ts, as a page. The WebView of the phone has
// WebRTC and takes the echo of the speaker out of the microphone.
const page = `<!doctype html><meta charset="utf-8"><audio id="speaker" autoplay></audio><script>
const tell = message => window.ReactNativeWebView.postMessage(JSON.stringify(message))
let peer, microphone
function cue(events) {
  const sound = new AudioContext(), ear = sound.createAnalyser(), wave = new Float32Array(2048)
  ear.fftSize = wave.length
  sound.createMediaStreamSource(microphone).connect(ear)
  let words = false, told = false, loud = 0
  setInterval(() => {
    ear.getFloatTimeDomainData(wave)
    const now = performance.now()
    if (wave.reduce((sum, value) => sum + value * value, 0) / wave.length > 1e-4) loud = now
    if (!words || told || now - loud < 450 || sound.state !== 'running') return
    told = true
    const tone = sound.createOscillator(), volume = sound.createGain(), at = sound.currentTime
    tone.frequency.value = 740
    volume.gain.setValueAtTime(0, at); volume.gain.linearRampToValueAtTime(.035, at + .01); volume.gain.exponentialRampToValueAtTime(.0001, at + .09)
    tone.connect(volume).connect(sound.destination); tone.start(at); tone.stop(at + .1)
  }, 40)
  events.onmessage = ({ data }) => {
    let event
    try { event = JSON.parse(String(data)) } catch { return }
    if (event.type === 'input_transcript.added') words = true
    if (event.type === 'output_transcript.added') words = false
    if (event.type === 'turn.done' && event.turn && event.turn.role === 'user') words = told = false
  }
}
async function open() {
  microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  peer = new RTCPeerConnection()
  peer.ontrack = event => { speaker.srcObject = event.streams[0] || new MediaStream([event.track]); speaker.play().catch(() => {}) }
  peer.onconnectionstatechange = () => { if (peer.connectionState === 'failed') tell({ lost: true }) }
  microphone.getTracks().forEach(track => peer.addTrack(track, microphone))
  cue(peer.createDataChannel('oai-events', { ordered: true }))
  await peer.setLocalDescription(await peer.createOffer())
  if (peer.iceGatheringState !== 'complete') await new Promise(resolve => {
    setTimeout(resolve, 2000)
    peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve() }
  })
  tell({ offer: peer.localDescription.sdp })
}
function accept(sdp) { peer.setRemoteDescription({ type: 'answer', sdp }).then(() => tell({ accepted: true }), error => tell({ failed: String(error) })) }
function mute(muted) { microphone.getAudioTracks().forEach(track => { track.enabled = !muted }) }
open().catch(error => tell({ failed: String(error) }))
</script>`

type Message = { offer?: string; accepted?: boolean; lost?: boolean; failed?: string }
export class MicrophoneDenied extends Error {}

/** The sound of a call. Put `view` on the screen; it shows nothing. */
export function usePeer() {
  const [opened, setOpened] = useState(0)
  const web = useRef<WebView<{}>>(null), hear = useRef<(message: Message) => void>(() => {})
  const run = (script: string) => web.current?.injectJavaScript(script + ';true;')
  async function open(lost: () => void): Promise<Peer> {
    if (!await allowMicrophone()) throw new MicrophoneDenied()
    let settle: { offer?: (sdp: string) => void; accepted?: () => void; failed: (error: Error) => void } | undefined
    hear.current = message => {
      if (message.offer) settle?.offer?.(message.offer)
      if (message.accepted) settle?.accepted?.()
      if (message.failed) settle?.failed(new Error(message.failed))
      if (message.lost) lost()
    }
    const close = () => { hear.current = () => {}; setOpened(0) }
    const offered = new Promise<string>((offer, failed) => {
      const timer = setTimeout(() => failed(new Error('The call page did not answer.')), 15000)
      settle = { offer: sdp => { clearTimeout(timer); offer(sdp) }, failed: error => { clearTimeout(timer); failed(error) } }
    })
    setOpened(Date.now())
    try {
      return {
        offer: await offered,
        accept: sdp => new Promise<void>((accepted, failed) => { settle = { accepted, failed }; run('accept(' + JSON.stringify(sdp) + ')') }),
        mute: muted => run('mute(' + muted + ')'), close,
      }
    } catch (error) { close(); throw error }
  }
  // Browsers open the microphone only for a secure address. Nothing is loaded from this one.
  const view = opened ? <WebView<{}> key={opened} ref={web} source={{ html: page, baseUrl: 'https://localhost/' }} originWhitelist={['*']}
    onMessage={event => { try { hear.current(JSON.parse(event.nativeEvent.data) as Message) } catch { /* Not from the page above. */ } }}
    mediaCapturePermissionGrantType="grant" mediaPlaybackRequiresUserAction={false} allowsInlineMediaPlayback
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
    containerStyle={{ position: 'absolute', width: 1, height: 1, opacity: 0.01 }} /> : null
  return { open, view }
}
