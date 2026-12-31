import { useMemo } from 'react'
import { Mic, MicOff, X } from 'lucide-react'
import { useChief } from '../bots/chief'
import { HarnessAvatar } from '../HarnessAvatar'
import { useLocale } from '../locale'
import { Arrivals, MotionContext } from './Grow'
import { micLabels, useVoiceLine, type VoiceLine } from './voiceLine'
import { Waveform } from './Waveform'
import './voice-strip.css'

function Controls({ line }: { line: VoiceLine }) {
  const { t } = useLocale(), name = t(line.problem && line.mic === 'talk' ? 'Try again' : micLabels[line.mic]), on = line.mic === 'on' || line.mic === 'listening'
  return <>
    <button type="button" className={on ? 'voice-mic on' : 'voice-mic'} aria-label={name} title={name} disabled={line.mic === 'wait'} aria-pressed={line.mic === 'on' || line.mic === 'muted' ? line.mic === 'muted' : undefined}
      onClick={line.press}>{line.mic === 'muted' ? <MicOff size={18} /> : <Mic size={18} />}</button>
    <button type="button" className="voice-end" aria-label={t('End call')} title={t('End call')} onClick={line.end}><X size={18} /></button>
  </>
}

/** The spoken conversation, as a part of the message box. The box opens for it and closes after it. */
export function VoiceStrip({ chat, moved }: { chat: string; moved: () => void }) {
  const { t } = useLocale(), { called } = useChief(), line = useVoiceLine(chat)
  const motion = useMemo(() => ({ live: () => true, moved }), [moved])
  return <MotionContext.Provider value={motion}><Arrivals items={line ? [{ key: 'voice', node: <div className="voice-strip" role="group" aria-label={t('Talk to {name}', { name: called })}>
    <HarnessAvatar className="voice-avatar" size={38} state={line.pose} />
    <div className="voice-words">
      <p className="voice-status" role="status">{t(line.label)}</p>
      {line.caption && <div className={line.problem ? 'voice-caption problem' : 'voice-caption'}><p>{line.caption}</p></div>}
    </div>
    {line.levels && <Waveform levels={line.levels} still={line.mic !== 'listening'} />}
    <Controls line={line} />
  </div> }] : []} /></MotionContext.Provider>
}

/** The same while another page is open. A tap leads back to the chat. */
export function VoiceAway({ chat, onOpen }: { chat: string; onOpen: () => void }) {
  const { t } = useLocale(), { called } = useChief(), line = useVoiceLine(chat)
  return line && <div className="voice-away" role="group" aria-label={t('Talk to {name}', { name: called })}>
    <button type="button" className="voice-back" onClick={onOpen}><HarnessAvatar className="voice-avatar" size={34} state={line.pose} /><span role="status">{t(line.label)}</span></button>
    <Controls line={line} />
  </div>
}
