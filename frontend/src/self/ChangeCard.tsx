import { useLocale } from '../locale'
import { apps, factsOf, findingsOf, showsOf, type SelfChange } from './changes'
import { selfText } from './words'
import './self.css'

/** In which apps the owner sees a change and where to look there. It names those where nothing looks different too. */
export function ChangePlaces({ change }: { change: SelfChange }) {
  const { language } = useLocale(), shows = showsOf(change)
  if (!shows) return null
  return <div className="change-places"><strong>{selfText(language, 'places')}</strong>
    {shows.length === 0 ? <p>{selfText(language, 'sameAll')}</p> : <dl>{apps.map(app => {
      const show = shows.find(one => one.app === app)
      return <div key={app} data-same={!show || undefined}><dt>{selfText(language, app)}{app === 'web' && <small>{selfText(language, 'thisApp')}</small>}</dt><dd>{show ? show.where || selfText(language, 'differs') : selfText(language, 'sameThere')}</dd></div>
    })}</dl>}
  </div>
}

/** What the owner has to know before a change is installed. */
export function ChangeFacts({ change }: { change: SelfChange }) {
  const { language } = useLocale(), findings = findingsOf(change)
  const facts = factsOf(change, (key, name) => selfText(language, key, name))
  return <>
    <ChangePlaces change={change} />
    {facts.length > 0 && <ul className="change-facts">{facts.map(fact => <li key={fact}>{fact}</li>)}</ul>}
    {findings && <details className="change-findings" open><summary>{selfText(language, 'second')}</summary><p>{findings}</p></details>}
  </>
}
