const en = {
  connector: 'Connector', title: 'Secure credentials store', sub: 'Add custom connector', key: 'API key', add: 'Add',
  warning: 'Check the domain before connecting. This site receives your key and Kami can read its replies. Use a dedicated key with limited access.',
  note: 'Your key is encrypted outside chat. Kami asks before making changes. Disconnect anytime in Settings.',
  error: 'Could not connect. Check the key or try again.', removed: 'Disconnected', connected: 'Connected',
}

const translations: Record<string, typeof en> = {
  'zh-CN': {
    connector: '连接器', title: '安全凭据库', sub: '添加自定义连接器', key: 'API 密钥', add: '添加',
    warning: '请核对域名。此网站会收到密钥，Kami 可以读取返回的数据。仅使用权限受限的专用密钥。',
    note: '密钥加密保存，不进入聊天。Kami 会在更改前询问你。可随时在设置中断开连接。',
    error: '无法连接。请检查密钥或重试。', removed: '已断开', connected: '已连接',
  },
  'zh-TW': {
    connector: '連接器', title: '安全憑證庫', sub: '新增自訂連接器', key: 'API 金鑰', add: '新增',
    warning: '請核對網域。此網站會收到金鑰，Kami 可以讀取回傳的資料。僅使用權限受限的專用金鑰。',
    note: '金鑰會加密儲存，不會進入聊天。Kami 會在變更前詢問你。可隨時在設定中中斷連線。',
    error: '無法連線。請檢查金鑰或重試。', removed: '已中斷連線', connected: '已連線',
  },
  ja: {
    connector: 'コネクタ', title: '安全な認証情報ストア', sub: 'カスタムコネクタを追加', key: 'API キー', add: '追加',
    warning: 'ドメインを確認してください。このサイトにキーが送信され、Kami は応答を読み取れます。権限を制限した専用キーを使ってください。',
    note: 'キーはチャットの外で暗号化して保存されます。変更前に Kami が確認します。設定からいつでも接続を解除できます。',
    error: '接続できません。キーを確認して再試行してください。', removed: '接続解除済み', connected: '接続済み',
  },
  ko: {
    connector: '커넥터', title: '보안 인증 정보 저장소', sub: '사용자 지정 커넥터 추가', key: 'API 키', add: '추가',
    warning: '도메인을 확인하세요. 사이트에 키가 전송되며 Kami가 응답을 읽을 수 있습니다. 권한이 제한된 전용 키를 사용하세요.',
    note: '키는 채팅 외부에 암호화해 저장합니다. 변경 전에 Kami가 승인을 요청합니다. 설정에서 언제든 연결을 해제할 수 있습니다.',
    error: '연결할 수 없습니다. 키를 확인하고 다시 시도하세요.', removed: '연결 해제됨', connected: '연결됨',
  },
  es: {
    connector: 'Conector', title: 'Almacén seguro de credenciales', sub: 'Añadir conector personalizado', key: 'Clave de API', add: 'Añadir',
    warning: 'Comprueba el dominio. El sitio recibirá tu clave y Kami podrá leer sus respuestas. Usa una clave exclusiva con permisos limitados.',
    note: 'La clave se cifra fuera del chat. Kami pide permiso antes de hacer cambios. Puedes desconectar el sitio en Ajustes.',
    error: 'No se pudo conectar. Comprueba la clave e inténtalo de nuevo.', removed: 'Desconectado', connected: 'Conectado',
  },
  fr: {
    connector: 'Connecteur', title: 'Coffre sécurisé', sub: 'Ajouter un connecteur personnalisé', key: 'Clé API', add: 'Ajouter',
    warning: 'Vérifiez le domaine. Le site recevra votre clé et Kami pourra lire ses réponses. Utilisez une clé dédiée aux droits limités.',
    note: 'La clé est chiffrée hors du chat. Kami demande votre accord avant toute modification. Déconnectez le site dans les réglages à tout moment.',
    error: 'Connexion impossible. Vérifiez la clé et réessayez.', removed: 'Déconnecté', connected: 'Connecté',
  },
  de: {
    connector: 'Konnektor', title: 'Sicherer Zugangsspeicher', sub: 'Eigenen Konnektor hinzufügen', key: 'API-Schlüssel', add: 'Hinzufügen',
    warning: 'Prüfe die Domain. Die Website erhält deinen Schlüssel und Kami kann ihre Antworten lesen. Verwende einen eigenen Schlüssel mit begrenzten Rechten.',
    note: 'Der Schlüssel wird außerhalb des Chats verschlüsselt gespeichert. Kami fragt vor Änderungen nach. Du kannst die Verbindung in den Einstellungen trennen.',
    error: 'Verbindung fehlgeschlagen. Prüfe den Schlüssel und versuche es erneut.', removed: 'Getrennt', connected: 'Verbunden',
  },
  'pt-BR': {
    connector: 'Conector', title: 'Cofre de credenciais', sub: 'Adicionar conector personalizado', key: 'Chave de API', add: 'Adicionar',
    warning: 'Confira o domínio. O site receberá a chave e o Kami poderá ler as respostas. Use uma chave exclusiva com permissões limitadas.',
    note: 'A chave é criptografada fora do chat. O Kami pede permissão antes de fazer alterações. Desconecte o site quando quiser nas configurações.',
    error: 'Não foi possível conectar. Verifique a chave e tente de novo.', removed: 'Desconectado', connected: 'Conectado',
  },
}

export function websiteText(language: string) {
  return translations[language] ?? en
}
