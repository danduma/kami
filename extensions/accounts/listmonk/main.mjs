const api = values => values.site.replace(/\/+$/, '') + '/api/'
const data = async (kami, values, path, options) => (await kami.json(api(values) + path, options)).data
async function* pages(kami, values, path, query) {
  for (let page = 1; ; page++) {
    const { results = [], total = 0 } = await data(kami, values, path, { query: { ...query, page: String(page), per_page: '500' } }) ?? {}
    yield results
    if (!results.length || page * 500 >= total) return
  }
}
async function list(kami, values, name) {
  const all = []
  for await (const page of pages(kami, values, 'lists', { minimal: 'true' })) all.push(...page)
  const wanted = name?.trim().toLowerCase(), fits = wanted ? all.filter(one => one.name.toLowerCase() === wanted) : all
  if (fits.length !== 1) throw new Error(`Name the list: ${all.map(one => one.name).join(', ') || 'there is none'}`)
  return fits[0]
}
// What a new listmonk brings as an example.
const sample = one => /@example\.com$/.test(one.email ?? '') || one.tags?.includes('test-campaign')
const states = { draft: 'idea', scheduled: 'planned', running: 'running', paused: 'running', finished: 'done', cancelled: 'done' }

export default {
  async profile({ values }, kami) {
    await data(kami, values, 'lists', { query: { per_page: '1' } })
    return { name: 'listmonk', handle: values.site.replace(/^https?:\/\//, '') }
  },

  async list({ source, values }, kami) {
    if (source === 'campaigns') {
      for await (const page of pages(kami, values, 'campaigns', { no_body: 'true' })) await kami.items(page.filter(one => !sample(one)).map(one => ({
        id: 'campaigns/' + one.id, version: '1', title: one.name || one.subject, at: one.started_at || one.send_at || one.created_at, url: `${values.open || values.site}/admin/campaigns/${one.id}`, text: [one.subject, (one.lists ?? []).map(list => list.name).join(', ')].filter(Boolean).join('\n'),
        record: { collection: 'campaigns', value: {
          name: one.name || one.subject, state: states[one.status] ?? 'planned', channels: ['newsletter'], starts: (one.started_at || one.send_at)?.slice(0, 10), ends: one.status === 'finished' ? one.updated_at?.slice(0, 10) : undefined, message: one.subject || undefined, audience: (one.lists ?? []).map(list => list.name).join(', ') || undefined,
          reached: one.sent || undefined, opened: one.views || undefined, answers: one.clicks || undefined, tags: one.tags?.length ? one.tags : undefined,
        } },
      })))
      return
    }
    for await (const page of pages(kami, values, 'subscribers', { order_by: 'updated_at', order: 'DESC' })) await kami.items(page.filter(one => !sample(one)).map(one => {
      const on = (one.lists ?? []).filter(list => list.subscription_status !== 'unsubscribed'), left = (one.lists ?? []).some(list => list.subscription_status === 'unsubscribed')
      // Somebody who has not confirmed yet has neither agreed nor declined. A list with single opt-in asks nobody to.
      const news = one.status === 'blocklisted' ? 'no' : on.some(list => list.subscription_status === 'confirmed' || list.optin === 'single') ? 'yes' : left && !on.length ? 'no' : undefined
      const said = (one.lists ?? []).map(list => list.subscription_updated_at ?? list.updated_at).filter(Boolean).sort().at(-1) ?? one.updated_at
      return {
        id: 'subscribers/' + one.id, version: '1', title: one.name || one.email, at: one.updated_at, url: `${values.open || values.site}/admin/subscribers/${one.id}`, text: [one.email, (one.lists ?? []).map(list => list.name).join(', '), one.status].filter(Boolean).join('\n'),
        record: { collection: 'parties', value: { name: one.name || one.email, email: [one.email], news, newsAt: news && said, newsHow: news && ['listmonk', (one.lists ?? []).map(list => list.name).join(', ')].filter(Boolean).join(', ') } },
      }
    }))
  },

  async act({ action, input, values }, kami) {
    const to = await list(kami, values, input.list)
    kami.show('List', to.name)
    if (action === 'add') {
      const made = await data(kami, values, 'subscribers', { method: 'POST', json: { email: input.email, name: input.name || input.email.split('@')[0], status: 'enabled', lists: [to.id] } })
      return { added: made.email, list: to.name, asked: to.optin === 'double' }
    }
    const made = await data(kami, values, 'campaigns', { method: 'POST', json: { name: input.name || input.subject, subject: input.subject, lists: [to.id], type: 'regular', content_type: 'markdown', body: input.text } })
    return { draft: made.name, url: `${values.open || values.site}/admin/campaigns/${made.id}` }
  },
}
