import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { activityIcons } from '../agents/activityIcons'
import { useLocale } from '../locale'
import { workTime, type Work } from './work'

const most = 3
/** What Kami looked at before it answered, in one line. It opens to every step, and to what it said on the way. */
export function WorkLine({ work }: { work: Work }) {
  const { t, language } = useLocale(), [open, setOpen] = useState(false), list = useId(), time = workTime(work.milliseconds, language)
  return <div className="work-line">
    <button type="button" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}>
      <span>{[...work.words.slice(0, most), ...work.words.length > most ? ['+' + (work.words.length - most)] : [], ...time ? [time] : []].join(' · ')}</span><ChevronRight size={13} aria-hidden="true" />
    </button>
    {open && <ol id={list}>{work.rows.map(row => {
      if ('said' in row) return <li key={row.key} className="work-said">{row.said}</li>
      const Icon = activityIcons[row.icon]
      return <li key={row.key}><Icon size={14} aria-hidden="true" /><span>{row.text}{row.times > 1 && ' ×' + row.times}{row.failed && <small> · {t('Failed')}</small>}</span></li>
    })}</ol>}
  </div>
}
