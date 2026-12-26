import { createContext, useContext, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native'
import { ChevronDown, UserPlus } from 'lucide-react-native'
import { readChief } from '../../frontend/src/bots/looks'
import type { Mark } from '../../frontend/src/accounts/others'
import { Bit, chiefCopy } from './Bit'
import { useLocale } from './locale'
import { accountId, type Account } from './session'
import { accent, danger, ink, muted, s, Sheet, SheetScroll } from './ui'

/** The accounts of this phone besides the one on the screen. */
export const AccountsContext = createContext<{ current: string; others: Account[]; marks: Readonly<Record<string, Mark | undefined>>; switchTo: (account: Account) => void; add: () => void }>(
  { current: '', others: [], marks: {}, switchTo: () => {}, add: () => {} })

/** The name of the open account. It opens the list of the others. `close` first puts away what it stands on. */
export function AccountButton({ style, close = then => then() }: { style: StyleProp<TextStyle>; close?: (then: () => void) => void }) {
  const { t } = useLocale(), { current, others, marks, switchTo, add } = useContext(AccountsContext)
  const [open, setOpen] = useState(false)
  const elsewhere = others.map(account => marks[accountId(account)]), mark = elsewhere.includes('waiting') ? 'waiting' : elsewhere.find(Boolean)
  const label = (mark: Mark) => t(mark === 'waiting' ? 'Waiting for you' : 'New messages')
  // The same name may exist on two servers.
  const twice = (account: Account) => account.userId === current || others.some(other => other !== account && other.userId === account.userId)
  return <>
    <Pressable testID="account-button" accessibilityRole="button" accessibilityLabel={current + ', ' + t('Accounts') + (mark ? ', ' + label(mark) : '')} onPress={() => setOpen(true)} style={({ pressed }) => [styles.button, pressed && s.pressed]}>
      <Text numberOfLines={1} style={[style, { flex: undefined, flexShrink: 1 }]}>{current}</Text>
      <ChevronDown size={17} color={muted} />
      {mark && <View style={[styles.mark, mark === 'waiting' && styles.waiting]} />}
    </Pressable>
    {open && <Sheet title={t('Accounts')} onClose={() => setOpen(false)}>{afterClose => <SheetScroll>
      {others.map(account => {
        const id = accountId(account), mark = marks[id]
        return <Pressable key={id} accessibilityRole="button" accessibilityLabel={account.userId + (mark ? ', ' + label(mark) : '')} onPress={() => afterClose(() => close(() => switchTo(account)))} style={({ pressed }) => [s.row, styles.row, pressed && s.pressed]}>
          <Bit look={readChief(chiefCopy(id)).look} size={34} still />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={s.body}>{account.userId}</Text>
            {twice(account) && <Text numberOfLines={1} style={s.meta}>{account.server.replace(/^https?:\/\//, '')}</Text>}
          </View>
          {mark && <View style={[styles.mark, mark === 'waiting' && styles.waiting]} />}
        </Pressable>
      })}
      <Pressable accessibilityRole="button" onPress={() => afterClose(() => close(add))} style={({ pressed }) => [s.row, styles.row, pressed && s.pressed]}>
        <View style={styles.icon}><UserPlus size={21} color={ink} strokeWidth={1.7} /></View>
        <Text style={s.body}>{t('Add account')}</Text>
      </Pressable>
    </SheetScroll>}</Sheet>}
  </>
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 44, maxWidth: '100%' },
  row: { minHeight: 56, gap: 14 },
  icon: { width: 34, alignItems: 'center' },
  mark: { width: 9, height: 9, borderRadius: 5, backgroundColor: accent }, waiting: { backgroundColor: danger },
})
