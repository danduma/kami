import type { Language } from '../i18n/languages.cjs'
import type { WaitingItem } from './waiting.ts'

export type ReviewItem = Exclude<WaitingItem, { kind: 'sign-in' }>

/** What the line above the message box of a chat is about: requests of other chats, and those of this chat
 *  whose cards are out of sight. `below` holds the latter. A question of this chat has a place of its own. */
export const toReview = (items: readonly WaitingItem[], chat: string, below: readonly string[]) =>
  items.filter((item): item is ReviewItem => item.kind !== 'sign-in' && (item.chat !== chat || !!item.approval && below.includes(item.request)))

// Kept with the requests, like browser/words, so the shared dictionaries stay as they are.
export type ReviewKey = 'review' | 'send' | 'post' | 'may' | 'task' | 'always' | 'covers'
const copy: Record<Language, Record<ReviewKey, string>> = {
  en: { review: 'Review', send: 'Send this message?', post: 'Post this?', may: 'May {name} do this?', task: 'Scheduled task “{name}”', always: 'Always allow for this scheduled task', covers: '“Always” is for: {name}. You can end it under What Kami may do.' },
  'zh-CN': { review: '查看', send: '发送这条消息？', post: '发布这条内容？', may: '允许 {name} 这样做吗？', task: '定时任务“{name}”', always: '始终允许此定时任务这样做', covers: '“始终允许”适用于：{name}。你可以在 Kami 的权限页面中结束它。' },
  'zh-TW': { review: '查看', send: '傳送這則訊息？', post: '發布這則內容？', may: '允許 {name} 這樣做嗎？', task: '排程任務「{name}」', always: '一律允許此排程任務這樣做', covers: '「一律允許」適用於：{name}。你可以在 Kami 的權限頁面中結束它。' },
  es: { review: 'Revisar', send: '¿Enviar este mensaje?', post: '¿Publicar esto?', may: '¿Puede {name} hacer esto?', task: 'Tarea programada «{name}»', always: 'Permitir siempre en esta tarea programada', covers: '«Siempre» vale para: {name}. Puedes terminarlo en la página de lo que Kami puede hacer.' },
  ja: { review: '確認', send: 'このメッセージを送信しますか？', post: 'これを投稿しますか？', may: '{name} がこれを行ってもよいですか？', task: '予定タスク「{name}」', always: 'この予定タスクでは常に許可', covers: '「常に許可」の対象：{name}。Kami に許可していることのページで終了できます。' },
  'pt-BR': { review: 'Revisar', send: 'Enviar esta mensagem?', post: 'Publicar isto?', may: '{name} pode fazer isto?', task: 'Tarefa agendada “{name}”', always: 'Sempre permitir nesta tarefa agendada', covers: '“Sempre” vale para: {name}. Você pode encerrar isso na página do que o Kami pode fazer.' },
  fr: { review: 'Vérifier', send: 'Envoyer ce message ?', post: 'Publier ceci ?', may: '{name} peut-il faire cela ?', task: 'Tâche planifiée « {name} »', always: 'Toujours autoriser pour cette tâche planifiée', covers: '« Toujours » vaut pour : {name}. Vous pouvez y mettre fin sur la page de ce que Kami peut faire.' },
  de: { review: 'Prüfen', send: 'Diese Nachricht senden?', post: 'Das veröffentlichen?', may: 'Darf {name} das tun?', task: 'Geplante Aufgabe „{name}“', always: 'Für diese geplante Aufgabe immer erlauben', covers: '„Immer“ gilt für: {name}. Sie können es auf der Seite beenden, die zeigt, was Kami darf.' },
  ko: { review: '검토', send: '이 메시지를 보낼까요?', post: '이 게시물을 올릴까요?', may: '{name}이(가) 이 작업을 해도 될까요?', task: '예약 작업 “{name}”', always: '이 예약 작업에는 항상 허용', covers: '“항상 허용”의 대상: {name}. Kami가 할 수 있는 일 페이지에서 끝낼 수 있습니다.' },
}
export const reviewText = (language: Language | string, key: ReviewKey, name = '') => (copy[language as Language] ?? copy.en)[key].replace('{name}', () => name)
