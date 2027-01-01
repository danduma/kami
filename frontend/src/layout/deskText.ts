import type { Language } from '../i18n/languages.cjs'

// The words of the wide screen, kept with it like shellText and placeText.
const en = {
  allChats: 'All chats', madeIn: 'Made in {name}', comingUp: 'Coming up', openSidebar: 'Show sidebar', closeSidebar: 'Hide sidebar', search: 'Search or jump to', chats: 'Chats and topics', goTo: 'Go to', actions: 'Actions', askThis: 'Ask {name}: “{text}”',
  more: 'More',
  resizePanel: 'Resize side panel', openPanel: 'Show side panel', closePanel: 'Hide side panel', panel: 'Side panel', atWork: 'At work', closeTab: 'Close {name}', fullPage: 'Open as a page',
  askAbout: 'Ask {name}', changedNow: 'This document was just changed.', keepChange: 'Keep',
  activeTasks: 'Active tasks', review: 'Review', answer: 'Answer', signIn: 'Sign in', less: 'Show less', nothingRuns: 'Nothing is running right now.', nothingPlanned: 'Nothing is scheduled.', justDone: 'Just finished',
  oneNeeds: 'One thing needs you.', manyNeed: '{count} things need you.', oneRuns: 'One task is running.', manyRun: '{count} tasks are running.', wholeDay: 'All day', now: 'Now', moreToday: 'And {count} more', pickUp: 'Pick up again',
  signInFirst: 'Sign in to Kami first.', openInKami: 'Open in Kami', newSide: 'New side chat', sayWhere: 'Say that I am in {app}',
  quickWindow: 'Quick window', quickHelp: 'Opens a small window over any app, to say something to {name}.', pressKeys: 'Press the keys…', noKeys: 'No keys', turnOff: 'Turn off', standardKeys: 'Use {keys}', keysTaken: 'Another app uses {keys}. The keys stay as they were.', keysUnusable: 'Use a key together with ⌘, ⌃, ⌥, Ctrl or Alt.', keysFail: 'These keys do not work, because another app uses them.',
}
export type DeskKey = keyof typeof en
const copy: Record<Language, Record<DeskKey, string>> = {
  en,
  'zh-CN': {
    allChats: '所有会话', madeIn: '在{name}中制作', comingUp: '接下来', openSidebar: '显示侧边栏', closeSidebar: '隐藏侧边栏', search: '搜索或跳转', chats: '会话和话题', goTo: '前往', actions: '操作', askThis: '问{name}：“{text}”', more: '更多',
    resizePanel: '调整侧面板宽度', openPanel: '显示侧面板', closePanel: '隐藏侧面板', panel: '侧面板', atWork: '工作中', closeTab: '关闭{name}', fullPage: '以页面打开', askAbout: '问{name}',
    changedNow: '这份文档刚刚有改动。', keepChange: '保留', activeTasks: '进行中的任务', review: '查看', answer: '回答', signIn: '登录', less: '收起', nothingRuns: '现在没有任务在运行。',
    nothingPlanned: '没有安排任何事项。', justDone: '刚刚完成', oneNeeds: '有一件事需要你处理。', manyNeed: '有 {count} 件事需要你处理。', oneRuns: '有一个任务正在运行。', manyRun: '有 {count} 个任务正在运行。', wholeDay: '全天',
    now: '现在', moreToday: '还有 {count} 项', pickUp: '继续', signInFirst: '请先登录 Kami。', openInKami: '在 Kami 中打开', newSide: '新建其他会话', sayWhere: '告诉 Kami 我正在用 {app}', quickWindow: '快速窗口', quickHelp: '在任何应用上方打开一个小窗口，跟{name}说句话。',
    pressKeys: '请按下快捷键…', noKeys: '无快捷键', turnOff: '关闭', standardKeys: '使用 {keys}', keysTaken: '{keys} 已被其他应用占用，快捷键保持不变。', keysUnusable: '请与 ⌘、⌃、⌥、Ctrl 或 Alt 一起按。', keysFail: '这个快捷键不起作用，因为它已被其他应用占用。',
  },
  'zh-TW': {
    allChats: '所有對話', madeIn: '在{name}中製作', comingUp: '接下來', openSidebar: '顯示側邊欄', closeSidebar: '隱藏側邊欄', search: '搜尋或前往', chats: '對話與話題', goTo: '前往', actions: '動作', askThis: '問{name}：「{text}」', more: '更多',
    resizePanel: '調整側面板寬度', openPanel: '顯示側面板', closePanel: '隱藏側面板', panel: '側面板', atWork: '工作中', closeTab: '關閉{name}', fullPage: '以頁面開啟', askAbout: '問{name}',
    changedNow: '這份文件剛剛有變更。', keepChange: '保留', activeTasks: '執行中的任務', review: '查看', answer: '回答', signIn: '登入', less: '收合', nothingRuns: '目前沒有任務在執行。',
    nothingPlanned: '沒有排定任何事項。', justDone: '剛剛完成', oneNeeds: '有一件事需要你處理。', manyNeed: '有 {count} 件事需要你處理。', oneRuns: '有一個任務正在執行。', manyRun: '有 {count} 個任務正在執行。', wholeDay: '整天',
    now: '現在', moreToday: '還有 {count} 項', pickUp: '繼續', signInFirst: '請先登入 Kami。', openInKami: '在 Kami 中開啟', newSide: '新增其他對話', sayWhere: '告訴 Kami 我正在用 {app}', quickWindow: '快速視窗', quickHelp: '在任何應用程式上方開啟小視窗，跟{name}說句話。',
    pressKeys: '請按下快速鍵…', noKeys: '無快速鍵', turnOff: '關閉', standardKeys: '使用 {keys}', keysTaken: '{keys} 已被其他應用程式使用，快速鍵維持不變。', keysUnusable: '請與 ⌘、⌃、⌥、Ctrl 或 Alt 一起按。', keysFail: '這個快速鍵沒有作用，因為已被其他應用程式使用。',
  },
  es: {
    allChats: 'Todos los chats', madeIn: 'Hecho en {name}', comingUp: 'Próximamente', openSidebar: 'Mostrar la barra lateral', closeSidebar: 'Ocultar la barra lateral', search: 'Buscar o ir a', chats: 'Chats y temas', goTo: 'Ir a', actions: 'Acciones', askThis: 'Preguntar a {name}: «{text}»', more: 'Más',
    resizePanel: 'Cambiar el ancho del panel lateral', openPanel: 'Mostrar el panel lateral', closePanel: 'Ocultar el panel lateral', panel: 'Panel lateral', atWork: 'En marcha', closeTab: 'Cerrar {name}', fullPage: 'Abrir como página', askAbout: 'Preguntar a {name}',
    changedNow: 'Este documento acaba de cambiar.', keepChange: 'Conservar', activeTasks: 'Tareas activas', review: 'Revisar', answer: 'Responder', signIn: 'Iniciar sesión', less: 'Mostrar menos', nothingRuns: 'Ahora mismo no hay nada en marcha.',
    nothingPlanned: 'No hay nada programado.', justDone: 'Recién terminado', oneNeeds: 'Una cosa te necesita.', manyNeed: '{count} cosas te necesitan.', oneRuns: 'Hay una tarea en marcha.', manyRun: 'Hay {count} tareas en marcha.', wholeDay: 'Todo el día',
    now: 'Ahora', moreToday: 'Y {count} más', pickUp: 'Retomar', signInFirst: 'Primero inicia sesión en Kami.', openInKami: 'Abrir en Kami', newSide: 'Nuevo chat aparte', sayWhere: 'Decir que estoy en {app}', quickWindow: 'Ventana rápida', quickHelp: 'Abre una ventana pequeña sobre cualquier app para decirle algo a {name}.',
    pressKeys: 'Pulsa las teclas…', noKeys: 'Sin teclas', turnOff: 'Desactivar', standardKeys: 'Usar {keys}', keysTaken: 'Otra app usa {keys}. Las teclas siguen como estaban.', keysUnusable: 'Usa una tecla junto con ⌘, ⌃, ⌥, Ctrl o Alt.', keysFail: 'Estas teclas no funcionan porque otra app las usa.',
  },
  'pt-BR': {
    allChats: 'Todas as conversas', madeIn: 'Feito em {name}', comingUp: 'A seguir', openSidebar: 'Mostrar a barra lateral', closeSidebar: 'Ocultar a barra lateral', search: 'Buscar ou ir para', chats: 'Conversas e tópicos', goTo: 'Ir para', actions: 'Ações', askThis: 'Perguntar a {name}: “{text}”', more: 'Mais',
    resizePanel: 'Ajustar a largura do painel lateral', openPanel: 'Mostrar o painel lateral', closePanel: 'Ocultar o painel lateral', panel: 'Painel lateral', atWork: 'Em andamento', closeTab: 'Fechar {name}', fullPage: 'Abrir como página', askAbout: 'Perguntar a {name}',
    changedNow: 'Este documento acabou de mudar.', keepChange: 'Manter', activeTasks: 'Tarefas ativas', review: 'Revisar', answer: 'Responder', signIn: 'Entrar', less: 'Mostrar menos', nothingRuns: 'Nada em execução no momento.',
    nothingPlanned: 'Nada agendado.', justDone: 'Acabou de terminar', oneNeeds: 'Uma coisa precisa de você.', manyNeed: '{count} coisas precisam de você.', oneRuns: 'Uma tarefa está em execução.', manyRun: '{count} tarefas estão em execução.', wholeDay: 'O dia todo',
    now: 'Agora', moreToday: 'E mais {count}', pickUp: 'Retomar', signInFirst: 'Primeiro, entre no Kami.', openInKami: 'Abrir no Kami', newSide: 'Nova conversa à parte', sayWhere: 'Dizer que estou no {app}', quickWindow: 'Janela rápida', quickHelp: 'Abre uma pequena janela sobre qualquer app para dizer algo a {name}.',
    pressKeys: 'Pressione as teclas…', noKeys: 'Sem teclas', turnOff: 'Desativar', standardKeys: 'Usar {keys}', keysTaken: 'Outro app usa {keys}. As teclas continuam como estavam.', keysUnusable: 'Use uma tecla junto com ⌘, ⌃, ⌥, Ctrl ou Alt.', keysFail: 'Estas teclas não funcionam porque outro app as usa.',
  },
  fr: {
    allChats: 'Toutes les discussions', madeIn: 'Créé dans {name}', comingUp: 'À venir', openSidebar: 'Afficher la barre latérale', closeSidebar: 'Masquer la barre latérale', search: 'Rechercher ou aller à', chats: 'Discussions et sujets', goTo: 'Aller à', actions: 'Actions', askThis: 'Demander à {name} : « {text} »', more: 'Plus',
    resizePanel: 'Ajuster la largeur du panneau latéral', openPanel: 'Afficher le panneau latéral', closePanel: 'Masquer le panneau latéral', panel: 'Panneau latéral', atWork: 'Au travail', closeTab: 'Fermer {name}', fullPage: 'Ouvrir en pleine page', askAbout: 'Demander à {name}',
    changedNow: 'Ce document vient d’être modifié.', keepChange: 'Garder', activeTasks: 'Tâches actives', review: 'Examiner', answer: 'Répondre', signIn: 'Se connecter', less: 'Afficher moins', nothingRuns: 'Rien n’est en cours pour le moment.',
    nothingPlanned: 'Rien n’est planifié.', justDone: 'Vient de se terminer', oneNeeds: 'Une chose a besoin de vous.', manyNeed: '{count} choses ont besoin de vous.', oneRuns: 'Une tâche est en cours.', manyRun: '{count} tâches sont en cours.', wholeDay: 'Toute la journée',
    now: 'Maintenant', moreToday: 'Et {count} de plus', pickUp: 'Reprendre', signInFirst: 'Connectez-vous d’abord à Kami.', openInKami: 'Ouvrir dans Kami', newSide: 'Nouvelle discussion à part', sayWhere: 'Dire que je suis dans {app}', quickWindow: 'Fenêtre rapide', quickHelp: 'Ouvre une petite fenêtre au-dessus de n’importe quelle app, pour dire quelque chose à {name}.',
    pressKeys: 'Appuyez sur les touches…', noKeys: 'Aucun raccourci', turnOff: 'Désactiver', standardKeys: 'Utiliser {keys}', keysTaken: 'Une autre app utilise {keys}. Le raccourci reste inchangé.', keysUnusable: 'Utilisez une touche avec ⌘, ⌃, ⌥, Ctrl ou Alt.', keysFail: 'Ce raccourci ne fonctionne pas, car une autre app l’utilise.',
  },
  de: {
    allChats: 'Alle Chats', madeIn: 'Entstanden in {name}', comingUp: 'Als Nächstes', openSidebar: 'Seitenleiste einblenden', closeSidebar: 'Seitenleiste ausblenden', search: 'Suchen oder springen zu', chats: 'Chats und Themen', goTo: 'Gehe zu', actions: 'Aktionen', askThis: '{name} fragen: „{text}“', more: 'Mehr',
    resizePanel: 'Breite des Seitenbereichs ändern', openPanel: 'Seitenbereich einblenden', closePanel: 'Seitenbereich ausblenden', panel: 'Seitenbereich', atWork: 'Bei der Arbeit', closeTab: '{name} schließen', fullPage: 'Als Seite öffnen', askAbout: '{name} fragen',
    changedNow: 'Dieses Dokument wurde gerade geändert.', keepChange: 'Behalten', activeTasks: 'Aktive Aufgaben', review: 'Prüfen', answer: 'Antworten', signIn: 'Anmelden', less: 'Weniger anzeigen', nothingRuns: 'Gerade läuft nichts.',
    nothingPlanned: 'Nichts ist geplant.', justDone: 'Gerade fertig', oneNeeds: 'Eine Sache braucht dich.', manyNeed: '{count} Dinge brauchen dich.', oneRuns: 'Eine Aufgabe läuft.', manyRun: '{count} Aufgaben laufen.', wholeDay: 'Ganztägig',
    now: 'Jetzt', moreToday: 'Und {count} weitere', pickUp: 'Weitermachen', signInFirst: 'Melde dich zuerst bei Kami an.', openInKami: 'In Kami öffnen', newSide: 'Neuer Nebenchat', sayWhere: 'Sagen, dass ich in {app} bin', quickWindow: 'Schnellfenster', quickHelp: 'Öffnet ein kleines Fenster über jeder App, um {name} etwas zu sagen.',
    pressKeys: 'Tasten drücken …', noKeys: 'Keine Tasten', turnOff: 'Ausschalten', standardKeys: '{keys} verwenden', keysTaken: 'Eine andere App verwendet {keys}. Die Tasten bleiben, wie sie waren.', keysUnusable: 'Nimm eine Taste zusammen mit ⌘, ⌃, ⌥, Strg oder Alt.', keysFail: 'Diese Tasten funktionieren nicht, weil eine andere App sie verwendet.',
  },
  ja: {
    allChats: 'すべてのチャット', madeIn: '{name}で作ったもの', comingUp: 'これから', openSidebar: 'サイドバーを表示', closeSidebar: 'サイドバーを隠す', search: '検索または移動', chats: 'チャットとトピック', goTo: '移動', actions: '操作', askThis: '{name}に聞く：「{text}」', more: 'その他',
    resizePanel: 'サイドパネルの幅を変更', openPanel: 'サイドパネルを表示', closePanel: 'サイドパネルを隠す', panel: 'サイドパネル', atWork: '作業中', closeTab: '{name}を閉じる', fullPage: 'ページとして開く', askAbout: '{name}に聞く',
    changedNow: 'このドキュメントはたった今変更されました。', keepChange: '残す', activeTasks: 'アクティブなタスク', review: '確認', answer: '回答', signIn: 'サインイン', less: '表示を減らす', nothingRuns: '現在実行中のものはありません。',
    nothingPlanned: '予定はありません。', justDone: '完了したばかり', oneNeeds: 'あなたの対応が必要なことが 1 件あります。', manyNeed: 'あなたの対応が必要なことが {count} 件あります。', oneRuns: '1 件のタスクが実行中です。', manyRun: '{count} 件のタスクが実行中です。', wholeDay: '終日',
    now: '今', moreToday: 'ほか {count} 件', pickUp: '再開', signInFirst: '先に Kami にサインインしてください。', openInKami: 'Kami で開く', newSide: '新しいサイドチャット', sayWhere: '{app} を使っていることを伝える', quickWindow: 'クイックウィンドウ', quickHelp: 'どのアプリの上にも小さなウィンドウを開き、{name}に話しかけられます。',
    pressKeys: 'キーを押してください…', noKeys: 'キーなし', turnOff: 'オフにする', standardKeys: '{keys} を使う', keysTaken: '{keys} は別のアプリが使用しています。キーは変更されていません。', keysUnusable: '⌘、⌃、⌥、Ctrl、Alt のいずれかと一緒に押してください。', keysFail: '別のアプリが使用しているため、このキーは機能しません。',
  },
  ko: {
    allChats: '모든 채팅', madeIn: '{name}에서 만든 것', comingUp: '예정', openSidebar: '사이드바 표시', closeSidebar: '사이드바 숨기기', search: '검색 또는 이동', chats: '채팅 및 주제', goTo: '이동', actions: '작업', askThis: '{name}에게 묻기: “{text}”', more: '더 보기',
    resizePanel: '측면 패널 너비 조정', openPanel: '측면 패널 표시', closePanel: '측면 패널 숨기기', panel: '측면 패널', atWork: '작업 중', closeTab: '{name} 닫기', fullPage: '페이지로 열기', askAbout: '{name}에게 묻기',
    changedNow: '이 문서가 방금 변경되었습니다.', keepChange: '유지', activeTasks: '활성 작업', review: '검토', answer: '답변', signIn: '로그인', less: '간단히 보기', nothingRuns: '지금 실행 중인 작업이 없습니다.',
    nothingPlanned: '예약된 것이 없습니다.', justDone: '방금 완료됨', oneNeeds: '확인이 필요한 일이 하나 있습니다.', manyNeed: '확인이 필요한 일이 {count}개 있습니다.', oneRuns: '작업 하나가 실행 중입니다.', manyRun: '작업 {count}개가 실행 중입니다.', wholeDay: '하루 종일',
    now: '지금', moreToday: '그 외 {count}개', pickUp: '다시 시작', signInFirst: '먼저 Kami에 로그인하세요.', openInKami: 'Kami에서 열기', newSide: '새 별도 채팅', sayWhere: '{app} 사용 중이라고 알리기', quickWindow: '빠른 창', quickHelp: '어떤 앱 위에서든 작은 창을 열어 {name}에게 말할 수 있습니다.',
    pressKeys: '키를 누르세요…', noKeys: '키 없음', turnOff: '끄기', standardKeys: '{keys} 사용', keysTaken: '다른 앱이 {keys}을(를) 사용합니다. 키는 그대로입니다.', keysUnusable: '⌘, ⌃, ⌥, Ctrl 또는 Alt와 함께 누르세요.', keysFail: '다른 앱이 사용 중이어서 이 키가 작동하지 않습니다.',
  },
}
export function deskText(language: Language | string, key: DeskKey, values: Record<string, string | number> = {}) {
  return ((copy[language as Language] ?? en)[key]).replace(/\{(\w+)\}/g, (found, name) => String(values[name] ?? found))
}
