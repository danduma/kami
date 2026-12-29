const api = 'https://api.mailchimp.com/3.0/'
async function* pages(path, name, size, kami, query = {}) {
  for (let offset = 0; ; offset += size) {
    const found = (await kami.json(api + path, { query: { ...query, count: String(size), offset: String(offset) } }))[name] ?? []
    yield found
    if (found.length < size) return
  }
}
const lists = async kami => { const all = []; for await (const page of pages('lists', 'lists', 100, kami, { fields: 'lists.id,lists.name' })) all.push(...page); return all }

const states = { save: 'idea', paused: 'planned', schedule: 'planned', sending: 'running', sent: 'done', canceled: 'done', canceling: 'running', archived: 'done' }

export default {
  async profile(_, kami) {
    const one = await kami.json(api)
    return { name: one.account_name, handle: one.email ?? one.account_name }
  },

  async list({ source }, kami) {
    if (source === 'campaigns') {
      for await (const page of pages('campaigns', 'campaigns', 100, kami, { sort_field: 'create_time', sort_dir: 'DESC' })) await kami.items(page.map(one => {
        const sent = one.send_time?.slice(0, 10) || undefined, report = one.report_summary
        return {
          id: 'campaigns/' + one.id, version: '1', title: one.settings.title || one.settings.subject_line || 'Campaign without a name', at: one.send_time || one.create_time, url: one.long_archive_url || 'https://admin.mailchimp.com/campaigns/', text: [one.settings.subject_line, one.settings.preview_text, one.recipients?.list_name].filter(Boolean).join('\n'),
          record: { collection: 'campaigns', value: {
            name: one.settings.title || one.settings.subject_line || 'Campaign without a name', state: states[one.status] ?? 'planned', channels: ['newsletter'], starts: sent, ends: one.status === 'sent' ? sent : undefined, message: one.settings.subject_line || undefined, audience: one.recipients?.segment_text?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || one.recipients?.list_name || undefined, link: one.long_archive_url || undefined,
            reached: one.emails_sent || undefined, answers: report?.subscriber_clicks, opened: report?.unique_opens,
          } },
        }
      }))
      return
    }
    // Somebody can be in several audiences, and is still one person.
    const people = new Map()
    for (const list of await lists(kami)) for await (const page of pages(`lists/${list.id}/members`, 'members', 1000, kami, { fields: 'members.id,members.email_address,members.full_name,members.status,members.merge_fields,members.tags,members.timestamp_opt,members.last_changed,members.language' })) for (const one of page) {
      const before = people.get(one.id)
      people.set(one.id, { ...before, ...one, full_name: one.full_name || before?.full_name, lists: [...before?.lists ?? [], list.name], said: { ...before?.said, [one.status]: one.timestamp_opt || one.last_changed }, named: [...before?.named ?? [], ...(one.tags ?? []).map(tag => tag.name)] })
    }
    const all = [...people.values()].map(one => {
      const news = one.said.subscribed ? 'yes' : one.said.unsubscribed ? 'no' : undefined, phone = one.merge_fields?.PHONE, where = one.merge_fields?.ADDRESS
      return {
        id: 'members/' + one.id, version: '1', title: one.full_name || one.email_address, at: one.last_changed, url: 'https://admin.mailchimp.com/audience/', text: [one.email_address, one.lists.join(', '), one.status].join('\n'),
        record: { collection: 'parties', value: {
          name: one.full_name || one.email_address, email: [one.email_address], phone: phone ? [phone] : undefined, language: one.language?.slice(0, 2) || undefined, tags: one.named.length ? [...new Set(one.named)] : undefined, news, newsAt: news && one.said[news === 'yes' ? 'subscribed' : 'unsubscribed'], newsHow: news && 'Mailchimp, ' + one.lists.join(', '),
          address: where && typeof where === 'object' ? { street: where.addr1, more: where.addr2, postcode: where.zip, city: where.city, region: where.state, country: where.country } : undefined, mailBounced: one.status === 'cleaned' || undefined,
        } },
      }
    })
    for (let at = 0; at < all.length; at += 500) await kami.items(all.slice(at, at + 500))
  },

  async act({ input }, kami) {
    const all = await lists(kami), wanted = input.list?.trim().toLowerCase(), fits = wanted ? all.filter(one => one.name.toLowerCase() === wanted) : all
    if (fits.length !== 1) throw new Error(`Name the audience: ${all.map(one => one.name).join(', ') || 'there is none'}`)
    kami.show('Audience', fits[0].name)
    const [first, ...rest] = (input.name ?? '').trim().split(/\s+/)
    const made = await kami.json(api + `lists/${fits[0].id}/members`, { method: 'POST', json: { email_address: input.email, status: 'pending', ...input.name && { merge_fields: { FNAME: first, LNAME: rest.join(' ') } } } })
    return { state: made.status, audience: fits[0].name }
  },
}
