import type { Language } from '../../i18n/languages.cjs'

/** What an entry of a calendar says. The times are what a clock at the place of `zone` shows; without
 *  a time of day they are whole days, and `end` is the last one. */
export type EventFacts = {
  title: string; start?: string; end?: string; zone?: string; place?: string; notes?: string
  guests?: string[]; tentative?: boolean; repeats?: boolean
}
/** An entry that waits to be added, changed or deleted. The Host reads it from the request itself. */
export type SavedEvent = EventFacts & {
  does: 'add' | 'change' | 'delete'; account?: string; was?: EventFacts
  /** The guests hear of it. */
  told?: boolean
  /** The request says something that is not here. */
  more?: boolean
}

type EventKey = 'add' | 'change' | 'delete' | 'doAdd' | 'doChange' | 'doDelete' | 'when' | 'where' | 'guests' | 'notes' | 'title' | 'before'
  | 'repeats' | 'tentative' | 'told' | 'untold' | 'more' | 'exact' | 'always' | 'covers' | 'may' | 'zone'
// Kept with the card, like agents/review, so the shared dictionaries stay as they are.
const copy: Record<Language, Record<EventKey, string>> = {
  en: { add: 'Add “{name}” to your calendar?', change: 'Change “{name}” in your calendar?', delete: 'Delete “{name}” from your calendar?', doAdd: 'Add event', doChange: 'Change event', doDelete: 'Delete event', when: 'When', where: 'Where', guests: 'Guests', notes: 'Notes', title: 'Title', before: 'Before: {name}', repeats: 'Repeats', tentative: 'Tentative', told: 'The guests get a message about this.', untold: 'The guests get no message about this.', more: 'The request says more than this card. Look at it before you allow it.', exact: 'Show the exact request', always: 'Always allow', covers: '“Always” is for adding and changing events without guests in this account, in every chat. You can end it under What Kami may do.', may: 'May add and change events without guests, in every chat', zone: '{name} time' },
  'zh-CN': { add: '将“{name}”添加到你的日历？', change: '更改日历中的“{name}”？', delete: '从日历中删除“{name}”？', doAdd: '添加日程', doChange: '更改日程', doDelete: '删除日程', when: '时间', where: '地点', guests: '受邀者', notes: '备注', title: '标题', before: '之前：{name}', repeats: '重复', tentative: '暂定', told: '受邀者会收到相关通知。', untold: '受邀者不会收到相关通知。', more: '请求中还有此卡片未显示的内容。允许之前请先查看。', exact: '显示完整请求', always: '始终允许', covers: '“始终允许”适用于在此账户中添加和更改没有受邀者的日程，在所有聊天中有效。你可以在 Kami 的权限页面中结束它。', may: '可以在所有聊天中添加和更改没有受邀者的日程', zone: '{name} 时间' },
  'zh-TW': { add: '要將「{name}」加入你的行事曆嗎？', change: '要變更行事曆中的「{name}」嗎？', delete: '要從行事曆刪除「{name}」嗎？', doAdd: '加入活動', doChange: '變更活動', doDelete: '刪除活動', when: '時間', where: '地點', guests: '邀請對象', notes: '備註', title: '標題', before: '之前：{name}', repeats: '重複', tentative: '暫定', told: '邀請對象會收到相關通知。', untold: '邀請對象不會收到相關通知。', more: '請求中還有這張卡片沒有顯示的內容。允許前請先查看。', exact: '顯示完整請求', always: '一律允許', covers: '「一律允許」適用於在此帳號中加入和變更沒有邀請對象的活動，在所有聊天中有效。你可以在 Kami 的權限頁面中結束它。', may: '可以在所有聊天中加入和變更沒有邀請對象的活動', zone: '{name} 時間' },
  es: { add: '¿Añadir «{name}» a tu calendario?', change: '¿Cambiar «{name}» en tu calendario?', delete: '¿Eliminar «{name}» de tu calendario?', doAdd: 'Añadir evento', doChange: 'Cambiar evento', doDelete: 'Eliminar evento', when: 'Cuándo', where: 'Dónde', guests: 'Invitados', notes: 'Notas', title: 'Título', before: 'Antes: {name}', repeats: 'Se repite', tentative: 'Provisional', told: 'Los invitados reciben un mensaje sobre esto.', untold: 'Los invitados no reciben ningún mensaje sobre esto.', more: 'La solicitud dice más que esta tarjeta. Mírala antes de permitirla.', exact: 'Mostrar la solicitud exacta', always: 'Permitir siempre', covers: '«Siempre» vale para añadir y cambiar eventos sin invitados en esta cuenta, en todos los chats. Puedes terminarlo en la página de lo que Kami puede hacer.', may: 'Puede añadir y cambiar eventos sin invitados, en todos los chats', zone: 'hora de {name}' },
  ja: { add: '「{name}」をカレンダーに追加しますか？', change: 'カレンダーの「{name}」を変更しますか？', delete: 'カレンダーから「{name}」を削除しますか？', doAdd: '予定を追加', doChange: '予定を変更', doDelete: '予定を削除', when: '日時', where: '場所', guests: '招待者', notes: 'メモ', title: 'タイトル', before: '変更前：{name}', repeats: '繰り返し', tentative: '仮の予定', told: '招待者に通知が届きます。', untold: '招待者に通知は届きません。', more: 'このカードに表示されていない内容がリクエストに含まれています。許可する前に確認してください。', exact: 'リクエストの全文を表示', always: '常に許可', covers: '「常に許可」の対象は、このアカウントでの招待者のいない予定の追加と変更です。すべてのチャットで有効です。Kami に許可していることのページで終了できます。', may: 'すべてのチャットで、招待者のいない予定を追加・変更できます', zone: '{name} 時間' },
  'pt-BR': { add: 'Adicionar “{name}” à sua agenda?', change: 'Alterar “{name}” na sua agenda?', delete: 'Excluir “{name}” da sua agenda?', doAdd: 'Adicionar evento', doChange: 'Alterar evento', doDelete: 'Excluir evento', when: 'Quando', where: 'Onde', guests: 'Convidados', notes: 'Notas', title: 'Título', before: 'Antes: {name}', repeats: 'Repete-se', tentative: 'Provisório', told: 'Os convidados recebem uma mensagem sobre isto.', untold: 'Os convidados não recebem mensagem sobre isto.', more: 'A solicitação diz mais do que este cartão. Veja-a antes de permitir.', exact: 'Mostrar a solicitação exata', always: 'Sempre permitir', covers: '“Sempre” vale para adicionar e alterar eventos sem convidados nesta conta, em todas as conversas. Você pode encerrar isso na página do que o Kami pode fazer.', may: 'Pode adicionar e alterar eventos sem convidados, em todas as conversas', zone: 'horário de {name}' },
  fr: { add: 'Ajouter « {name} » à votre agenda ?', change: 'Modifier « {name} » dans votre agenda ?', delete: 'Supprimer « {name} » de votre agenda ?', doAdd: 'Ajouter l’événement', doChange: 'Modifier l’événement', doDelete: 'Supprimer l’événement', when: 'Quand', where: 'Où', guests: 'Invités', notes: 'Notes', title: 'Titre', before: 'Avant : {name}', repeats: 'Se répète', tentative: 'Provisoire', told: 'Les invités reçoivent un message à ce sujet.', untold: 'Les invités ne reçoivent aucun message à ce sujet.', more: 'La demande en dit plus que cette carte. Consultez-la avant de l’autoriser.', exact: 'Afficher la demande exacte', always: 'Toujours autoriser', covers: '« Toujours » vaut pour l’ajout et la modification d’événements sans invités dans ce compte, dans toutes les discussions. Vous pouvez y mettre fin sur la page de ce que Kami peut faire.', may: 'Peut ajouter et modifier des événements sans invités, dans toutes les discussions', zone: 'heure de {name}' },
  de: { add: '„{name}“ in Ihren Kalender eintragen?', change: '„{name}“ in Ihrem Kalender ändern?', delete: '„{name}“ aus Ihrem Kalender löschen?', doAdd: 'Termin eintragen', doChange: 'Termin ändern', doDelete: 'Termin löschen', when: 'Wann', where: 'Wo', guests: 'Gäste', notes: 'Notizen', title: 'Titel', before: 'Vorher: {name}', repeats: 'Wiederholt sich', tentative: 'Vorläufig', told: 'Die Gäste erhalten eine Nachricht darüber.', untold: 'Die Gäste erhalten keine Nachricht darüber.', more: 'Die Anfrage sagt mehr als diese Karte. Sehen Sie sie an, bevor Sie sie erlauben.', exact: 'Genaue Anfrage anzeigen', always: 'Immer erlauben', covers: '„Immer“ gilt für das Eintragen und Ändern von Terminen ohne Gäste in diesem Konto, in jedem Chat. Sie können es auf der Seite beenden, die zeigt, was Kami darf.', may: 'Darf Termine ohne Gäste eintragen und ändern, in jedem Chat', zone: 'Zeit in {name}' },
  ko: { add: '캘린더에 “{name}”을(를) 추가할까요?', change: '캘린더의 “{name}”을(를) 변경할까요?', delete: '캘린더에서 “{name}”을(를) 삭제할까요?', doAdd: '일정 추가', doChange: '일정 변경', doDelete: '일정 삭제', when: '시간', where: '장소', guests: '참석자', notes: '메모', title: '제목', before: '이전: {name}', repeats: '반복', tentative: '미정', told: '참석자에게 이에 대한 알림이 갑니다.', untold: '참석자에게 알림이 가지 않습니다.', more: '요청에 이 카드에 없는 내용이 더 있습니다. 허용하기 전에 확인하세요.', exact: '정확한 요청 보기', always: '항상 허용', covers: '“항상 허용”은 이 계정에서 참석자 없는 일정을 추가하고 변경하는 데 적용되며, 모든 채팅에서 유효합니다. Kami가 할 수 있는 일 페이지에서 끝낼 수 있습니다.', may: '모든 채팅에서 참석자 없는 일정을 추가하고 변경할 수 있음', zone: '{name} 시간' },
}
export const eventText = (language: Language | string, key: EventKey, name = '') => (copy[language as Language] ?? copy.en)[key].replace('{name}', () => name)
export const eventAction = (language: Language | string, { does }: SavedEvent) => eventText(language, does === 'add' ? 'doAdd' : does === 'change' ? 'doChange' : 'doDelete')

/** "Tue, Dec 29, 7:00 – 9:00 PM". The place of the clock is named where the owner is somewhere else. */
export function eventWhen(facts: EventFacts, language: string, here = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date()) {
  const { start = '', end = '', zone } = facts
  // They have no zone here, so they are formatted as they are.
  const at = (value: string) => new Date(value + (value.includes('T') ? ':00Z' : 'T00:00:00Z'))
  if (Number.isNaN(at(start).getTime())) return start
  const day = (value: string) => at(value).toLocaleDateString(language, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(at(value).getUTCFullYear() !== now.getFullYear() && { year: 'numeric' as const }) })
  const clock = (value: string) => at(value).toLocaleTimeString(language, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })
  const timed = start.includes('T'), full = (value: string) => day(value) + (timed ? ', ' + clock(value) : '')
  let text = full(start)
  if (end && end !== start && !Number.isNaN(at(end).getTime())) text += ' – ' + (timed && end.slice(0, 10) === start.slice(0, 10) ? clock(end) : full(end))
  const place = zone?.startsWith('UTC') ? zone : zone && eventText(language, 'zone', zone.split('/').at(-1)!.replaceAll('_', ' '))
  return timed && place && zone !== here ? text + ' (' + place + ')' : text
}

export type EventRow = { key: 'title' | 'when' | 'where' | 'guests' | 'notes'; text: string; before?: string }
/** What the card lists. A change also says how it was before. */
export function eventRows(event: SavedEvent, language: string, here?: string, now?: Date): EventRow[] {
  const say = (facts: EventFacts): Record<EventRow['key'], string> => ({ title: facts.title, when: eventWhen(facts, language, here, now), where: facts.place ?? '', guests: (facts.guests ?? []).join(', '), notes: facts.notes ?? '' })
  const after = say(event), was = event.was && say(event.was)
  return (Object.keys(after) as EventRow['key'][]).flatMap(key => {
    const before = was && was[key] !== after[key] ? was[key] || '–' : undefined
    // The title stands above the card already, unless it is what changes.
    if (key === 'title' ? before === undefined : !after[key] && before === undefined) return []
    return [{ key, text: after[key] || '–', ...(before !== undefined && { before }) }]
  })
}
/** Short words below the list. */
export const eventNotes = (event: SavedEvent, language: string) => [
  event.tentative && eventText(language, 'tentative'), event.repeats && eventText(language, 'repeats'),
  !!(event.guests?.length || event.was?.guests?.length) && eventText(language, event.told ? 'told' : 'untold'), event.more && eventText(language, 'more'),
].filter(line => typeof line === 'string')
