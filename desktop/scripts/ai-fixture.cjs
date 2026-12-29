// Plays the Host's side of adding an AI: ChatGPT, the coding agents' accounts, API keys and local models.
// Nothing is installed and nobody signs in anywhere.
function aiFixture() {
  const endpoints = {}, accounts = [], attempts = {}, keys = []
  let defaultEndpointId = '', ids = 0, revision = 0, oauth, tell = () => {}, programs = []
  const agents = () => ({ bootId: 'boot', revision: ++revision, clis: ['codex', 'claude', 'agy', 'opencode'].map(id => ({ id, name: id, installing: false, channels: true })), accounts })
  const view = attempt => { tell(attempt.state === 'done' ? 'agent.signin.completed' : 'agent.signin.started', attempt); return attempt }
  /** Moves the sign-in of an account on, as the Host does by itself. */
  function advance(cli, patch, login) {
    const account = accounts.find(item => item.account.cli === cli && item.signIn && !['done', 'failed'].includes(item.signIn.state))
    Object.assign(account.signIn, patch)
    if (patch.state === 'done') { account.signedIn = true; account.account.login = login ?? {} }
    view(account.signIn)
  }
  function answer(method, path, input) {
    if (path === '/v1/settings/models') return [200, { defaultEndpointId, endpoints }]
    if (path === '/v1/settings/models/local') return [200, { programs }]
    if (path === '/v1/settings/models/look') { keys.push(input); return input.apiKey === 'wrong' ? [422, { error: 'model_key_refused' }] : [200, { models: [{ id: 'writer-2', name: 'Writer 2' }, { id: 'writer-1' }] }] }
    if (path === '/v1/settings/models/default') { defaultEndpointId = input.endpointId; return [200, { status: 'ready' }] }
    if (path === '/v1/settings/models/authorization') return [200, oauth ? [{ key: oauth.key, label: 'ChatGPT', methods: [], configured: false, inFlight: oauth.status === 'running', attemptId: oauth.id }] : []]
    if (path.startsWith('/v1/settings/models/authorization/')) {
      if (path.endsWith('/cancel')) oauth.status = 'cancelled'
      return [200, oauth]
    }
    const [, id, action] = /^\/v1\/settings\/models\/endpoints(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path) ?? []
    if (action === 'authorization') { oauth = { id: 'oauth-1', key: id, method: 'chatgpt', label: 'ChatGPT', status: 'running', notices: [{ message: 'Open this page to sign in.', url: 'https://auth.example/device', code: 'ABCD-1234' }], prompts: [] }; return [202, oauth] }
    if (action === 'available-models') return [200, { models: [{ slug: 'big', display_name: 'Big' }, { slug: 'small', display_name: 'Small' }] }]
    if (path.startsWith('/v1/settings/models/endpoints')) {
      const { apiKey, ...endpoint } = input, key = id ?? 'endpoint-' + ++ids
      endpoints[key] = { models: [], ...endpoints[key], ...endpoint, ...(apiKey && { hasApiKey: true }), ...(endpoint.authType === 'oauth' && { connectionStatus: endpoints[key]?.connectionStatus ?? 'not_connected' }) }
      if (!id && Object.keys(endpoints).length === 1 && apiKey) defaultEndpointId = key
      return [id ? 200 : 201, { status: 'ready', endpointId: id ? '' : key }]
    }
    if (path === '/v1/agents') return [200, agents()]
    if (path === '/v1/agents/tasks') return [200, { bootId: 'boot', revision: ++revision, tasks: [] }]
    if (path === '/v1/agents/routes') return [200, { default: { engine: 'native' }, automatic: false, fixed: false, alternatives: [], preferences: {}, options: [] }]
    const again = /^\/v1\/agents\/accounts\/([^/]+)\/sign-in$/.exec(path)
    if (path === '/v1/agents/accounts' || again) {
      const account = again ? accounts.find(item => item.account.id === again[1]) : { account: { id: 'account-' + ++ids, cli: input.cli, name: input.name || input.cli, enabled: true, source: 'signed-in' }, signedIn: false, quota: { known: false, blocked: false }, models: [] }
      if (!again) accounts.push(account)
      account.asked = input
      account.signIn = attempts['attempt-' + ++ids] = { id: 'attempt-' + ids, cli: account.account.cli, accountId: account.account.id, state: 'installing', needsCode: false, askedAt: new Date().toISOString() }
      return [201, view(account.signIn)]
    }
    const attempt = /^\/v1\/agents\/sign-ins\/([^/]+)$/.exec(path)
    if (attempt && method === 'DELETE') {
      const at = accounts.findIndex(item => item.signIn?.id === attempt[1])
      accounts.splice(at, 1); return [204]
    }
  }
  return { answer, advance, accounts, endpoints, keys, get defaultEndpointId() { return defaultEndpointId }, set tell(value) { tell = value }, set programs(value) { programs = value },
    finishChatGPT() { oauth.status = 'authorized'; Object.assign(endpoints[oauth.key], { connectionStatus: 'connected', accountLabel: 'maya@tintaprint.example · 1234' }) } }
}
module.exports = { aiFixture }
