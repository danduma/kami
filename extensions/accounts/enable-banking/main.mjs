const api = 'https://api.enablebanking.com'
const session = async (values, kami) => {
  if (!values.session) throw new kami.Refused({ status: 401, body: 'Sign in at your bank first' })
  const one = await kami.json(`${api}/sessions/${encodeURIComponent(values.session)}`)
  if (one.status !== 'AUTHORIZED') throw new kami.Refused({ status: 401, body: 'The bank wants you to sign in again' })
  return one
}
const kinds = { CARD: 'card', LOAN: 'loan', CASH: 'cash' }
// The booked balance, not what could be spent.
const booked = ['CLBD', 'ITBD', 'PRCD', 'OPBD', 'XPCD', 'CLAV', 'ITAV']

export default {
  async profile({ values }, kami) {
    const { aspsp } = await session(values, kami)
    return { name: aspsp.name, handle: `${aspsp.name}, ${aspsp.country}` }
  },

  async list({ values, since }, kami) {
    const { accounts_data: accounts = [], aspsp } = await session(values, kami), problems = []
    for (const { uid, identification_hash: number } of accounts) {
      const at = `${api}/accounts/${encodeURIComponent(uid)}/`
      try {
        const about = await kami.json(at + 'details'), { balances = [] } = await kami.json(at + 'balances')
        const balance = balances.filter(one => booked.includes(one.balance_type)).sort((a, b) => booked.indexOf(a.balance_type) - booked.indexOf(b.balance_type))[0], iban = about.account_id?.iban
        const currency = about.currency && about.currency !== 'XXX' ? about.currency : balance?.balance_amount.currency ?? 'EUR', name = about.details || about.product || about.name || [aspsp.name, iban?.slice(-4)].filter(Boolean).join(' ')
        await kami.items([{ id: number, version: '1', title: name, text: [aspsp.name, iban].filter(Boolean).join(' '), record: { collection: 'accounts', value: {
          name, kind: kinds[about.cash_account_type] ?? 'bank', bank: aspsp.name, iban, number: iban ? undefined : about.account_id?.other?.identification, currency, ...balance && { balance: kami.cents(balance.balance_amount.amount, balance.balance_amount.currency), balanceOn: balance.reference_date ?? balance.last_change_date_time?.slice(0, 10) ?? new Date().toISOString().slice(0, 10) },
        } } }])
        const query = since ? { date_from: new Date(Date.parse(since) - 10 * 86400e3).toISOString().slice(0, 10) } : { strategy: 'longest' }, alike = new Map(), given = new Set()
        for (let next; ;) {
          const { transactions = [], continuation_key: more } = await kami.json(at + 'transactions', { query: { ...query, ...next && { continuation_key: next } } })
          await kami.items(transactions.filter(one => one.status === 'BOOK').map(one => {
            const came = one.credit_debit_indicator === 'CRDT', other = came ? one.debtor : one.creditor, account = came ? one.debtor_account : one.creditor_account, day = one.booking_date ?? one.value_date ?? one.transaction_date
            const text = (one.remittance_information ?? []).join(' ').trim() || one.note || one.bank_transaction_code?.description || undefined, amount = kami.cents((came ? '' : '-') + one.transaction_amount.amount.replace(/^-/, ''), one.transaction_amount.currency)
            let id = one.entry_reference
            if (!id) { // Then the line itself tells it apart, and equal ones of a day are counted.
              const line = [day, amount.amount, other?.name, text].join('|'), before = alike.get(line) ?? 0
              alike.set(line, before + 1)
              id = `${line}|${before}`
            }
            if (given.has(id) || !day) return undefined
            given.add(id)
            return { id: `${number}/${id}`, version: '1', title: other?.name || text || 'Bank line', author: other?.name, at: day + 'T00:00:00Z', text, record: { collection: 'movements', value: { account: number, day, amount, name: other?.name || undefined, text, iban: account?.iban, reference: one.reference_number || undefined } } }
          }).filter(Boolean))
          if (!(next = more)) break
        }
      } catch (error) {
        // One account that the bank does not give now does not stop the others.
        if (error.status === 401 || error.status === 429 || error.kami || accounts.length === 1) throw error
        problems.push(error.message)
      }
    }
    if (problems.length) throw new Error(problems.join('. ').slice(0, 300))
  },
}
