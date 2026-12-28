import type { Language } from '../../i18n/languages.cjs'

/** Something that Kami suggests to do differently from now on, and what the owner wrote that led to it. */
export type Lesson = {
  kind: 'rule' | 'how' | 'change'; text: string
  /** What the note says until now. An empty text takes it out. */
  old?: string
  /** What the topic is called. Without one it holds everywhere. */
  topic?: string
  said: { text: string; chat: string; at: number }[] | null
}

// Kept with the feature, like agents/review, so the shared dictionaries stay as they are.
const en = {
  ask: 'Do it like this from now on?', everywhere: 'Everywhere', topic: 'In the topic “{name}”', before: 'Until now', now: 'From now on', gone: 'This no longer holds.',
  said: 'Because you wrote', hint: 'You can change or undo it later.', no: 'Don’t learn this',
  undone: 'Undone', undo: 'Undo what Kami learned: {name}', changed: 'It was changed since. You can edit it in Memory.', failed: 'It could not be undone. Try again.',
}
export type LessonKey = keyof typeof en

const copy: Record<Language, Record<LessonKey, string>> = {
  en,
  'zh-CN': {
    ask: '以后都这样做吗？', everywhere: '所有地方', topic: '在主题“{name}”中', before: '到目前为止', now: '从现在起', gone: '这一条不再有效。',
    said: '因为你写过', hint: '以后可以修改或撤销。', no: '不要学这个',
    undone: '已撤销', undo: '撤销 Kami 学到的内容：{name}', changed: '它后来被修改过。你可以在“记忆”中编辑。', failed: '无法撤销，请重试。',
  },
  'zh-TW': {
    ask: '以後都這樣做嗎？', everywhere: '所有地方', topic: '在主題「{name}」中', before: '到目前為止', now: '從現在起', gone: '這一條不再有效。',
    said: '因為你寫過', hint: '之後可以修改或復原。', no: '不要學這個',
    undone: '已復原', undo: '復原 Kami 學到的內容：{name}', changed: '它後來被修改過。你可以在「記憶」中編輯。', failed: '無法復原，請再試一次。',
  },
  es: {
    ask: '¿Hacerlo así a partir de ahora?', everywhere: 'En todas partes', topic: 'En el tema «{name}»', before: 'Hasta ahora', now: 'A partir de ahora', gone: 'Esto ya no se aplica.',
    said: 'Porque escribiste', hint: 'Puedes cambiarlo o deshacerlo más tarde.', no: 'No aprender esto',
    undone: 'Deshecho', undo: 'Deshacer lo que Kami aprendió: {name}', changed: 'Se ha cambiado desde entonces. Puedes editarlo en Memoria.', failed: 'No se pudo deshacer. Inténtalo de nuevo.',
  },
  ja: {
    ask: '今後はこのようにしますか？', everywhere: 'すべての場所', topic: 'トピック「{name}」で', before: 'これまで', now: '今後', gone: 'これは適用されなくなります。',
    said: 'あなたがこう書いたため', hint: '後から変更したり、取り消したりできます。', no: '学習しない',
    undone: '取り消しました', undo: 'Kami が学んだことを取り消す：{name}', changed: 'その後変更されています。「メモリ」で編集できます。', failed: '取り消せませんでした。もう一度お試しください。',
  },
  'pt-BR': {
    ask: 'Fazer assim a partir de agora?', everywhere: 'Em todos os lugares', topic: 'No tópico “{name}”', before: 'Até agora', now: 'A partir de agora', gone: 'Isto deixa de valer.',
    said: 'Porque você escreveu', hint: 'Você pode mudar ou desfazer depois.', no: 'Não aprender isto',
    undone: 'Desfeito', undo: 'Desfazer o que o Kami aprendeu: {name}', changed: 'Foi alterado desde então. Você pode editar em Memória.', failed: 'Não foi possível desfazer. Tente de novo.',
  },
  fr: {
    ask: 'Faire ainsi à partir de maintenant ?', everywhere: 'Partout', topic: 'Dans le sujet « {name} »', before: 'Jusqu’ici', now: 'À partir de maintenant', gone: 'Ceci ne s’applique plus.',
    said: 'Parce que vous avez écrit', hint: 'Vous pourrez le modifier ou l’annuler plus tard.', no: 'Ne pas retenir',
    undone: 'Annulé', undo: 'Annuler ce que Kami a appris : {name}', changed: 'Le texte a changé depuis. Vous pouvez le modifier dans Mémoire.', failed: 'Impossible d’annuler. Réessayez.',
  },
  de: {
    ask: 'Von jetzt an so machen?', everywhere: 'Überall', topic: 'Im Thema „{name}“', before: 'Bisher', now: 'Von jetzt an', gone: 'Das gilt nicht mehr.',
    said: 'Weil Sie geschrieben haben', hint: 'Sie können es später ändern oder rückgängig machen.', no: 'Nicht lernen',
    undone: 'Rückgängig gemacht', undo: 'Rückgängig machen, was Kami gelernt hat: {name}', changed: 'Es wurde seitdem geändert. Sie können es im Gedächtnis bearbeiten.', failed: 'Es ließ sich nicht rückgängig machen. Versuchen Sie es noch einmal.',
  },
  ko: {
    ask: '앞으로 이렇게 할까요?', everywhere: '모든 곳', topic: '주제 “{name}”에서', before: '지금까지', now: '앞으로', gone: '이제 적용되지 않습니다.',
    said: '이렇게 쓰셨기 때문입니다', hint: '나중에 바꾸거나 되돌릴 수 있습니다.', no: '배우지 않기',
    undone: '되돌림', undo: 'Kami가 배운 내용 되돌리기: {name}', changed: '그 뒤에 바뀌었습니다. 메모리에서 편집할 수 있습니다.', failed: '되돌리지 못했습니다. 다시 시도하세요.',
  },
}
export const lessonText = (language: Language | string, key: LessonKey, name = '') => (copy[language as Language] ?? en)[key].replace('{name}', () => name)

/** Where and when the owner wrote it. */
export const saidWhere = ({ chat, at }: { chat: string; at: number }, language: string) =>
  [chat, new Date(at).toLocaleDateString(language, { day: 'numeric', month: 'long' })].filter(Boolean).join(' · ')

/** Only a rule can be taken out, so everything else needs some words. */
export const canSave = (lesson: Lesson, text: string) => lesson.kind === 'change' ? text.trim() !== lesson.old?.trim() : text.trim() !== ''

/** What the undo of a lesson came to, from its error. */
export const undoProblem = (cause: unknown): LessonKey => (cause as { status?: number })?.status === 409 ? 'changed' : 'failed'
