import { LayoutGrid, ShieldCheck } from 'lucide-react-native'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { schemes, useWebsite } from '../../../frontend/src/connections/useWebsite'
import { useLocale } from '../locale'
import { Sheet, SheetScroll, s } from '../ui'

export function WebsiteCard({ callId, host, name }: { callId: string; host: string; name: string }) {
  const { t, language } = useLocale()
  const site = useWebsite(callId, host, language)
  const { copy } = site
  return <View style={styles.card}>
    <View style={styles.head}>
      <View style={styles.icon}><LayoutGrid color="white" size={23} /></View>
      <View style={{ flex: 1 }}><Text style={styles.name}>{name}</Text><Text style={styles.sub}>{site.status ?? copy.connector}</Text></View>
    </View>
    {!site.status && <Pressable accessibilityRole="button" disabled={site.busy} style={({ pressed }) => [styles.button, styles.connect, pressed && s.pressed]} onPress={() => void site.connect()}><Text style={styles.label}>{t('Connect')}</Text></Pressable>}
    {site.error && !site.open && <Text accessibilityRole="alert" style={styles.sub}>{copy.error}</Text>}
    {site.open && <Sheet hideTitle title={copy.title} onClose={site.close} surfaceColors={['#27282a', '#27282a', '#27282a']}>
      <SheetScroll>
        <View style={styles.top}>
          <View style={styles.shield}><ShieldCheck size={32} color="#101010" /></View>
          <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
          <Text style={styles.copy}>{copy.sub}</Text>
        </View>
        <Text style={styles.copy}>{copy.warning}</Text>
        <Text selectable style={styles.field}>{host}</Text>
        <TextInput secureTextEntry autoComplete="off" importantForAutofill="no" autoCorrect={false} autoCapitalize="none" style={styles.field}
          placeholderTextColor="#bcbcc1" accessibilityLabel={copy.key} placeholder={copy.key} value={site.key} onChangeText={site.setKey} />
        <View style={s.row}>{schemes.map(scheme => <Pressable key={scheme} accessibilityRole="radio" accessibilityState={{ checked: site.scheme === scheme }}
          style={[styles.button, { flex: 1 }, scheme === site.scheme && styles.selected]} onPress={() => site.select(scheme)}><Text style={styles.label}>{scheme}</Text></Pressable>)}</View>
        <Text style={styles.note}>{copy.note}</Text>
        {site.error && <Text accessibilityRole="alert" style={styles.sub}>{copy.error}</Text>}
        <Pressable accessibilityRole="button" disabled={!site.ready} onPress={() => void site.add()} style={({ pressed }) => [styles.button, styles.add, (!site.ready || pressed) && s.disabled]}><Text style={styles.label}>{copy.add}</Text></Pressable>
        <Pressable accessibilityRole="button" style={styles.button} onPress={site.close}><Text style={styles.label}>{t('Cancel')}</Text></Pressable>
      </SheetScroll>
    </Sheet>}
  </View>
}

const styles = StyleSheet.create({
  card: { width: 218, maxWidth: '100%', borderRadius: 18, borderTopLeftRadius: 6, borderBottomLeftRadius: 6, backgroundColor: '#202020', padding: 9, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 7 },
  icon: { backgroundColor: '#2b2c2e', borderRadius: 11, padding: 10 },
  name: { fontSize: 17, fontWeight: '600', color: '#fff' },
  sub: { fontSize: 14, color: '#bcbcc1', marginTop: 3 },
  top: { alignItems: 'center', gap: 9, paddingBottom: 8 },
  shield: { backgroundColor: '#fff', borderRadius: 14, padding: 8 },
  title: { fontSize: 21, fontWeight: '600', color: 'white', textAlign: 'center' },
  copy: { fontSize: 16, lineHeight: 23, color: '#bcbcc1' },
  field: { fontSize: 16, color: '#fff', backgroundColor: '#353638', paddingHorizontal: 19, paddingVertical: 14, borderRadius: 25, writingDirection: 'ltr' },
  note: { color: '#bcbcc1', fontSize: 13, lineHeight: 19, borderTopWidth: 1, borderTopColor: '#414143', paddingVertical: 12 },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 26 },
  connect: { backgroundColor: '#2b2c2e' },
  selected: { backgroundColor: '#48494c' },
  add: { backgroundColor: '#0674db', minHeight: 48 },
  label: { fontSize: 16, fontWeight: '600', color: 'white' },
})
