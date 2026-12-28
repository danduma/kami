import { useState } from 'react'
import { useSelf } from '../../../frontend/src/self/useSelf'
import { selfText } from '../../../frontend/src/self/words'
import { useLocale } from '../locale'
import { Button, Field, Hint, Sheet, SheetScroll } from '../ui'

/** The owner says what should be different. Nothing is written into the chat. */
export function ImproveKami({ chat, close }: { chat: string; close: () => void }) {
  const { language } = useLocale(), { store } = useSelf()
  const [wish, setWish] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  return <Sheet title={selfText(language, 'improve')} onClose={close}>{afterClose => <SheetScroll>
    <Field label={selfText(language, 'wish')} multiline autoFocus maxLength={4000} editable={!busy} value={wish} onChangeText={setWish} />
    <Hint>{selfText(language, 'wishHint')}</Hint>
    {failed && <Hint error>{selfText(language, 'notSent')}</Hint>}
    <Button primary label={selfText(language, 'send')} busy={busy} disabled={!store || !wish.trim()} onPress={async () => {
      setBusy(true); setFailed(false)
      try { await store!.calls.ask(wish.trim(), chat); void store!.refresh(); afterClose(() => {}) }
      catch { setFailed(true); setBusy(false) }
    }} />
  </SheetScroll>}</Sheet>
}
