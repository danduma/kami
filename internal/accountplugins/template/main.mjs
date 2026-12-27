// A small working example. Change it to what the documentation of the service says.
const customers = async (search, kami) => (await kami.json('/api/customers', { query: { search } })).data

export default {
  // Whose account it is. The owner sees this beside the connection.
  async profile(_, kami) {
    const me = await kami.json('/api/me')
    return { name: me.company, handle: me.email }
  },

  // Everything the owner should find by searching, the newest first.
  async list({ source }, kami) {
    if (source !== 'invoices') throw new Error('Unknown source ' + source)
    for (let page = 1; page; ) {
      const answer = await kami.json('/api/invoices', { query: { page: String(page) } })
      await kami.items(answer.data.map(invoice => ({
        id: String(invoice.id),
        version: invoice.updated_at, // Changes when the item changes.
        title: `Invoice ${invoice.number}, ${invoice.customer}`,
        author: invoice.customer,
        url: invoice.link,
        at: invoice.date + 'T00:00:00Z',
        text: `${invoice.amount} ${invoice.currency}, ${invoice.status}`,
      })))
      page = answer.next_page
    }
  },

  // One of the actions in connector.json.
  async act({ action, input }, kami) {
    if (action === 'find_customer') return (await customers(input.search, kami)).map(({ id, name }) => ({ id, name }))
    if (action === 'create_invoice') {
      const found = await customers(input.customer, kami)
      if (found.length !== 1) throw new Error(`${found.length} customers fit "${input.customer}"`)
      const made = await kami.json('/api/invoices', { method: 'POST', json: { customer_id: found[0].id, amount: input.amount, note: input.note ?? '' } })
      return { number: made.number, url: made.link }
    }
    throw new Error('Unknown action ' + action)
  },
}
