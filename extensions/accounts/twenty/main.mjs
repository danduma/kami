const root = values => values.site.replace(/\/+$/, '') + '/rest/'
// What a new Twenty brings as an example, unless somebody has worked with it.
const sample = one => one.createdBy?.source === 'SYSTEM' && one.updatedBy?.source === 'SYSTEM'
async function* pages(kami, values, path, since) {
  for (let after; ;) {
    const answer = await kami.json(root(values) + path, { query: { limit: '60', depth: '0', ...since && { filter: `updatedAt[gte]:"${since}"` }, ...after && { starting_after: after } } })
    yield (answer.data[path] ?? []).filter(one => !sample(one))
    if (!answer.pageInfo?.hasNextPage || !answer.pageInfo.endCursor) return
    after = answer.pageInfo.endCursor
  }
}
const full = name => [name?.firstName, name?.lastName].filter(Boolean).join(' ').trim()
const several = list => { const all = [...new Set(list.map(one => one?.trim()).filter(Boolean))]; return all.length ? all : undefined }
const number = one => one?.primaryPhoneNumber || one?.number ? [one.primaryPhoneCallingCode ?? one.callingCode, one.primaryPhoneNumber ?? one.number].filter(Boolean).join(' ') : undefined
const phones = one => several([number(one), ...(one?.additionalPhones ?? []).map(number)])
const page = (values, kind, one) => `${(values.open || values.site.replace('//api.twenty.com', '//app.twenty.com')).replace(/\/+$/, '')}/object/${kind}/${one.id}`
const address = one => one?.addressStreet1 || one?.addressCity || one?.addressPostcode ? { street: one.addressStreet1 || undefined, more: one.addressStreet2 || undefined, postcode: one.addressPostcode || undefined, city: one.addressCity || undefined, region: one.addressState || undefined } : undefined
const stages = { NEW: 'new', SCREENING: 'talking', MEETING: 'talking', PROPOSAL: 'offer', CUSTOMER: 'won', WON: 'won', LOST: 'lost' }

export default {
  async profile({ values }, kami) {
    await kami.json(root(values) + 'companies', { query: { limit: '1', depth: '0' } })
    return { name: 'Twenty', handle: values.site.replace(/^https?:\/\//, '') }
  },

  async list({ source, values, since }, kami) {
    if (source === 'deals') {
      for await (const found of pages(kami, values, 'opportunities', since)) await kami.items(found.map(one => {
        // The owner can rename the stages, so an unknown one is still a deal that goes on.
        const stage = stages[one.stage] ?? (/LOST/.test(one.stage) ? 'lost' : /WON/.test(one.stage) ? 'won' : 'talking'), code = one.amount?.currencyCode, party = one.companyId ? 'company/' + one.companyId : one.pointOfContactId ? 'person/' + one.pointOfContactId : undefined
        return {
          id: 'deal/' + one.id, version: '1', title: one.name || 'Deal', at: one.updatedAt, url: page(values, 'opportunity', one), text: ['Deal in Twenty', one.stage].filter(Boolean).join('\n'),
          record: { collection: 'deals', value: { title: one.name || 'Deal', party, stage, worth: one.amount?.amountMicros != null && code ? kami.cents(Number(one.amount.amountMicros) / 1e6, code) : undefined, closes: one.closeDate?.slice(0, 10) } },
        }
      }))
      return
    }
    for await (const found of pages(kami, values, 'companies', since)) await kami.items(found.map(one => ({
      id: 'company/' + one.id, version: '1', title: one.name || one.domainName?.primaryLinkUrl || 'Company', at: one.updatedAt, url: page(values, 'company', one), text: ['Company in Twenty', one.domainName?.primaryLinkUrl, one.address?.addressCity].filter(Boolean).join('\n'),
      record: { collection: 'parties', value: { name: one.name || one.domainName?.primaryLinkUrl || 'Company', kind: 'firm', website: one.domainName?.primaryLinkUrl || undefined, address: address(one.address) } },
    })))
    for await (const found of pages(kami, values, 'people', since)) await kami.items(found.map(one => {
      const mails = several([one.emails?.primaryEmail, ...one.emails?.additionalEmails ?? []]), name = full(one.name) || mails?.[0] || 'Person'
      return {
        id: 'person/' + one.id, version: '1', title: name, at: one.updatedAt, url: page(values, 'person', one), text: ['Person in Twenty', one.jobTitle, ...mails ?? []].filter(Boolean).join('\n'),
        record: { collection: 'parties', value: { name, kind: 'person', email: mails, phone: phones(one.phones), jobTitle: one.jobTitle || undefined, firm: one.companyId ? 'company/' + one.companyId : undefined } },
      }
    }))
  },

  async act({ input, values }, kami) {
    let companyId
    if (input.company) {
      const wanted = input.company.trim().toLowerCase(), found = []
      for await (const list of pages(kami, values, 'companies')) found.push(...list.filter(one => one.name?.trim().toLowerCase() === wanted))
      if (found.length > 1) throw new Error(`Twenty has ${found.length} companies named "${input.company}"`)
      kami.show('In Twenty', found.length ? found[0].name : 'A new company')
      companyId = found[0]?.id ?? Object.values((await kami.json(root(values) + 'companies', { method: 'POST', json: { name: input.company.trim() } })).data)[0].id
    }
    const [firstName, ...rest] = input.name.trim().split(/\s+/), code = /^(\+\d{1,3})\s+(.+)$/.exec(input.phone?.trim() ?? '')
    const made = Object.values((await kami.json(root(values) + 'people', { method: 'POST', json: {
      name: { firstName, lastName: rest.join(' ') }, ...input.email && { emails: { primaryEmail: input.email } }, ...input.job && { jobTitle: input.job }, ...companyId && { companyId },
      ...input.phone && { phones: code ? { primaryPhoneCallingCode: code[1], primaryPhoneNumber: code[2].replace(/\s+/g, '') } : { primaryPhoneNumber: input.phone.trim() } },
    } })).data)[0]
    return { added: full(made.name) || input.name, url: page(values, 'person', made) }
  },
}
