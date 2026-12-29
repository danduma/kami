const app = 'https://app.qbo.intuit.com/app/'
const quote = text => String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const filled = list => [...new Set(list.map(text => text?.trim()).filter(Boolean))]

function company(values, kami) {
  if (!values.realm) throw new Error('The company is not known. Sign in to QuickBooks again')
  const base = `https://${/^y/i.test(values.test ?? '') ? 'sandbox-' : ''}quickbooks.api.intuit.com/v3/company/${encodeURIComponent(values.realm)}/`
  return {
    base,
    /** Every record of a kind, or those that changed. Names that are not active have to be asked for. */
    async each(kind, since, give, named) {
      const where = [named && 'Active in (true, false)', since && `MetaData.LastUpdatedTime >= '${since}'`].filter(Boolean).join(' and ')
      for (let start = 1; ; start += 500) {
        const { QueryResponse: found = {} } = await kami.json(base + 'query', { query: { query: `select * from ${kind}${where && ' where ' + where} startposition ${start} maxresults 500`, minorversion: '75' } })
        const page = found[kind] ?? []
        await kami.items(page.map(give).filter(Boolean).map(one => ({ version: '1', ...one })))
        if (page.length < 500) return
      }
    },
    async one(kind, name, field = 'DisplayName') {
      const { QueryResponse: found = {} } = await kami.json(base + 'query', { query: { query: `select * from ${kind} where ${field} like '%${quote(name)}%' maxresults 20`, minorversion: '75' } })
      const all = found[kind] ?? [], exact = all.filter(one => one[field].toLowerCase() === name.trim().toLowerCase()), fits = exact.length ? exact : all
      if (fits.length !== 1) throw new Error(fits.length ? `${fits.length} fit "${name}": ${fits.slice(0, 8).map(one => one[field]).join(', ')}` : `QuickBooks has nothing called "${name}"`)
      return fits[0]
    },
  }
}

const address = one => one && { street: one.Line1, more: [one.Line2, one.Line3].filter(Boolean).join(', '), postcode: one.PostalCode, city: one.City, region: one.CountrySubDivisionCode, country: one.Country }
const person = role => one => ({
  id: role + '/' + one.Id, title: one.DisplayName, url: `${app}${role}detail?nameId=${one.Id}`, text: [`QuickBooks ${role}`, one.CompanyName, one.PrimaryEmailAddr?.Address, one.Notes].filter(Boolean).join('\n'),
  record: { collection: 'parties', value: {
    name: one.DisplayName, legalName: one.CompanyName && one.CompanyName !== one.DisplayName ? one.CompanyName : undefined, email: filled((one.PrimaryEmailAddr?.Address ?? '').split(',')), phone: filled([one.PrimaryPhone?.FreeFormNumber, one.Mobile?.FreeFormNumber]), website: one.WebAddr?.URI, address: address(one.BillAddr),
    currency: one.CurrencyRef?.value, roles: [role === 'vendor' ? 'supplier' : 'customer'], archived: one.Active === false || undefined, note: one.Notes,
  } },
})

const words = { invoice: 'Invoice', credit: 'Credit note', quote: 'Estimate', bill: 'Bill' }
const quotes = { Accepted: 'accepted', Closed: 'accepted', Converted: 'accepted', Rejected: 'declined' }
/** An invoice, estimate, credit note or bill. A supplier's credit and a sale that was paid at once are among them. */
const paper = (kind, page, kami, { sign = 1, paid } = {}) => one => {
  const code = one.CurrencyRef?.value ?? 'USD', cents = value => kami.cents(value === undefined ? undefined : sign * value, code), who = one.CustomerRef ?? one.VendorRef, tax = one.TxnTaxDetail?.TotalTax ?? 0
  const voided = one.TotalAmt === 0 && one.PrivateNote?.includes('Voided'), left = paid ? 0 : one.RemainingCredit ?? one.Balance
  return {
    id: page + '/' + one.Id, title: [words[kind], one.DocNumber, who?.name].filter(Boolean).join(' '), author: who?.name, at: one.TxnDate + 'T00:00:00Z', url: `${app}${page}?txnId=${one.Id}`, text: [one.CustomerMemo?.value, one.PrivateNote, ...(one.Line ?? []).map(line => line.Description)].filter(Boolean).join('\n'),
    record: { collection: 'papers', value: {
      kind, number: one.DocNumber, party: who && (one.VendorRef ? 'vendor/' : 'customer/') + who.value, partyName: who?.name, issued: one.TxnDate, due: one.DueDate ?? one.ExpirationDate, currency: code, footer: one.CustomerMemo?.value, note: one.PrivateNote,
      state: voided ? 'cancelled' : kind === 'quote' ? quotes[one.TxnStatus] ?? 'open' : undefined, net: cents(one.TotalAmt === undefined ? undefined : Math.round((one.TotalAmt - tax) * 1e6) / 1e6), tax: cents(tax), gross: cents(one.TotalAmt), open: voided || kind === 'quote' ? undefined : cents(left),
      lines: (one.Line ?? []).filter(line => !['SubTotalLineDetail', 'DiscountLineDetail', 'TaxLineDetail'].includes(line.DetailType)).map(line => { const more = line.SalesItemLineDetail ?? line.ItemBasedExpenseLineDetail ?? {}; return { text: line.Description ?? more.ItemRef?.name ?? line.AccountBasedExpenseLineDetail?.AccountRef?.name ?? 'Item', item: more.ItemRef?.value ? 'item/' + more.ItemRef.value : undefined, quantity: more.Qty, ...sign === 1 && kami.price(more.UnitPrice, code), net: cents(line.Amount) } }),
    } },
  }
}

export default {
  async profile({ values }, kami) {
    const { CompanyInfo: one } = await kami.json(`${company(values, kami).base}companyinfo/${encodeURIComponent(values.realm)}`, { query: { minorversion: '75' } })
    return { name: one.CompanyName, handle: one.CompanyName }
  },

  async list({ source, values, since }, kami) {
    const { base, each } = company(values, kami)
    if (source === 'people') { await each('Customer', since, person('customer'), true); return each('Vendor', since, person('vendor'), true) }
    if (source === 'papers') {
      await each('Invoice', since, paper('invoice', 'invoice', kami))
      await each('SalesReceipt', since, paper('invoice', 'salesreceipt', kami, { paid: true }))
      await each('Bill', since, paper('bill', 'bill', kami))
      await each('CreditMemo', since, paper('credit', 'creditmemo', kami))
      await each('VendorCredit', since, paper('bill', 'vendorcredit', kami, { sign: -1 }))
      return each('Estimate', since, paper('quote', 'estimate', kami))
    }
    const currency = async () => (await kami.json(base + 'query', { query: { query: 'select * from Preferences', minorversion: '75' } })).QueryResponse?.Preferences?.[0]?.CurrencyPrefs?.HomeCurrency?.value ?? 'USD'
    if (source === 'items') {
      const code = await currency()
      return each('Item', since, one => one.Type === 'Category' ? undefined : ({
        id: 'item/' + one.Id, title: one.Name, text: one.Description, url: app + 'items',
        record: { collection: 'items', value: { name: one.Name, number: one.Sku, about: one.Description, kind: one.Type === 'Service' ? 'service' : 'product', price: kami.price(one.UnitPrice, code).price, cost: one.PurchaseCost ? kami.price(one.PurchaseCost, code).price : undefined, counted: one.TrackQtyOnHand || undefined, stock: one.TrackQtyOnHand ? one.QtyOnHand : undefined, archived: one.Active === false || undefined } },
      }), true)
    }
    // All accounts every time, for their balances.
    const accounts = new Map(), today = new Date().toISOString().slice(0, 10)
    await each('Account', undefined, one => {
      if (!['Bank', 'Credit Card'].includes(one.AccountType)) return undefined
      const code = one.CurrencyRef?.value ?? 'USD', card = one.AccountType === 'Credit Card'
      accounts.set(one.Id, code)
      return { id: 'account/' + one.Id, title: one.Name, text: 'Account in QuickBooks', record: { collection: 'accounts', value: { name: one.Name, kind: card ? 'card' : 'bank', currency: code, number: one.AcctNum, balance: kami.cents(card ? -one.CurrentBalance : one.CurrentBalance, code), balanceOn: today, archived: one.Active === false || undefined } } }
    }, true)
    const line = (id, account, one, amount, name, text) => accounts.has(account) ? { id, title: [name, text].filter(Boolean).join(': '), at: one.TxnDate + 'T00:00:00Z', text: one.PrivateNote, record: { collection: 'movements', value: { account: 'account/' + account, day: one.TxnDate, amount: kami.cents(amount, accounts.get(account)), name, text, reference: one.DocNumber ?? one.PaymentRefNum } } } : undefined
    const says = one => one.PrivateNote ?? ((one.Line ?? []).map(part => part.Description).filter(Boolean).join(', ') || undefined)
    await each('Purchase', since, one => line('purchase/' + one.Id, one.AccountRef?.value, one, (one.Credit ? 1 : -1) * one.TotalAmt, one.EntityRef?.name, says(one) ?? 'Expense'))
    await each('Deposit', since, one => line('deposit/' + one.Id, one.DepositToAccountRef?.value, one, one.TotalAmt, one.Line?.[0]?.DepositLineDetail?.Entity?.name, says(one) ?? 'Deposit'))
    await each('Payment', since, one => line('payment/' + one.Id, one.DepositToAccountRef?.value, one, one.TotalAmt, one.CustomerRef?.name, 'Payment'))
    await each('SalesReceipt', since, one => line('receipt/' + one.Id, one.DepositToAccountRef?.value, one, one.TotalAmt, one.CustomerRef?.name, 'Sale ' + (one.DocNumber ?? '')))
    await each('BillPayment', since, one => line('billpayment/' + one.Id, one.CheckPayment?.BankAccountRef?.value ?? one.CreditCardPayment?.CCAccountRef?.value, one, -one.TotalAmt, one.VendorRef?.name, 'Payment of a bill'))
    await each('Transfer', since, one => line('transfer/' + one.Id + '/out', one.FromAccountRef?.value, one, -one.Amount, undefined, 'Transfer to ' + one.ToAccountRef?.name))
    return each('Transfer', since, one => line('transfer/' + one.Id + '/in', one.ToAccountRef?.value, one, one.Amount, undefined, 'Transfer from ' + one.FromAccountRef?.name))
  },

  async act({ input, values }, kami) {
    const { base, one } = company(values, kami), customer = await one('Customer', input.customer), lines = []
    kami.show('In QuickBooks', customer.DisplayName)
    for (const line of input.lines) {
      const item = await one('Item', line.item, 'Name'), quantity = line.quantity ?? 1
      kami.show(line.text ?? item.Name, `${quantity} × ${line.price}`)
      lines.push({ DetailType: 'SalesItemLineDetail', Amount: Math.round(quantity * line.price * 100) / 100, Description: line.text ?? item.Description ?? item.Name, SalesItemLineDetail: { ItemRef: { value: item.Id }, Qty: quantity, UnitPrice: line.price } })
    }
    const { Invoice: made } = await kami.json(base + 'invoice', { method: 'POST', query: { minorversion: '75' }, json: { CustomerRef: { value: customer.Id }, Line: lines, ...input.date && { TxnDate: input.date }, ...input.due && { DueDate: input.due }, ...input.note && { CustomerMemo: { value: input.note } } } })
    return { number: made.DocNumber, id: made.Id, total: made.TotalAmt, currency: made.CurrencyRef?.value, url: `${app}invoice?txnId=${made.Id}` }
  },
}
