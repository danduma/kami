import type { Language } from '../i18n/languages.cjs'

/** What waits for the owner in one part of their business, as Kami's own code counted it. */
export type Need = { what: 'cases' | 'bills' | 'late' | 'lines' | 'cash'; /** The ready app that shows it. */ app: string; count: number; /** The most urgent day. */ first?: string }

export const needsPath = '/v1/shared/company/commands/needs'
export const needsRequest = { method: 'POST', body: '{"input":{}}' } as const

type Words = Record<'title' | 'cash' | `${'cases' | 'bills' | 'late' | 'lines'}${'One' | 'Many'}`, string>
const copy: Record<Language, Words> = {
  en: { title: 'Your business', casesOne: 'A customer waits for an answer', casesMany: '{count} customers wait for an answer', billsOne: 'A bill is due by {day}', billsMany: '{count} bills, the first due {day}', lateOne: 'An invoice is late', lateMany: '{count} invoices are late', linesOne: 'A question about a bank line', linesMany: '{count} questions about bank lines', cash: 'Cash gets short in the week of {day}' },
  'zh-CN': { title: '你的生意', casesOne: '有一位客户在等回复', casesMany: '有 {count} 位客户在等回复', billsOne: '有一张账单 {day} 到期', billsMany: '{count} 张账单，最早 {day} 到期', lateOne: '有一张发票逾期未付', lateMany: '{count} 张发票逾期未付', linesOne: '有一条银行流水需要确认', linesMany: '{count} 条银行流水需要确认', cash: '{day} 那一周现金会紧张' },
  'zh-TW': { title: '你的生意', casesOne: '有一位客戶在等回覆', casesMany: '有 {count} 位客戶在等回覆', billsOne: '有一張帳單 {day} 到期', billsMany: '{count} 張帳單，最早 {day} 到期', lateOne: '有一張發票逾期未付', lateMany: '{count} 張發票逾期未付', linesOne: '有一筆銀行明細需要確認', linesMany: '{count} 筆銀行明細需要確認', cash: '{day} 那一週現金會吃緊' },
  es: { title: 'Tu negocio', casesOne: 'Un cliente espera respuesta', casesMany: '{count} clientes esperan respuesta', billsOne: 'Una factura por pagar vence el {day}', billsMany: '{count} facturas por pagar, la primera vence el {day}', lateOne: 'Una factura está sin cobrar', lateMany: '{count} facturas están sin cobrar', linesOne: 'Una duda sobre un movimiento del banco', linesMany: '{count} dudas sobre movimientos del banco', cash: 'Falta efectivo en la semana del {day}' },
  'pt-BR': { title: 'Seu negócio', casesOne: 'Um cliente espera resposta', casesMany: '{count} clientes esperam resposta', billsOne: 'Uma conta vence em {day}', billsMany: '{count} contas, a primeira vence em {day}', lateOne: 'Uma fatura está atrasada', lateMany: '{count} faturas estão atrasadas', linesOne: 'Uma dúvida sobre um lançamento do banco', linesMany: '{count} dúvidas sobre lançamentos do banco', cash: 'O caixa fica apertado na semana de {day}' },
  fr: { title: 'Votre entreprise', casesOne: 'Un client attend une réponse', casesMany: '{count} clients attendent une réponse', billsOne: 'Une facture à payer échoit le {day}', billsMany: '{count} factures à payer, la première le {day}', lateOne: 'Une facture est en retard', lateMany: '{count} factures sont en retard', linesOne: 'Une question sur une ligne bancaire', linesMany: '{count} questions sur des lignes bancaires', cash: 'La trésorerie sera juste la semaine du {day}' },
  de: { title: 'Ihr Unternehmen', casesOne: 'Ein Kunde wartet auf Antwort', casesMany: '{count} Kunden warten auf Antwort', billsOne: 'Eine Rechnung ist bis {day} zu zahlen', billsMany: '{count} Rechnungen zu zahlen, die erste bis {day}', lateOne: 'Eine Rechnung ist überfällig', lateMany: '{count} Rechnungen sind überfällig', linesOne: 'Eine Frage zu einer Buchung', linesMany: '{count} Fragen zu Buchungen', cash: 'In der Woche ab {day} wird das Geld knapp' },
  ja: { title: 'あなたのビジネス', casesOne: 'お客様 1 人が返信待ちです', casesMany: 'お客様 {count} 人が返信待ちです', billsOne: '{day} が期限の支払いが 1 件あります', billsMany: '支払いが {count} 件、最初の期限は {day} です', lateOne: '入金が遅れている請求書が 1 件あります', lateMany: '入金が遅れている請求書が {count} 件あります', linesOne: '確認が必要な入出金が 1 件あります', linesMany: '確認が必要な入出金が {count} 件あります', cash: '{day} の週に資金が不足しそうです' },
  ko: { title: '내 사업', casesOne: '고객 1명이 답변을 기다립니다', casesMany: '고객 {count}명이 답변을 기다립니다', billsOne: '{day}까지 낼 청구서가 1건 있습니다', billsMany: '낼 청구서 {count}건, 첫 기한은 {day}입니다', lateOne: '입금이 늦은 청구서가 1건 있습니다', lateMany: '입금이 늦은 청구서가 {count}건 있습니다', linesOne: '확인할 은행 거래가 1건 있습니다', linesMany: '확인할 은행 거래가 {count}건 있습니다', cash: '{day} 주에 현금이 부족해질 수 있습니다' },
}
const words = (language: Language | string) => copy[language as Language] ?? copy.en
export const needsTitle = (language: Language | string) => words(language).title
export function needText(language: Language | string, need: Need) {
  const day = need.first ? new Date(need.first + 'T12:00:00').toLocaleDateString(language, { day: 'numeric', month: 'short' }) : ''
  const key: keyof Words = need.what === 'cash' ? 'cash' : `${need.what}${need.count > 1 ? 'Many' : 'One'}` as const
  return words(language)[key].replace('{count}', String(need.count)).replace('{day}', day)
}
/** Without what this version has no words for. */
export const knownNeeds = (answer: { output?: { needs?: Need[] } }) => (answer.output?.needs ?? []).filter(need => ['cases', 'bills', 'late', 'lines', 'cash'].includes(need.what))
