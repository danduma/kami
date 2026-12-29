const date = time => new Date(time).toISOString().slice(0, 10)
/** Plaid answers 400 also when the bank wants the owner to sign in again. */
const ask = async (values, kami, path, json = {}) => {
  const answer = await kami.fetch(`https://${values.server}.plaid.com${path}`, { method: 'POST', json })
  if (answer.status < 300) return JSON.parse(answer.body)
  const { error_code: code, error_message: text, display_message: shown } = (() => { try { return JSON.parse(answer.body) } catch { return {} } })()
  const again = ['ITEM_LOGIN_REQUIRED', 'INVALID_ACCESS_TOKEN', 'ITEM_NOT_FOUND', 'ACCESS_NOT_GRANTED', 'USER_PERMISSION_REVOKED'].includes(code)
  throw Object.assign(new kami.Refused({ status: again ? 401 : answer.status, body: shown || text || answer.body }), { code })
}
const kinds = { depository: 'bank', credit: 'card', loan: 'loan' }

export default {
  async profile({ values }, kami) {
    const { item = {}, accounts = [] } = await ask(values, kami, '/accounts/get')
    const bank = item.institution_name || 'Bank'
    return { name: bank, handle: [bank, ...accounts.slice(0, 1).map(one => one.mask && '…' + one.mask)].filter(Boolean).join(' ') }
  },

  async list({ values, since }, kami) {
    const { accounts: all = [], item = {} } = await ask(values, kami, '/accounts/get'), accounts = new Map(all.filter(one => kinds[one.type] && one.balances?.iso_currency_code).map(one => [one.account_id, one]))
    await kami.items([...accounts.values()].map(one => {
      // What is owed on a card or a loan is above zero at Plaid, and below zero in Kami.
      const { current, iso_currency_code: currency } = one.balances, owed = one.type !== 'depository'
      return { id: one.account_id, version: '1', title: one.official_name || one.name, text: [item.institution_name, one.mask].filter(Boolean).join(' '), record: { collection: 'accounts', value: {
        name: one.name, kind: kinds[one.type], bank: item.institution_name ?? undefined, number: one.mask ? '…' + one.mask : undefined, currency, ...current !== null && current !== undefined && { balance: kami.cents(owed ? -current : current, currency), balanceOn: date(Date.now()) },
      } } }
    }))
    const give = async lines => {
      const list = lines.filter(one => !one.pending && accounts.has(one.account_id) && one.iso_currency_code).map(one => {
        const text = one.original_description || one.name, meta = one.payment_meta ?? {}
        return { id: one.transaction_id, version: '1', title: one.merchant_name || one.name, author: one.merchant_name ?? undefined, at: one.date + 'T00:00:00Z', text, record: { collection: 'movements', value: {
          account: one.account_id, day: one.date, amount: kami.cents(-one.amount, one.iso_currency_code), name: one.merchant_name || one.counterparties?.[0]?.name || one.name, text, reference: meta.reference_number || one.check_number || undefined,
        } } }
      })
      for (let i = 0; i < list.length; i += 200) await kami.items(list.slice(i, i + 200))
    }
    if (since) {
      // A bank can bring lines some days late.
      const from = date(Date.parse(since) - 14 * 86400e3), lines = new Map()
      for (let total = 1; lines.size < total;) {
        const page = await ask(values, kami, '/transactions/get', { start_date: from, end_date: date(Date.now() + 86400e3), options: { count: 500, offset: lines.size, include_original_description: true } }), before = lines.size
        page.transactions.forEach(one => lines.set(one.transaction_id, one))
        total = page.total_transactions
        if (lines.size === before) break
      }
      return give([...lines.values()])
    }
    const lines = new Map()
    for (let cursor, tries = 0; ;) {
      const page = await ask(values, kami, '/transactions/sync', { ...cursor && { cursor }, count: 500, options: { include_original_description: true } })
      if (page.transactions_update_status === 'NOT_READY' && tries++ < 12) { await kami.wait(5000); continue } // The bank was connected a moment ago.
      for (const one of [...page.added, ...page.modified]) lines.set(one.transaction_id, one)
      for (const one of page.removed) lines.delete(one.transaction_id)
      cursor = page.next_cursor
      if (!page.has_more) break
    }
    return give([...lines.values()])
  },
}
