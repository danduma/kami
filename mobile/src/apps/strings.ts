import type { Language } from '../../../frontend/src/i18n/languages.cjs'
const messages = {
  en: {
    changePlaceholder: "What would you like to change?",
    sendChange: "Send request",
    changeSent: "Request sent",
    changeFailed: "Could not send. Try again.",
    downloading: 'Downloading app…',
  },
  'zh-CN': {
    changePlaceholder: "你想修改什么？",
    sendChange: "发送请求",
    changeSent: "请求已发送",
    changeFailed: "发送失败，请重试。",
    downloading: '正在下载应用…',
  },
  'zh-TW': {
    changePlaceholder: "你想修改什麼？",
    sendChange: "傳送請求",
    changeSent: "請求已傳送",
    changeFailed: "傳送失敗，請重試。",
    downloading: '正在下載應用程式…',
  },
  es: {
    changePlaceholder: "¿Qué quieres cambiar?",
    sendChange: "Enviar solicitud",
    changeSent: "Solicitud enviada",
    changeFailed: "No se pudo enviar. Inténtalo de nuevo.",
    downloading: 'Descargando app…',
  },
  ja: {
    changePlaceholder: "何を変更しますか？",
    sendChange: "リクエストを送信",
    changeSent: "送信しました",
    changeFailed: "送信できませんでした。もう一度お試しください。",
    downloading: 'アプリをダウンロード中…',
  },
  'pt-BR': {
    changePlaceholder: "O que você quer alterar?",
    sendChange: "Enviar pedido",
    changeSent: "Pedido enviado",
    changeFailed: "Não foi possível enviar. Tente novamente.",
    downloading: 'Baixando app…',
  },
  fr: {
    changePlaceholder: "Que voulez-vous modifier ?",
    sendChange: "Envoyer la demande",
    changeSent: "Demande envoyée",
    changeFailed: "Envoi impossible. Réessayez.",
    downloading: 'Téléchargement de l’app…',
  },
  de: {
    changePlaceholder: "Was möchtest du ändern?",
    sendChange: "Anfrage senden",
    changeSent: "Anfrage gesendet",
    changeFailed: "Senden fehlgeschlagen. Versuche es erneut.",
    downloading: 'App wird heruntergeladen…',
  },
  ko: {
    changePlaceholder: "무엇을 변경할까요?",
    sendChange: "요청 보내기",
    changeSent: "요청을 보냈어요",
    changeFailed: "보내지 못했어요. 다시 시도하세요.",
    downloading: '앱 다운로드 중…',
  },
} satisfies Record<Language, Record<string, string>>
export const appBuildText = (language: Language, key: keyof typeof messages.en) => messages[language][key]
