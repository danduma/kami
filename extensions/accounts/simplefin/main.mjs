const day = 86400
const date = seconds => new Date(seconds * 1000).toISOString().slice(0, 10)
const read = async (values, kami, query) => {
  const answer = await kami.json(`https://${values.site}/simplefin/accounts`, { query: { version: '2', ...query } })
  const problems = answer.errlist ?? []
  if (problems.some(one => one.code === 'gen.auth')) throw new kami.Refused({ status: 401, body: problems.find(one => one.code === 'gen.auth').msg })
  return { ...answer, problems: problems.filter(one => one.code !== 'gen.api').map(one => one.msg) } // gen.api is meant for programmers.
}
const kind = name => /\b(card|credit|visa|mastercard|amex)\b/i.test(name) ? 'card' : /\b(loan|mortgage)\b/i.test(name) ? 'loan' : 'bank'

export default {
  async profile({ values }, kami) {
    const { connections = [], accounts = [] } = await read(values, kami, { 'balances-only': '1' })
    return { name: [...new Set(connections.map(one => one.name))].join(', ') || accounts[0]?.name || 'No bank yet', handle: 'SimpleFIN' }
  },

  async list({ values, since }, kami) {
    const now = Math.floor(Date.now() / 1000) + day, seen = new Set(), problems = new Set()
    // One request should go back 45 days at most, and no bank gives more than a year or so.
    for (let window = 0; window < (since ? 1 : 8); window++) {
      const end = now - window * 44 * day, start = since ? Math.floor(Date.parse(since) / 1000) - 7 * day : end - 44 * day
      const { accounts = [], connections = [], problems: found } = await read(values, kami, { 'start-date': String(start), 'end-date': String(end) })
      const banks = new Map(connections.map(one => [one.conn_id, one.name]))
      found.forEach(one => problems.add(one))
      let lines = 0
      for (const account of accounts) {
        if (!/^[A-Za-z]{3}$/.test(account.currency)) continue // Miles and points have an address instead.
        const number = [account.conn_id, account.id].filter(Boolean).join('/'), list = []
        if (!seen.has(number)) {
          seen.add(number)
          list.push({ id: number, version: '1', title: account.name, text: banks.get(account.conn_id) ?? account.conn_name, record: { collection: 'accounts', value: {
            name: account.name, kind: kind(account.name), bank: banks.get(account.conn_id) ?? account.conn_name, currency: account.currency.toUpperCase(), balance: kami.cents(account.balance, account.currency), balanceOn: date(account['balance-date']),
          } } })
        }
        for (const one of account.transactions ?? []) {
          lines++
          if (one.pending || !one.posted || seen.has(number + '/' + one.id)) continue
          seen.add(number + '/' + one.id)
          list.push({ id: number + '/' + one.id, version: '1', title: one.payee || one.description, author: one.payee, at: new Date(one.posted * 1000).toISOString(), text: [one.description, one.memo].filter(Boolean).join('\n'), record: { collection: 'movements', value: {
            account: number, day: date(one.posted), amount: kami.cents(one.amount, account.currency), name: one.payee || one.description, text: [one.payee && one.description, one.memo].filter(Boolean).join(' · ') || undefined,
          } } })
        }
        for (let i = 0; i < list.length; i += 200) await kami.items(list.slice(i, i + 200))
      }
      if (!lines) break
    }
    // What the other banks gave is kept, and the owner reads what SimpleFIN says about this one.
    if (problems.size) throw new Error([...problems].join('. ').slice(0, 300))
  },
}
