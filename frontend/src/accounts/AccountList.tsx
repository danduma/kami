import { UserPlus } from 'lucide-react'
import { Bit } from '../bots/Bit'
import { readChief } from '../bots/looks'
import { chiefCopy } from '../bots/chiefCopies'
import { useLocale } from '../locale'
import type { Mark } from './others'

/** The accounts this device is signed in to besides the one on the screen. */
export type AccountSwitch = { others: string[]; marks: Readonly<Record<string, Mark | undefined>>; onSwitch: (account: string) => void; onAdd: () => void }

export function AccountList({ others, marks, onSwitch, onAdd }: AccountSwitch) {
  const { t } = useLocale()
  return <div className="account-list">
    {others.map(name => {
      const mark = marks[name] && t(marks[name] === 'waiting' ? 'Waiting for you' : 'New messages')
      return <button key={name} type="button" className="account-other" onClick={() => onSwitch(name)}>
        <Bit look={readChief(chiefCopy(name)).look} size={24} still /><span className="account-name">{name}</span>
        {mark && <span className={'account-mark ' + marks[name]} role="img" aria-label={mark} title={mark} />}
      </button>
    })}
    <button type="button" onClick={onAdd}><UserPlus size={17} />{t('Add account')}</button>
  </div>
}
