import { useLayoutEffect, useState } from 'react'
import { accentBubble, ACCENTS, accentText, strengthSlider, strengthStop, type Accent } from '../bots/accent'
import { COLOURS } from '../bots/bits'
import { useChief } from '../bots/ChiefContext'
import { colourIds, colourNames } from '../bots/looks'
import { useLocale } from '../locale'
import { EffortSlider } from './EffortSlider'
import { useTheme } from './Theme'
import './accent.css'

const standard = { light: { colour: '#7863be', soft: '#eae3fb' }, dark: { colour: '#7863be', soft: '#393044' } }

/** Gives the page the accent colour that the user chose. Without one, the style sheet has the standard colours. The owner's messages have it as strong as the owner likes. */
export function AccentColour() {
  const { theme } = useTheme(), { accent, accentStrength } = useChief()
  useLayoutEffect(() => {
    const root = document.documentElement, paint = accent ? ACCENTS[accent][theme] : undefined, { bubble, words } = accentBubble(accent, accentStrength, theme, standard[theme])
    for (const [name, colour] of [['--accent', paint?.accent], ['--focus', paint?.accent], ['--accent-soft', paint?.soft], ['--bubble', bubble], ['--bubble-ink', words]] as const) {
      if (colour) root.style.setProperty(name, colour); else root.style.removeProperty(name)
    }
    root.dataset.accent = accent
  }, [accent, accentStrength, theme])
  return null
}

export function AccentChoice() {
  const { t, language } = useLocale(), { theme } = useTheme(), { accent, accentStrength, save } = useChief(), title = accentText(language, 'title')
  const [moving, setMoving] = useState<string>(), { bubble, words } = accentBubble(accent, moving === undefined ? accentStrength : Number(moving), theme, standard[theme])
  const swatch = (id: Accent, name: string, colour?: string) => <button key={id} type="button" role="radio" aria-checked={accent === id} aria-label={name} title={name} style={{ background: colour }} onClick={() => save({ accent: id })} />
  return <div className="accent-choice"><h3>{title}</h3>
    <div className="look-colours" role="radiogroup" aria-label={title}>
      {swatch('', accentText(language, 'standard'))}
      {colourIds.map(id => swatch(id, t(colourNames[id]), COLOURS[id][0]))}
    </div>
    <EffortSlider {...strengthSlider(language)} value={strengthStop(accentStrength)} onMove={setMoving} onChange={value => save({ accentStrength: Number(value) })} />
    <p className="accent-sample" style={{ background: bubble, color: words }}>{accentText(language, 'sample')}</p>
    <p className="model-muted">{accentText(language, 'covers')}</p>
  </div>
}
