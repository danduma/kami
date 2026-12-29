const root = values => values.site.replace(/\/+$/, '') + '/api/v1/'
async function* pages(kami, values, path, query) {
  for (let page = 1; ; page++) {
    const answer = await kami.json(root(values) + path, { query: { ...query, per_page: '100', page: String(page) } })
    yield answer.data ?? []
    if (page >= (answer.meta?.pagination?.total_pages ?? 1)) return
  }
}
const all = async (kami, values, path, query) => { const out = []; for await (const page of pages(kami, values, path, query)) out.push(...page); return out }
const several = list => { const found = [...new Set(list.map(one => one?.trim()).filter(Boolean))]; return found.length ? found : undefined }
const moment = seconds => seconds ? new Date(seconds * 1000).toISOString() : undefined
/** What the numbers for currencies and countries mean, and the currency of the business. */
async function meanings(kami, values) {
  const { currencies = [], countries = [] } = await kami.json(root(values) + 'statics'), [company] = (await kami.json(root(values) + 'companies')).data ?? []
  const codes = new Map(currencies.map(one => [String(one.id), one.code]))
  return { codes, lands: new Map(countries.map(one => [String(one.id), one.iso_3166_2])), own: codes.get(String(company?.settings?.currency_id)) ?? 'USD' }
}
const page = (values, kind, one) => `${(values.open || values.site.replace('//invoicing.co', '//app.invoicing.co')).replace(/\/+$/, '')}/#/${kind}/${one.id}/edit`
const states = { invoice: { 1: 'draft', 5: 'cancelled', 6: 'cancelled' }, quote: { 1: 'draft', 2: 'open', 3: 'accepted', 4: 'accepted' }, credit: { 1: 'draft' } }

function paper(kind, one, client, code, values, kami) {
  const cents = value => kami.cents(value, code), state = one.is_deleted ? 'cancelled' : states[kind][one.status_id]
  return {
    id: kind + '/' + one.id, version: '1', title: [{ invoice: 'Invoice', quote: 'Quote', credit: 'Credit note' }[kind], one.number, client?.display_name || client?.name].filter(Boolean).join(' '), url: page(values, kind + 's', one), author: client?.display_name || client?.name, at: one.date ? one.date + 'T00:00:00Z' : moment(one.created_at), text: [one.po_number, one.public_notes, ...(one.line_items ?? []).map(line => line.notes || line.product_key)].filter(Boolean).join('\n'),
    record: { collection: 'papers', value: {
      kind, number: one.number || undefined, party: one.client_id || undefined, partyName: client?.display_name || client?.name, reference: one.po_number || undefined, issued: one.date || undefined, due: one.due_date || undefined, currency: code, state,
      net: cents(one.amount - (one.total_taxes ?? 0)), tax: cents(one.total_taxes ?? 0), gross: cents(one.amount), ...kind === 'invoice' && { paid: cents(one.paid_to_date ?? 0), open: ['draft', 'cancelled'].includes(state) ? undefined : cents(one.balance) },
      lines: (one.line_items ?? []).map(line => ({ text: line.notes || line.product_key || 'Item', quantity: line.quantity, ...!one.uses_inclusive_taxes && kami.price(line.cost, code), discount: !line.is_amount_discount && line.discount ? line.discount : undefined, tax: line.tax_rate1 || undefined, net: one.uses_inclusive_taxes ? cents(line.line_total - (line.tax_amount ?? 0)) : cents(line.line_total) })),
    } },
  }
}

export default {
  async profile({ values }, kami) {
    const [company] = (await kami.json(root(values) + 'companies')).data ?? []
    return { name: company?.settings?.name || 'Invoice Ninja', handle: values.email }
  },

  async list({ source, values }, kami) {
    const { codes, lands, own } = await meanings(kami, values), codeOf = client => codes.get(String(client?.settings?.currency_id)) ?? own
    if (source === 'products') {
      for await (const found of pages(kami, values, 'products')) await kami.items(found.map(one => ({
        id: one.id, version: '1', title: one.product_key || one.notes, at: moment(one.updated_at), url: page(values, 'products', one), text: one.notes,
        record: { collection: 'items', value: { name: one.product_key || one.notes || 'Item', about: one.notes || undefined, price: kami.price(one.price, own).price, cost: one.cost ? kami.price(one.cost, own).price : undefined, tax: one.tax_rate1 || undefined, stock: one.in_stock_quantity || undefined, archived: !!one.archived_at || one.is_deleted || undefined } },
      })))
      return
    }
    if (source === 'clients') {
      for await (const found of pages(kami, values, 'clients')) await kami.items(found.map(one => {
        const name = one.name || one.display_name || one.contacts?.map(person => [person.first_name, person.last_name].filter(Boolean).join(' ') || person.email).find(Boolean) || 'Customer'
        return {
          id: one.id, version: '1', title: name, at: moment(one.updated_at), url: page(values, 'clients', one), text: ['Customer in Invoice Ninja', one.number, ...(one.contacts ?? []).map(person => person.email)].filter(Boolean).join('\n'),
          record: { collection: 'parties', value: {
            name, roles: ['customer'], email: several((one.contacts ?? []).map(person => person.email)), phone: several([one.phone, ...(one.contacts ?? []).map(person => person.phone)]), website: one.website || undefined, taxId: one.vat_number || undefined, companyNumber: one.id_number || undefined, currency: codeOf(one), archived: !!one.archived_at || one.is_deleted || undefined,
            address: one.address1 || one.city ? { street: one.address1, more: one.address2, postcode: one.postal_code, city: one.city, region: one.state, country: lands.get(String(one.country_id)) } : undefined,
          } },
        }
      }))
      return
    }
    const clients = new Map((await all(kami, values, 'clients')).map(one => [one.id, one]))
    for (const kind of ['invoice', 'quote', 'credit']) for await (const found of pages(kami, values, kind + 's')) await kami.items(found.map(one => { const client = clients.get(one.client_id); return paper(kind, one, client, codeOf(client), values, kami) }))
  },

  async act({ input, values }, kami) {
    const wanted = input.customer.trim().toLowerCase(), named = one => [one.name, one.display_name].some(name => name?.trim().toLowerCase() === wanted)
    const fits = (await all(kami, values, 'clients', { filter: input.customer.trim() })).filter(one => !one.is_deleted && named(one))
    if (fits.length > 1) throw new Error(`Invoice Ninja has ${fits.length} customers named "${input.customer}"`)
    kami.show('In Invoice Ninja', fits.length ? fits[0].display_name || fits[0].name : 'A new customer')
    for (const line of input.lines) kami.show(line.text, `${line.quantity ?? 1} × ${line.price}${line.tax ? ` + ${line.tax}%` : ''}`)
    const client = fits[0] ?? (await kami.json(root(values) + 'clients', { method: 'POST', json: { name: input.customer.trim(), contacts: [{ email: input.email ?? '' }] } })).data
    const made = (await kami.json(root(values) + 'invoices', { method: 'POST', json: {
      client_id: client.id, ...input.date && { date: input.date }, ...input.due && { due_date: input.due }, ...input.reference && { po_number: input.reference },
      line_items: input.lines.map(line => ({ notes: line.text, quantity: line.quantity ?? 1, cost: line.price, ...line.tax && { tax_name1: line.taxName ?? 'Tax', tax_rate1: line.tax } })),
    } })).data
    return { number: made.number || undefined, id: made.id, state: 'draft', total: made.amount, url: page(values, 'invoices', made) }
  },
}
