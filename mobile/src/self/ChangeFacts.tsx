import { Text, View } from 'react-native'
import { apps, factsOf, findingsOf, showsOf, type SelfChange } from '../../../frontend/src/self/changes'
import { selfText } from '../../../frontend/src/self/words'
import { useLocale } from '../locale'
import { edge, ink, s } from '../ui'

/** In which apps the owner sees a change and where to look there. It names those where nothing looks different too. */
export function ChangePlaces({ change }: { change: SelfChange }) {
  const { language } = useLocale(), shows = showsOf(change)
  if (!shows) return null
  return <View style={{ gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: edge }}>
    <Text style={[s.body, { fontWeight: '600' }]}>{selfText(language, 'places')}</Text>
    {shows.length === 0 ? <Text style={s.body}>{selfText(language, 'sameAll')}</Text> : apps.map(app => {
      const show = shows.find(one => one.app === app)
      return <View key={app} style={{ gap: 2 }}><Text style={[s.meta, { color: ink, fontWeight: '600' }]}>{selfText(language, app)}{app === 'phone' && ' · ' + selfText(language, 'thisApp')}</Text>
        <Text selectable style={show ? s.body : s.meta}>{show ? show.where || selfText(language, 'differs') : selfText(language, 'sameThere')}</Text></View>
    })}
  </View>
}

/** What the owner has to know before a change is installed. */
export function ChangeFacts({ change }: { change: SelfChange }) {
  const { language } = useLocale(), findings = findingsOf(change)
  return <>
    <ChangePlaces change={change} />
    {factsOf(change, (key, name) => selfText(language, key, name)).map(fact => <View key={fact} style={{ flexDirection: 'row', gap: 8 }}><Text style={s.body}>•</Text><Text selectable style={[s.body, { flex: 1 }]}>{fact}</Text></View>)}
    {!!findings && <View style={{ gap: 4 }}><Text style={[s.meta, { color: ink, fontWeight: '600' }]}>{selfText(language, 'second')}</Text><Text selectable style={s.body}>{findings}</Text></View>}
  </>
}
