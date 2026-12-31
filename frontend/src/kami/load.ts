import type { Language } from '../i18n/languages.cjs'

type Amount = { used: number; total: number }
/** How busy the computer is that Kami runs on. `cpu` is a share from 0 to 1, and the amounts are bytes. */
export type ServerLoad = { state: 'ok' | 'busy' | 'full'; memory: Amount; disk?: Amount; cpu: number; cores: number; work: { kind: 'browser' | 'agent' | 'kami'; count: number; memory: number }[] }
export const loadPath = '/v1/host/load'
/** So often it is read while somebody looks at it. */
export const loadEvery = 5000

type Words = Record<'title' | 'memory' | 'cpu' | 'disk' | 'of' | 'ok' | 'busy' | 'full' | 'browserOne' | 'browserMany' | 'agentOne' | 'agentMany' | 'kami', string>
const copy: Record<Language, Words> = {
  en: { title: 'Server', memory: 'Memory', cpu: 'Processor', disk: 'Storage', of: '{used} of {total}', ok: 'Runs smoothly', busy: 'Busy. Answers may take a little longer.', full: 'Memory is full. Everything is slower until a task finishes.', browserOne: '1 browser', browserMany: '{count} browsers', agentOne: '1 agent', agentMany: '{count} agents', kami: 'Kami itself' },
  'zh-CN': { title: '服务器', memory: '内存', cpu: '处理器', disk: '存储空间', of: '{used} / {total}', ok: '运行顺畅', busy: '较忙，回复可能稍慢。', full: '内存已满。在有任务结束之前，一切都会变慢。', browserOne: '1 个浏览器', browserMany: '{count} 个浏览器', agentOne: '1 个智能体', agentMany: '{count} 个智能体', kami: 'Kami 本身' },
  'zh-TW': { title: '伺服器', memory: '記憶體', cpu: '處理器', disk: '儲存空間', of: '{used} / {total}', ok: '運作順暢', busy: '較忙，回覆可能稍慢。', full: '記憶體已滿。在有任務結束之前，一切都會變慢。', browserOne: '1 個瀏覽器', browserMany: '{count} 個瀏覽器', agentOne: '1 個代理', agentMany: '{count} 個代理', kami: 'Kami 本身' },
  es: { title: 'Servidor', memory: 'Memoria', cpu: 'Procesador', disk: 'Almacenamiento', of: '{used} de {total}', ok: 'Funciona con fluidez', busy: 'Ocupado. Las respuestas pueden tardar un poco más.', full: 'La memoria está llena. Todo irá más lento hasta que termine una tarea.', browserOne: '1 navegador', browserMany: '{count} navegadores', agentOne: '1 agente', agentMany: '{count} agentes', kami: 'Kami' },
  'pt-BR': { title: 'Servidor', memory: 'Memória', cpu: 'Processador', disk: 'Armazenamento', of: '{used} de {total}', ok: 'Funcionando bem', busy: 'Ocupado. As respostas podem demorar um pouco mais.', full: 'A memória está cheia. Tudo fica mais lento até uma tarefa terminar.', browserOne: '1 navegador', browserMany: '{count} navegadores', agentOne: '1 agente', agentMany: '{count} agentes', kami: 'Kami' },
  fr: { title: 'Serveur', memory: 'Mémoire', cpu: 'Processeur', disk: 'Stockage', of: '{used} sur {total}', ok: 'Tout est fluide', busy: 'Occupé. Les réponses peuvent prendre un peu plus de temps.', full: 'La mémoire est pleine. Tout est plus lent jusqu’à la fin d’une tâche.', browserOne: '1 navigateur', browserMany: '{count} navigateurs', agentOne: '1 agent', agentMany: '{count} agents', kami: 'Kami' },
  de: { title: 'Server', memory: 'Speicher', cpu: 'Prozessor', disk: 'Festplatte', of: '{used} von {total}', ok: 'Läuft flüssig', busy: 'Ausgelastet. Antworten können etwas länger dauern.', full: 'Der Speicher ist voll. Alles ist langsamer, bis eine Aufgabe fertig ist.', browserOne: '1 Browser', browserMany: '{count} Browser', agentOne: '1 Agent', agentMany: '{count} Agenten', kami: 'Kami selbst' },
  ja: { title: 'サーバー', memory: 'メモリ', cpu: 'プロセッサ', disk: 'ストレージ', of: '{used} / {total}', ok: '快適に動作しています', busy: '混み合っています。返事に少し時間がかかることがあります。', full: 'メモリがいっぱいです。タスクが終わるまで全体が遅くなります。', browserOne: 'ブラウザ 1 個', browserMany: 'ブラウザ {count} 個', agentOne: 'エージェント 1 個', agentMany: 'エージェント {count} 個', kami: 'Kami 本体' },
  ko: { title: '서버', memory: '메모리', cpu: '프로세서', disk: '저장 공간', of: '{used} / {total}', ok: '원활하게 작동 중', busy: '바쁩니다. 답변이 조금 늦을 수 있습니다.', full: '메모리가 가득 찼습니다. 작업이 끝날 때까지 모두 느려집니다.', browserOne: '브라우저 1개', browserMany: '브라우저 {count}개', agentOne: '에이전트 1개', agentMany: '에이전트 {count}개', kami: 'Kami 자체' },
}
const words = (language: Language | string) => copy[language as Language] ?? copy.en
export const loadTitle = (language: Language | string) => words(language).title
export const loadState = (language: Language | string, load: ServerLoad) => words(language)[load.state]

/** Memory and storage in GB, as computers are sold. */
const size = (bytes: number, language: string) => (bytes / 2 ** 30).toLocaleString(language, { maximumFractionDigits: bytes < 10 * 2 ** 30 ? 1 : 0 }) + '\u00a0GB'
/** `tight`: this is what it runs short of. */
export type LoadRow = { key: 'memory' | 'cpu' | 'disk'; label: string; share: number; text: string; tight: boolean }
export function loadRows(load: ServerLoad, language: Language | string): LoadRow[] {
  const own = words(language), amount = (key: 'memory' | 'disk', { used, total }: Amount, most: number): LoadRow => {
    const share = total > 0 ? Math.min(1, used / total) : 0
    return { key, label: own[key], share, text: own.of.replace('{used}', size(used, language)).replace('{total}', size(total, language)), tight: share >= most }
  }
  return [
    amount('memory', load.memory, .75),
    { key: 'cpu', label: own.cpu, share: load.cpu, text: Math.round(load.cpu * 100) + '%', tight: load.cpu >= .85 },
    ...load.disk ? [amount('disk', load.disk, .9)] : [],
  ]
}
/** What takes the memory, the most first. */
export function loadWork(load: ServerLoad, language: Language | string) {
  const own = words(language)
  return [...load.work].sort((a, b) => b.memory - a.memory).map(({ kind, count, memory }) => ({ kind, text: size(memory, language),
    label: kind === 'kami' ? own.kami : own[`${kind}${count === 1 ? 'One' : 'Many'}`].replace('{count}', String(count)) }))
}
