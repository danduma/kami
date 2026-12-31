import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { useAppCache } from '../../../frontend/src/apps/cacheContext'
import { fetchPermissions, saveFetchPermission, fetchPermissionCopy, type FetchPermission } from '../../../frontend/src/apps/fetchPermissions'
import { KeyRound } from 'lucide-react-native'
import { useLocale } from '../locale'
import { MenuRow } from './AppHistory'
import { Hint, s, Switch } from '../ui'
import { StoredKeyForm } from './StoredKeyForm'

export function FetchPermissions({ id }: { id: string }) {
  const cache = useAppCache(), { language } = useLocale(), copy = fetchPermissionCopy(language)
  const [open, setOpen] = useState(false), [rows, setRows] = useState<FetchPermission[]>(), [error, setError] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    let live = true
    setRows(undefined); setError(false)
    void fetchPermissions(cache.request, id).then(value => { if (live) setRows(value) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [open, cache, id])
  async function save(row: FetchPermission) {
    setBusy(true); setError(false)
    const next = { ...row, allowChanges: !row.allowChanges }
    try { await saveFetchPermission(cache.request, id, next); setRows(value => value?.map(item => item.address === next.address ? next : item)) }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  return <View>
    <MenuRow label={copy[0]} icon={KeyRound} expanded={open} onPress={() => setOpen(value => !value)} />
    {open && <View style={{ padding: 14 }}>
      {rows?.map(row => <View key={row.address} style={{ marginBottom: 12 }}><Text style={s.body}>{row.address}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><Text style={[s.meta, { flex: 1 }]}>{copy[1]}</Text><Switch accessibilityLabel={row.address + ': ' + copy[1]} value={row.allowChanges} disabled={busy} onValueChange={() => void save(row)} /></View></View>)}
      {rows?.length === 0 && <Hint>{copy[3]}</Hint>}
      {error && <Hint error>{copy[2]}</Hint>}
      <StoredKeyForm id={id} onChange={value => { setRows(value); setError(false) }} />
    </View>}
  </View>
}
