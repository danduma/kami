import { Text, View } from 'react-native'
import { factsOf, findingsOf, type SelfChange } from '../../../frontend/src/self/changes'
import { selfText } from '../../../frontend/src/self/words'
import { useLocale } from '../locale'
import { ink, s } from '../ui'

/** What the owner has to know before a change is installed. */
export function ChangeFacts({ change }: { change: SelfChange }) {
  const { language } = useLocale(), findings = findingsOf(change)
  return <>
    {factsOf(change, (key, name) => selfText(language, key, name)).map(fact => <View key={fact} style={{ flexDirection: 'row', gap: 8 }}><Text style={s.body}>•</Text><Text selectable style={[s.body, { flex: 1 }]}>{fact}</Text></View>)}
    {!!findings && <View style={{ gap: 4 }}><Text style={[s.meta, { color: ink, fontWeight: '600' }]}>{selfText(language, 'second')}</Text><Text selectable style={s.body}>{findings}</Text></View>}
  </>
}
