import type { Language } from '../i18n/languages.cjs'

// Kept with the feature, so the shared dictionaries stay as they are.
const en = {
  title: 'Chat theme', standard: 'Standard', likeTopic: 'Like the topic', photo: 'Your photo', make: 'Create with Kami', colour: 'Color', own: 'Color of the theme',
  apply: 'Apply', topicToo: 'Also for the chats in this topic without a theme of their own.', remove: 'Delete', removeAsk: 'Delete “{name}”? Chats with it go back to the standard look.', cancel: 'Cancel',
  failed: 'The theme could not be saved. Try again.', badPicture: 'This picture cannot be used. Try another one.', ask: 'Make a theme for this chat: ', mine: 'My photo',
}
export type ThemeWord = keyof typeof en
const words: Record<Language, Record<ThemeWord, string>> = {
  en,
  'zh-CN': { title: '聊天主题', standard: '标准', likeTopic: '与话题相同', photo: '你的照片', make: '让 Kami 创作', colour: '颜色', own: '主题自带颜色', apply: '应用', topicToo: '也用于此话题中没有单独主题的聊天。', remove: '删除', removeAsk: '删除“{name}”？使用它的聊天会恢复标准外观。', cancel: '取消', failed: '无法保存主题，请重试。', badPicture: '无法使用这张图片，请换一张。', ask: '为这个聊天制作一个主题：', mine: '我的照片' },
  'zh-TW': { title: '聊天主題', standard: '標準', likeTopic: '與話題相同', photo: '你的照片', make: '讓 Kami 創作', colour: '顏色', own: '主題自帶顏色', apply: '套用', topicToo: '也用於此話題中沒有單獨主題的聊天。', remove: '刪除', removeAsk: '刪除「{name}」？使用它的聊天會恢復標準外觀。', cancel: '取消', failed: '無法儲存主題，請重試。', badPicture: '無法使用這張圖片，請換一張。', ask: '為這個聊天製作一個主題：', mine: '我的照片' },
  es: { title: 'Diseño del chat', standard: 'Estándar', likeTopic: 'Como el tema', photo: 'Tu foto', make: 'Crear con Kami', colour: 'Color', own: 'Color del diseño', apply: 'Aplicar', topicToo: 'También para los chats de este tema que no tengan un diseño propio.', remove: 'Eliminar', removeAsk: '¿Eliminar «{name}»? Los chats que lo usan vuelven al aspecto estándar.', cancel: 'Cancelar', failed: 'No se pudo guardar el diseño. Inténtalo de nuevo.', badPicture: 'Esta imagen no se puede usar. Prueba con otra.', ask: 'Crea un diseño para este chat: ', mine: 'Mi foto' },
  ja: { title: 'チャットのテーマ', standard: '標準', likeTopic: 'トピックと同じ', photo: '自分の写真', make: 'Kami と作る', colour: '色', own: 'テーマの色', apply: '適用', topicToo: 'このトピックで独自のテーマがないチャットにも適用されます。', remove: '削除', removeAsk: '「{name}」を削除しますか？使っているチャットは標準の見た目に戻ります。', cancel: 'キャンセル', failed: 'テーマを保存できませんでした。もう一度お試しください。', badPicture: 'この画像は使えません。別の画像をお試しください。', ask: 'このチャットのテーマを作って：', mine: '自分の写真' },
  'pt-BR': { title: 'Tema da conversa', standard: 'Padrão', likeTopic: 'Como o tópico', photo: 'Sua foto', make: 'Criar com Kami', colour: 'Cor', own: 'Cor do tema', apply: 'Aplicar', topicToo: 'Também para as conversas deste tópico sem um tema próprio.', remove: 'Excluir', removeAsk: 'Excluir “{name}”? As conversas que o usam voltam à aparência padrão.', cancel: 'Cancelar', failed: 'Não foi possível salvar o tema. Tente de novo.', badPicture: 'Esta imagem não pode ser usada. Tente outra.', ask: 'Crie um tema para esta conversa: ', mine: 'Minha foto' },
  fr: { title: 'Thème du chat', standard: 'Standard', likeTopic: 'Comme le sujet', photo: 'Votre photo', make: 'Créer avec Kami', colour: 'Couleur', own: 'Couleur du thème', apply: 'Appliquer', topicToo: 'Aussi pour les chats de ce sujet sans thème propre.', remove: 'Supprimer', removeAsk: 'Supprimer « {name} » ? Les chats qui l’utilisent retrouvent l’apparence standard.', cancel: 'Annuler', failed: 'Le thème n’a pas pu être enregistré. Réessayez.', badPicture: 'Cette image ne peut pas être utilisée. Essayez-en une autre.', ask: 'Crée un thème pour ce chat : ', mine: 'Ma photo' },
  de: { title: 'Chat-Design', standard: 'Standard', likeTopic: 'Wie das Thema', photo: 'Eigenes Foto', make: 'Mit Kami erstellen', colour: 'Farbe', own: 'Farbe des Designs', apply: 'Übernehmen', topicToo: 'Gilt auch für die Chats in diesem Thema ohne eigenes Design.', remove: 'Löschen', removeAsk: '„{name}“ löschen? Chats damit bekommen wieder das Standard-Aussehen.', cancel: 'Abbrechen', failed: 'Das Design konnte nicht gespeichert werden. Versuche es noch einmal.', badPicture: 'Dieses Bild lässt sich nicht verwenden. Versuche ein anderes.', ask: 'Mach ein Design für diesen Chat: ', mine: 'Mein Foto' },
  ko: { title: '채팅 테마', standard: '기본', likeTopic: '주제와 같게', photo: '내 사진 고르기', make: 'Kami와 만들기', colour: '색상', own: '테마 색상', apply: '적용', topicToo: '이 주제에서 자체 테마가 없는 채팅에도 적용됩니다.', remove: '삭제', removeAsk: '“{name}”을(를) 삭제할까요? 사용 중인 채팅은 기본 모양으로 돌아갑니다.', cancel: '취소', failed: '테마를 저장하지 못했습니다. 다시 시도하세요.', badPicture: '이 이미지는 사용할 수 없습니다. 다른 이미지를 시도하세요.', ask: '이 채팅의 테마를 만들어 줘: ', mine: '내 사진' },
}
export const themeText = (language: Language, word: ThemeWord, name = '') => words[language][word].replace('{name}', () => name)

const order = ['zh-CN', 'zh-TW', 'es', 'ja', 'pt-BR', 'fr', 'de', 'ko'] as const
/** The themes that come with Kami. The others have the name that the owner gave them. */
const names: Record<string, string> = {
  work: '工作|工作|Trabajo|仕事|Trabalho|Travail|Arbeit|업무', travel: '旅行|旅行|Viajes|旅行|Viagens|Voyage|Reisen|여행', health: '健康|健康|Salud|健康|Saúde|Santé|Gesundheit|건강',
  home: '家居|居家|Hogar|家|Casa|Maison|Zuhause|집', family: '家庭|家庭|Familia|家族|Família|Famille|Familie|가족', money: '财务|財務|Dinero|お金|Dinheiro|Argent|Geld|돈',
  food: '美食|美食|Comida|食べ物|Comida|Cuisine|Essen|음식', learning: '学习|學習|Estudios|学び|Estudos|Études|Lernen|공부', development: '开发|開發|Desarrollo|開発|Desenvolvimento|Développement|Entwicklung|개발',
  music: '音乐|音樂|Música|音楽|Música|Musique|Musik|음악', garden: '花园|花園|Jardín|庭|Jardim|Jardin|Garten|정원', celebration: '庆祝|慶祝|Celebración|お祝い|Festa|Fête|Feier|축하',
  hills: '山丘|山丘|Colinas|丘|Colinas|Collines|Hügel|언덕', mountains: '山峰|山峰|Montañas|山|Montanhas|Montagnes|Berge|산', dunes: '沙丘|沙丘|Dunas|砂丘|Dunas|Dunes|Dünen|사구', sea: '大海|大海|Mar|海|Mar|Mer|Meer|바다',
}
export function themeName(language: Language, theme: { slug: string; name: string; own?: boolean }) {
  const at = order.indexOf(language as typeof order[number])
  return !theme.own && at >= 0 && names[theme.slug]?.split('|')[at] || theme.name
}
