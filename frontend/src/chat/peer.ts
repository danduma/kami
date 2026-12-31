import type { Peer } from './liveCall'

/** A short, quiet tone once the person has said something and is done: it was heard, and ChatGPT thinks. It comes from here,
 *  because ChatGPT says so only when it begins to answer. */
function cue(microphone: MediaStream, events: RTCDataChannel) {
  const sound = new AudioContext(), ear = sound.createAnalyser(), wave = new Float32Array(2048)
  ear.fftSize = wave.length
  sound.createMediaStreamSource(microphone).connect(ear)
  let words = false, told = false, loud = 0
  const timer = setInterval(() => {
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
    let event: { type?: string; turn?: { role?: string } }
    try { event = JSON.parse(String(data)) } catch { return }
    if (event.type === 'input_transcript.added') words = true
    if (event.type === 'output_transcript.added') words = false
    if (event.type === 'turn.done' && event.turn?.role === 'user') words = told = false
  }
  return () => { clearInterval(timer); void sound.close() }
}

/** Keep mobile/src/VoicePeer.tsx, where a page on the phone does the same, in step. */
export async function openPeer(lost: () => void): Promise<Peer> {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const peer = new RTCPeerConnection(), speaker = new Audio()
  let quiet = () => {}, over = false, awake: WakeLockSentinel | undefined
  // The screen would go dark while two people only talk.
  void navigator.wakeLock?.request('screen').then(lock => { if (over) void lock.release(); else awake = lock }, () => { /* Then it may. */ })
  const close = () => { over = true; quiet(); void awake?.release(); peer.close(); microphone.getTracks().forEach(track => track.stop()); speaker.srcObject = null }
  try {
    speaker.autoplay = true
    peer.ontrack = event => { speaker.srcObject = event.streams[0] ?? new MediaStream([event.track]) }
    peer.onconnectionstatechange = () => { if (peer.connectionState === 'failed') lost() }
    microphone.getTracks().forEach(track => peer.addTrack(track, microphone))
    quiet = cue(microphone, peer.createDataChannel('oai-events', { ordered: true })) // ChatGPT expects this one in the offer.
    await peer.setLocalDescription(await peer.createOffer())
    if (peer.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 2000)
      peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') { clearTimeout(timer); resolve() } }
    })
    return {
      offer: peer.localDescription?.sdp ?? '',
      accept: sdp => peer.setRemoteDescription({ type: 'answer', sdp }),
      mute: muted => microphone.getAudioTracks().forEach(track => { track.enabled = !muted }),
      close,
    }
  } catch (error) { close(); throw error }
}
