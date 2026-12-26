import type { Peer } from './liveCall'

/** Keep mobile/src/VoicePeer.tsx, where a page on the phone does the same, in step. */
export async function openPeer(lost: () => void): Promise<Peer> {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const peer = new RTCPeerConnection(), speaker = new Audio()
  const close = () => { peer.close(); microphone.getTracks().forEach(track => track.stop()); speaker.srcObject = null }
  try {
    speaker.autoplay = true
    peer.ontrack = event => { speaker.srcObject = event.streams[0] ?? new MediaStream([event.track]) }
    peer.onconnectionstatechange = () => { if (peer.connectionState === 'failed') lost() }
    microphone.getTracks().forEach(track => peer.addTrack(track, microphone))
    peer.createDataChannel('oai-events', { ordered: true }) // ChatGPT expects it in the offer.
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
