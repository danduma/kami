import { AppWindow, BriefcaseBusiness, Goal, Mail, MessageCircleHeart } from 'lucide-react'
import { useLocale } from '../locale'
import { asksForApp, startersFor } from '../onboarding/steps'
import './first-actions.css'

const icons = { business: BriefcaseBusiness, app: AppWindow, goal: Goal, about: MessageCircleHeart }

/** What a newcomer can do first, under the greeting. Mail opens its own page, so it needs no
 *  model. The others become a draft that the user sends: for an app in the Development topic,
 *  otherwise here. A firm is set up before anything else. */
export function FirstActions({ business, onMail, onApp, onDraft }: { business: boolean; onMail: () => void; onApp: (prompt: string) => void; onDraft: (prompt: string, others: string[]) => void }) {
  const { t } = useLocale(), starters = startersFor(business)
  const action = ({ id, label, prompt }: typeof starters[number]) => {
    const Icon = icons[id]
    return <button type="button" key={id} className={id === 'business' ? 'first-primary' : undefined} onClick={() => asksForApp(id) ? onApp(t(prompt)) : onDraft(t(prompt), starters.map(item => t(item.prompt)))}><Icon size={18} aria-hidden="true" />{t(label)}</button>
  }
  return <div className="first-actions" role="group" aria-label={t('What shall we do first?')}>
    {starters.filter(item => item.id === 'business').map(action)}
    <button type="button" className={business ? undefined : 'first-primary'} onClick={onMail}><Mail size={18} aria-hidden="true" />{t('Connect email')}</button>
    {starters.filter(item => item.id !== 'business').map(action)}
  </div>
}
