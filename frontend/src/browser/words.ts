import type { Language } from '../i18n/languages.cjs'
// Kept with the browser, like placeText, so the shared dictionaries stay as they are.
export type BrowserKey = 'take' | 'using' | 'back' | 'type' | 'keys' | 'ended' | 'failed' | 'erase'
const copy: Record<Language, Record<BrowserKey, string>> = {
  en: { take: 'Take over', using: 'You are using the browser. {name} waits.', back: 'Give back', type: 'Type on the page', keys: 'Keyboard', erase: 'Delete the last letter', ended: 'The browser is back with {name}. Take over again to go on.', failed: 'Could not take over the browser. Try again.' },
  'zh-CN': { take: '接管', using: '你正在使用浏览器。{name} 会等你。', back: '交还', type: '在页面上输入', keys: '键盘', erase: '删除上一个字符', ended: '浏览器已交还给 {name}。要继续，请再次接管。', failed: '无法接管浏览器。请重试。' },
  'zh-TW': { take: '接手', using: '你正在使用瀏覽器。{name} 會等你。', back: '交還', type: '在頁面上輸入', keys: '鍵盤', erase: '刪除上一個字元', ended: '瀏覽器已交還給 {name}。要繼續，請再次接手。', failed: '無法接手瀏覽器。請再試一次。' },
  es: { take: 'Tomar el control', using: 'Estás usando el navegador. {name} espera.', back: 'Devolver', type: 'Escribir en la página', keys: 'Teclado', erase: 'Borrar la última letra', ended: 'El navegador vuelve a ser de {name}. Toma el control de nuevo para seguir.', failed: 'No se pudo tomar el control del navegador. Inténtalo de nuevo.' },
  ja: { take: '操作を代わる', using: 'ブラウザーを操作中です。{name} は待っています。', back: '返す', type: 'ページに入力', keys: 'キーボード', erase: '最後の文字を削除', ended: 'ブラウザーは {name} に戻りました。続けるには、もう一度操作を代わってください。', failed: 'ブラウザーの操作を代われませんでした。もう一度お試しください。' },
  'pt-BR': { take: 'Assumir o controle', using: 'Você está usando o navegador. {name} espera.', back: 'Devolver', type: 'Digitar na página', keys: 'Teclado', erase: 'Apagar a última letra', ended: 'O navegador voltou para {name}. Assuma o controle de novo para continuar.', failed: 'Não foi possível assumir o controle do navegador. Tente de novo.' },
  fr: { take: 'Prendre la main', using: 'Vous utilisez le navigateur. {name} attend.', back: 'Rendre la main', type: 'Écrire dans la page', keys: 'Clavier', erase: 'Effacer la dernière lettre', ended: 'Le navigateur est revenu à {name}. Reprenez la main pour continuer.', failed: 'Impossible de prendre la main sur le navigateur. Réessayez.' },
  de: { take: 'Übernehmen', using: 'Sie benutzen den Browser. {name} wartet.', back: 'Zurückgeben', type: 'Auf der Seite schreiben', keys: 'Tastatur', erase: 'Letzten Buchstaben löschen', ended: 'Der Browser ist wieder bei {name}. Übernehmen Sie noch einmal, um weiterzumachen.', failed: 'Der Browser konnte nicht übernommen werden. Versuchen Sie es noch einmal.' },
  ko: { take: '직접 조작하기', using: '브라우저를 직접 사용하고 있어요. {name}이(가) 기다려요.', back: '돌려주기', type: '페이지에 입력', keys: '키보드', erase: '마지막 글자 지우기', ended: '브라우저가 {name}에게 돌아갔어요. 계속하려면 다시 조작하세요.', failed: '브라우저를 넘겨받지 못했어요. 다시 시도하세요.' },
}
export function browserText(language: Language | string, key: BrowserKey, name = '') { return (copy[language as Language] ?? copy.en)[key].replace('{name}', () => name) }
