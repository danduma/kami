import { useLocale } from '../locale'
import { factsOf, findingsOf, type SelfChange } from './changes'
import { selfText } from './words'
import './self.css'

/** What the owner has to know before a change is installed. */
export function ChangeFacts({ change }: { change: SelfChange }) {
  const { language } = useLocale(), findings = findingsOf(change)
  const facts = factsOf(change, (key, name) => selfText(language, key, name))
  return <>
    {facts.length > 0 && <ul className="change-facts">{facts.map(fact => <li key={fact}>{fact}</li>)}</ul>}
    {findings && <details className="change-findings" open><summary>{selfText(language, 'second')}</summary><p>{findings}</p></details>}
  </>
}
