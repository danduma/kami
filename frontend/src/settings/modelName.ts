const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
const words = (text = '') => text.split('-').filter(Boolean).map(upper)
/** What follows a GPT version without being the name of a family. */
const variants = new Set(['mini', 'nano', 'pro', 'codex', 'chat', 'turbo', 'max', 'latest', 'preview', 'audio', 'realtime', 'search', 'instruct', 'image'])

/** What people call a model: "Astra 6.3" for gpt-6.3-astra. An id it does not know stays as it is. */
export function modelName(id: string): string {
  const bare = id.slice(id.lastIndexOf('/') + 1).replace(/-(20\d{6}|20\d\d-\d\d-\d\d)$/, '')
  let match = /^gpt-(\d+(?:\.\d+)?o?)((?:-[a-z]+)*)$/i.exec(bare)
  if (match) {
    const [first, ...rest] = words(match[2])
    if (first && !variants.has(first.toLowerCase())) return [first, match[1], ...rest].join(' ')
    return ['GPT-' + match[1], first, ...rest].filter(Boolean).join(' ')
  }
  match = /^claude-([a-z]+)-(\d+)(?:[-.](\d{1,2}))?((?:-[a-z]+)*)$/i.exec(bare)
  if (match) return [upper(match[1]), [match[2], match[3]].filter(Boolean).join('.'), ...words(match[4])].join(' ')
  match = /^claude-(\d+)(?:[-.](\d{1,2}))?-([a-z]+)((?:-[a-z]+)*)$/i.exec(bare)
  if (match) return [upper(match[3]), [match[1], match[2]].filter(Boolean).join('.'), ...words(match[4])].join(' ')
  match = /^gemini-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/i.exec(bare)
  if (match) return ['Gemini', match[1], ...words(match[2])].join(' ')
  return id
}

/** Names for one list of models. Models that would read the same, such as two dated versions, keep their ids. */
export function namedModels(models: readonly { id: string; name?: string }[]) {
  const named = models.map(model => ({ id: model.id, name: modelName(model.name || model.id) }))
  return named.map(model => named.filter(other => other.name === model.name).length > 1 ? { id: model.id, name: model.id } : model)
}
