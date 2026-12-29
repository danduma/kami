import { appPath, type AppRequest } from './bridge.ts'

/** What one app may use of another. */
export type AppLink = { app: string; appTitle: string; name: string; target: string; targetTitle: string; collections: string[]; write: boolean; on: boolean; gone?: boolean }
export type AppLinks = { uses: AppLink[]; usedBy: AppLink[] }

const linkPath = (link: AppLink) => appPath(link.app) + '/links/' + encodeURIComponent(link.name)
export const appLinks = (request: AppRequest, id: string): Promise<AppLinks> => request(appPath(id) + '/links')
export async function saveAppLink(request: AppRequest, link: AppLink) {
  await request(linkPath(link), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: link.on, write: link.write }) })
}
export async function removeAppLink(request: AppRequest, link: AppLink) { await request(linkPath(link), { method: 'DELETE' }) }

type Copy = { uses: string; usedBy: string; none: string; write: string; gone: string }
const copy: Record<string, Copy> = {
  en: { uses: 'Uses data of', usedBy: 'Its data is used by', none: 'Not connected with another app. Tell Kami if you want that.', write: 'Allow changes', gone: 'This app was deleted.' },
  'zh-CN': { uses: '使用以下应用的数据', usedBy: '数据被以下应用使用', none: '未与其他应用连接。需要时请告诉 Kami。', write: '允许更改', gone: '此应用已删除。' },
  'zh-TW': { uses: '使用以下應用程式的資料', usedBy: '資料由以下應用程式使用', none: '未與其他應用程式連結。需要時請告訴 Kami。', write: '允許變更', gone: '此應用程式已刪除。' },
  es: { uses: 'Usa datos de', usedBy: 'Usan sus datos', none: 'No está conectada con otra app. Díselo a Kami si lo quieres.', write: 'Permitir cambios', gone: 'Esta app se eliminó.' },
  ja: { uses: 'データを使用するアプリ', usedBy: 'このデータを使うアプリ', none: '他のアプリとは接続していません。必要なら Kami に伝えてください。', write: '変更を許可', gone: 'このアプリは削除されました。' },
  'pt-BR': { uses: 'Usa dados de', usedBy: 'Seus dados são usados por', none: 'Não está conectado a outro app. Diga ao Kami se quiser isso.', write: 'Permitir alterações', gone: 'Este app foi excluído.' },
  fr: { uses: 'Utilise les données de', usedBy: 'Ses données sont utilisées par', none: 'Aucun lien avec une autre app. Dites-le à Kami si vous le souhaitez.', write: 'Autoriser les modifications', gone: 'Cette app a été supprimée.' },
  de: { uses: 'Nutzt Daten von', usedBy: 'Ihre Daten nutzt', none: 'Nicht mit einer anderen App verbunden. Sag Kami, wenn du das möchtest.', write: 'Änderungen erlauben', gone: 'Diese App wurde gelöscht.' },
  ko: { uses: '데이터를 사용하는 앱', usedBy: '이 데이터를 사용하는 앱', none: '다른 앱과 연결되어 있지 않습니다. 원하면 Kami에게 말하세요.', write: '변경 허용', gone: '이 앱은 삭제되었습니다.' },
}
export const appLinksCopy = (language: string): Copy => copy[language] ?? copy.en
