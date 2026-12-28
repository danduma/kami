import { useLayoutEffect } from 'react'
import { ACCENTS, accentText, type Accent } from '../bots/accent'
import { COLOURS } from '../bots/bits'
import { useChief } from '../bots/ChiefContext'
import { colourIds, colourNames } from '../bots/looks'
import { useLocale } from '../locale'
import { useTheme } from './Theme'
import './accent.css'

/** Gives the page the accent colour that the user chose. Without one, the style sheet has the standard colours. */
export function AccentColour() {
  const { theme } = useTheme(), { accent } = useChief()
  useLayoutEffect(() => {
    const root = document.documentElement, paint = accent ? ACCENTS[accent][theme] : undefined
    for (const [name, colour] of [['--accent', paint?.accent], ['--focus', paint?.accent], ['--accent-soft', paint?.soft], ['--bubble', paint?.bubble]] as const) {
      if (colour) root.style.setProperty(name, colour); else root.style.removeProperty(name)
    }
    root.dataset.accent = accent
  }, [accent, theme])
  return null
}

export function AccentChoice() {
  const { t, language } = useLocale(), { accent, save } = useChief(), title = accentText(language, 'title')
  const swatch = (id: Accent, name: string, colour?: string) => <button key={id} type="button" role="radio" aria-checked={accent === id} aria-label={name} title={name} style={{ background: colour }} onClick={() => save({ accent: id })} />
  return <div className="accent-choice"><h3>{title}</h3>
    <div className="look-colours" role="radiogroup" aria-label={title}>
      {swatch('', accentText(language, 'standard'))}
      {colourIds.map(id => swatch(id, t(colourNames[id]), COLOURS[id][0]))}
    </div>
    <p className="accent-sample">{accentText(language, 'sample')}</p>
    <p className="model-muted">{accentText(language, 'covers')}</p>
  </div>
}
