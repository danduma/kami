import { useRef, useState, type ComponentRef } from 'react'
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { Cpu, Ellipsis, Folder, MessageSquarePlus, Shield } from 'lucide-react-native'
import { useLocale } from './locale'
import { Button, edge, Field, Hint, IconButton, ink, s, Sheet, SheetScroll } from './ui'
import { useBlockWorkspaceGestures } from './WorkspaceGestures'

/** The settings of the open chat, with what is chosen now. */
export type ChatChoices = { model: string; permission: string; permissionDisabled: boolean }

export function ChatMenu({ onImprove, onFiles, onModel, onPermission, choices }: { onImprove: () => void; onFiles: () => void; onModel: () => void; onPermission: () => void; choices?: () => ChatChoices }) {
 const { t } = useLocale(), screen = useWindowDimensions(), anchor = useRef<ComponentRef<typeof View>>(null)
 const [position, setPosition] = useState<{ x: number; y: number }>()
 useBlockWorkspaceGestures(!!position)
 const chosen = position && choices?.()
 const pending = useRef<(() => void) | undefined>(undefined)
 const finish = () => { const action = pending.current; pending.current = undefined; action?.() }
 const choose = (action: () => void) => { pending.current = action; setPosition(undefined); if (Platform.OS !== 'ios') requestAnimationFrame(finish) }
 return <View ref={anchor} collapsable={false}>
  <IconButton label={t('Workspace menu')} accessibilityState={{ expanded: !!position }} onPress={() => { Keyboard.dismiss(); anchor.current?.measureInWindow((x, y, width, height) => setPosition({ x: Math.max(16, Math.min(x + width - 240, screen.width - 256)), y: Math.max(16, Math.min(y + height + 8, screen.height - 290)) })) }}><Ellipsis size={23} color={ink} strokeWidth={1.75} /></IconButton>
  <Modal visible={!!position} transparent animationType="none" onDismiss={finish} onRequestClose={() => setPosition(undefined)} supportedOrientations={['portrait', 'landscape']}>
   <Pressable accessibilityLabel={t('Close menu')} style={StyleSheet.absoluteFill} onPress={() => setPosition(undefined)} />
   {position && <View accessibilityViewIsModal style={[menu.surface, { top: position.y, left: position.x }]}>
    {chosen && <>
     <Pressable accessibilityRole="button" onPress={() => choose(onModel)} style={({ pressed }) => [menu.row, pressed && s.pressed]}><Cpu size={20} color={ink} strokeWidth={1.7} /><View style={menu.choice}><Text style={menu.label}>{t('模型')}</Text><Text numberOfLines={1} style={s.meta}>{chosen.model}</Text></View></Pressable>
     <View style={menu.divider} />
     <Pressable accessibilityRole="button" accessibilityState={{ disabled: chosen.permissionDisabled }} disabled={chosen.permissionDisabled} onPress={() => choose(onPermission)} style={({ pressed }) => [menu.row, (pressed || chosen.permissionDisabled) && s.pressed]}><Shield size={20} color={ink} strokeWidth={1.7} /><View style={menu.choice}><Text style={menu.label}>{t('当前会话权限')}</Text><Text numberOfLines={1} style={s.meta}>{chosen.permission}</Text></View></Pressable>
     <View style={menu.divider} />
    </>}
    <Pressable accessibilityRole="button" onPress={() => choose(onFiles)} style={({ pressed }) => [menu.row, pressed && s.pressed]}><Folder size={20} color={ink} strokeWidth={1.7} /><Text style={menu.label}>{t('文件系统')}</Text></Pressable>
    {chosen && <>
     <View style={menu.divider} />
     <Pressable accessibilityRole="button" onPress={() => choose(onImprove)} style={({ pressed }) => [menu.row, pressed && s.pressed]}><MessageSquarePlus size={20} color={ink} strokeWidth={1.7} /><Text style={[menu.label, menu.choice]}>{t('Improve Kami')}</Text></Pressable>
    </>}
   </View>}
  </Modal>
 </View>
}
const menu = StyleSheet.create({
 surface: { position: 'absolute', width: 240, padding: 7, borderRadius: 19, borderWidth: 1, borderColor: edge, backgroundColor: '#fffdfdfa', boxShadow: '0 10px 36px rgba(33,42,66,0.13)' },
 row: { minHeight: 49, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 13, borderRadius: 12 },
 choice: { flex: 1, paddingVertical: 6 },
 label: { color: ink, fontSize: 15, fontWeight: '500' },
 divider: { height: StyleSheet.hairlineWidth, backgroundColor: edge, marginHorizontal: 12 },
})

export function ImproveKami({ close, send, sending, notice }: {
 close: () => void
 send: (text: string) => Promise<boolean>
 sending: boolean
 notice: string
}) {
 const { t } = useLocale()
 const [note, write] = useState('')
 const title = t('Improve Kami')
 const request = t('Propose an app change in this chat. Keep it out of personal memory and wait for approval before making changes.')
 return <Sheet title={title} onClose={close}>{afterClose => <SheetScroll>
  <Hint>{request}</Hint>
  <Field label={t('What would you change in the Kami app?')} multiline autoFocus editable={!sending} value={note} onChangeText={write} />
  {!!notice && <Hint error>{t(notice)}</Hint>}
  <Button primary label={t('Send')} busy={sending} disabled={!note.trim()} onPress={async () => {
   if (await send([title, request, note.trim()].join('\n\n'))) afterClose(() => {})
  }} />
 </SheetScroll>}</Sheet>
}
