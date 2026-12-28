// The colour of the owner's own messages, and of links and marks. It has the names of Kami's colours,
// and every one is made to be read on: words on the bubble, and the accent on the page or below its words.
import type { Language } from '../i18n/languages.cjs'
import type { ColourId } from './bits.ts'

/** Empty is the standard one of the app. */
export type Accent = ColourId | ''
export type AccentPaint = { accent: string; bubble: string; soft: string }
export const ACCENTS: Record<ColourId, Record<'light' | 'dark', AccentPaint>> = {
  amethyst: { light: { accent: '#7d49b8', bubble: '#eadefd', soft: '#f2ebfd' }, dark: { accent: '#cdabfe', bubble: '#583e7a', soft: '#2f263c' } },
  coral: { light: { accent: '#b63421', bubble: '#fedcd5', soft: '#fde9e6' }, dark: { accent: '#fda291', bubble: '#7a3529', soft: '#3d241f' } },
  tangerine: { light: { accent: '#985703', bubble: '#fedec2', soft: '#feebda' }, dark: { accent: '#f5ac68', bubble: '#713f00', soft: '#3a2716' } },
  butter: { light: { accent: '#836401', bubble: '#f4e3bb', soft: '#f7eed8' }, dark: { accent: '#dfb95c', bubble: '#614904', soft: '#342a13' } },
  lime: { light: { accent: '#5d7300', bubble: '#deebc3', soft: '#ebf2dc' }, dark: { accent: '#b1ca6f', bubble: '#445503', soft: '#282f17' } },
  mint: { light: { accent: '#067c56', bubble: '#c5f1da', soft: '#def5e9' }, dark: { accent: '#6fd6a8', bubble: '#025c3e', soft: '#173126' } },
  teal: { light: { accent: '#01787c', bubble: '#c0eff1', soft: '#dbf4f5' }, dark: { accent: '#5ed2d7', bubble: '#01595c', soft: '#143132' } },
  sky: { light: { accent: '#006bbb', bubble: '#d3e7fd', soft: '#e4f0fd' }, dark: { accent: '#8cc3fd', bubble: '#1d4f80', soft: '#1c2d3e' } },
  iris: { light: { accent: '#6e4fc1', bubble: '#e4e0fd', soft: '#eeecfd' }, dark: { accent: '#bfb1fe', bubble: '#4f417f', soft: '#2c283e' } },
  orchid: { light: { accent: '#973d9d', bubble: '#f8d9f9', soft: '#f9e8fa' }, dark: { accent: '#e5a2e8', bubble: '#68386a', soft: '#362436' } },
  rose: { light: { accent: '#b13064', bubble: '#fed9e3', soft: '#ffe8ed' }, dark: { accent: '#fd9cba', bubble: '#77324a', soft: '#3c232a' } },
  stone: { light: { accent: '#70685b', bubble: '#e7e4df', soft: '#f0eeeb' }, dark: { accent: '#c4bdb3', bubble: '#514c45', soft: '#2d2b28' } },
}
/** What an account or a device kept. A colour that this version does not know gives the standard one. */
export const accentOf = (saved: unknown): Accent => typeof saved === 'string' && Object.hasOwn(ACCENTS, saved) ? saved as ColourId : ''

// Kept here, like agents/review, so the shared dictionaries stay as they are.
export type AccentKey = 'title' | 'standard' | 'sample' | 'covers'
const copy: Record<Language, Record<AccentKey, string>> = {
  en: { title: 'Accent color', standard: 'Standard', sample: 'Your messages look like this.', covers: 'For your messages, links and marks, on all your devices.' },
  'zh-CN': { title: '强调色', standard: '标准', sample: '你的消息会是这个样子。', covers: '用于你的消息、链接和标记，在你的所有设备上都一样。' },
  'zh-TW': { title: '強調色', standard: '標準', sample: '你的訊息會是這個樣子。', covers: '用於你的訊息、連結和標記，在你的所有裝置上都一樣。' },
  es: { title: 'Color de acento', standard: 'Estándar', sample: 'Así se ven tus mensajes.', covers: 'Para tus mensajes, enlaces y marcas, en todos tus dispositivos.' },
  ja: { title: 'アクセントカラー', standard: '標準', sample: 'あなたのメッセージはこう表示されます。', covers: 'あなたのメッセージ、リンク、印に使われ、すべてのデバイスで同じです。' },
  'pt-BR': { title: 'Cor de destaque', standard: 'Padrão', sample: 'Suas mensagens ficam assim.', covers: 'Para suas mensagens, links e marcas, em todos os seus dispositivos.' },
  fr: { title: 'Couleur d’accent', standard: 'Standard', sample: 'Vos messages ressemblent à ceci.', covers: 'Pour vos messages, liens et repères, sur tous vos appareils.' },
  de: { title: 'Akzentfarbe', standard: 'Standard', sample: 'So sehen deine Nachrichten aus.', covers: 'Für deine Nachrichten, Links und Markierungen, auf allen deinen Geräten.' },
  ko: { title: '강조 색상', standard: '기본', sample: '내 메시지는 이렇게 보입니다.', covers: '내 메시지, 링크, 표시에 쓰이며 모든 기기에서 같습니다.' },
}
export const accentText = (language: Language | string, key: AccentKey) => (copy[language as Language] ?? copy.en)[key]
