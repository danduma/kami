const api = 'https://api.xero.com/api.xro/2.0/'
const day = text => text?.slice(0, 10)
const filled = list => [...new Set(list.map(text => text?.trim()).filter(Boolean))]
const zone = text => (text ?? '') + (text && !/[Z+]/.test(text) ? 'Z' : '')
// "/Date(1518685950940+0000)/"
const moment = value => { const found = /Date\((\d+)/.exec(value ?? ''); return found ? new Date(Number(found[1])).toISOString() : undefined }

async function organisation(values, kami) {
  const all = await kami.json('https://api.xero.com/connections'), wanted = values.organisation?.trim().toLowerCase()
  const found = all.filter(one => one.tenantType === 'ORGANISATION' && (!wanted || one.tenantName.toLowerCase() === wanted))
  if (!found.length) throw new Error(wanted ? `Xero has no organisation "${values.organisation}". There are: ${all.map(one => one.tenantName).join(', ')}` : 'No organisation was allowed in Xero. Sign in again and choose one')
  if (found.length > 1) throw new Error(`Several organisations are allowed. Enter the name of one: ${found.map(one => one.tenantName).join(', ')}`)
  return found[0]
}
const phone = one => [one.PhoneCountryCode && '+' + one.PhoneCountryCode.replace('+', ''), one.PhoneAreaCode, one.PhoneNumber].filter(Boolean).join(' ')
const address = one => one && { street: one.AddressLine1, more: [one.AddressLine2, one.AddressLine3, one.AddressLine4].filter(Boolean).join(', '), postcode: one.PostalCode, city: one.City, region: one.Region, country: one.Country }

const party = one => ({
  id: one.ContactID, title: one.Name, url: 'https://go.xero.com/Contacts/View/' + one.ContactID, text: ['Xero contact', one.EmailAddress, one.AccountNumber].filter(Boolean).join('\n'),
  record: { collection: 'parties', value: {
    name: one.Name, email: filled([one.EmailAddress, ...(one.ContactPersons ?? []).map(person => person.EmailAddress)]), phone: filled((one.Phones ?? []).map(phone)), website: one.Website || undefined, taxId: one.TaxNumber || undefined, companyNumber: one.CompanyNumber || undefined, currency: one.DefaultCurrency || undefined,
    address: address((one.Addresses ?? []).find(where => where.AddressLine1 || where.City)), roles: [one.IsCustomer && 'customer', one.IsSupplier && 'supplier'].filter(Boolean), archived: one.ContactStatus === 'ARCHIVED' || undefined, accountNumber: one.AccountNumber || undefined,
  } },
})

const states = { DRAFT: 'draft', SUBMITTED: 'draft', DELETED: 'cancelled', VOIDED: 'cancelled' }
/** An invoice, a bill or a credit note. What a supplier gives back is a bill below zero. */
function paper(one, kami) {
  const note = one.CreditNoteID !== undefined, mine = one.Type.startsWith('ACCREC'), sign = note && !mine ? -1 : 1, code = one.CurrencyCode, number = one.InvoiceNumber || one.CreditNoteNumber
  const cents = value => kami.cents(value === undefined ? undefined : sign * value, code), inclusive = one.LineAmountTypes === 'Inclusive'
  const id = one.InvoiceID ?? one.CreditNoteID, kind = mine ? note ? 'credit' : 'invoice' : 'bill', left = note ? one.RemainingCredit : one.AmountDue
  return {
    id, title: [{ credit: 'Credit note', invoice: 'Invoice', bill: note ? 'Credit note of a supplier' : 'Bill' }[kind], number, one.Contact?.Name].filter(Boolean).join(' '),
    url: `https://go.xero.com/${mine ? 'AccountsReceivable' : 'AccountsPayable'}/${note ? 'ViewCreditNote.aspx?creditNoteID=' : 'View.aspx?InvoiceID='}${id}`,
    author: one.Contact?.Name, at: zone(one.DateString), text: [one.Reference, ...(one.LineItems ?? []).map(line => line.Description)].filter(Boolean).join('\n'),
    record: { collection: 'papers', value: {
      kind, number: number || undefined, party: one.Contact?.ContactID, partyName: one.Contact?.Name, reference: one.Reference || undefined, issued: day(one.DateString), due: day(one.DueDateString), currency: code, state: states[one.Status],
      net: cents(one.SubTotal), tax: cents(one.TotalTax), gross: cents(one.Total), paid: note ? undefined : cents(one.AmountPaid), open: ['draft', 'cancelled'].includes(states[one.Status]) ? undefined : cents(left), credited: one.AmountCredited ? cents(one.AmountCredited) : undefined, paidOn: moment(one.FullyPaidOnDate)?.slice(0, 10),
      lines: (one.LineItems ?? []).map(line => ({ text: line.Description || line.Item?.Name || 'Item', item: line.Item?.ItemID, quantity: line.Quantity, ...!inclusive && sign === 1 && kami.price(line.UnitAmount, code), discount: line.DiscountRate || undefined, net: inclusive ? cents(line.LineAmount - (line.TaxAmount ?? 0)) : cents(line.LineAmount) })),
    } },
  }
}

const item = (one, currency, kami) => ({
  id: one.ItemID, title: one.Name || one.Code, text: one.Description, url: 'https://go.xero.com/app/products-and-services/' + one.ItemID,
  record: { collection: 'items', value: { name: one.Name || one.Code, number: one.Code, about: one.Description || undefined, price: kami.price(one.SalesDetails?.UnitPrice, currency).price, cost: kami.price(one.PurchaseDetails?.UnitPrice, currency).price, counted: one.IsTrackedAsInventory || undefined, stock: one.IsTrackedAsInventory ? one.QuantityOnHand : undefined } },
})

export default {
  async profile({ values }, kami) {
    const one = await organisation(values, kami)
    return { name: one.tenantName, handle: one.tenantName }
  },

  async list({ source, values, since }, kami) {
    const header = { 'xero-tenant-id': (await organisation(values, kami)).tenantId, ...since && { 'If-Modified-Since': since.slice(0, 19) } }
    const get = async (path, query) => { const answer = await kami.fetch(api + path, { header, query }); if (answer.status === 304) return {}; if (answer.status >= 300) throw new kami.Refused(answer); return JSON.parse(answer.body) }
    const each = async (path, query, give) => {
      for (let page = 1; ; page++) {
        const found = (await get(path, { ...query, page: String(page), pageSize: '200' }))[path] ?? []
        await kami.items(found.map(give).filter(Boolean).map(one => ({ version: '1', ...one })))
        if (found.length < 200) return
      }
    }
    if (source === 'contacts') return each('Contacts', { includeArchived: 'true' }, party)
    if (source === 'invoices') {
      await each('Invoices', { order: 'UpdatedDateUTC DESC' }, one => paper(one, kami))
      return each('CreditNotes', { order: 'UpdatedDateUTC DESC' }, one => paper(one, kami))
    }
    if (source === 'items') {
      const currency = (await kami.json(api + 'Organisation', { header: { 'xero-tenant-id': header['xero-tenant-id'] } })).Organisations[0].BaseCurrency
      return kami.items(((await get('Items', { unitdp: '4' })).Items ?? []).map(one => ({ version: '1', ...item(one, currency, kami) })))
    }
    const accounts = (await kami.json(api + 'Accounts', { header: { 'xero-tenant-id': header['xero-tenant-id'] }, query: { where: 'Type=="BANK"' } })).Accounts ?? [], currency = new Map(accounts.map(one => [one.AccountID, one.CurrencyCode]))
    await kami.items(accounts.map(one => ({ id: one.AccountID, version: '1', title: one.Name, text: 'Bank account in Xero', record: { collection: 'accounts', value: { name: one.Name, kind: one.BankAccountType === 'CREDITCARD' ? 'card' : one.BankAccountType === 'PAYPAL' ? 'service' : 'bank', currency: one.CurrencyCode, number: one.BankAccountNumber || undefined, archived: one.Status === 'ARCHIVED' || undefined } } })))
    const line = (id, account, on, amount, name, text, reference) => currency.has(account) && ({ id, title: [name, text].filter(Boolean).join(': ') || 'Bank line', at: zone(on), text: reference, record: { collection: 'movements', value: { account, day: day(on), amount: kami.cents(amount, currency.get(account)), name: name || undefined, text: text || undefined, reference: reference || undefined } } })
    await each('BankTransactions', { order: 'Date DESC' }, one => one.Status !== 'AUTHORISED' ? undefined : line(one.BankTransactionID, one.BankAccount?.AccountID, one.DateString, (one.Type.startsWith('SPEND') ? -1 : 1) * one.Total, one.Contact?.Name, (one.LineItems ?? []).map(part => part.Description).filter(Boolean).join(', '), one.Reference))
    // Money for invoices and bills is kept apart from the other bank lines.
    const day0 = value => value?.startsWith('/Date') ? moment(value) : value
    return each('Payments', { order: 'Date DESC' }, one => one.Status !== 'AUTHORISED' ? undefined : line(one.PaymentID, one.Account?.AccountID, day0(one.Date), (/^(ACCRECPAYMENT|APCREDITPAYMENT|AROVERPAYMENT|ARPREPAYMENT)$/.test(one.PaymentType) ? 1 : -1) * (one.BankAmount ?? one.Amount), one.Invoice?.Contact?.Name ?? one.CreditNote?.Contact?.Name, 'Payment of ' + (one.Invoice?.InvoiceNumber ?? one.CreditNote?.CreditNoteNumber ?? 'a paper'), one.Reference))
  },

  async act({ input, values }, kami) {
    const header = { 'xero-tenant-id': (await organisation(values, kami)).tenantId }
    const { Contacts: found = [] } = await kami.json(api + 'Contacts', { header, query: { searchTerm: input.customer } })
    const exact = found.filter(one => one.Name.toLowerCase() === input.customer.trim().toLowerCase()), fits = exact.length ? exact : found
    if (fits.length > 1) throw new Error(`${fits.length} contacts fit "${input.customer}": ${fits.slice(0, 8).map(one => one.Name).join(', ')}`)
    kami.show('In Xero', fits.length ? fits[0].Name : 'A new contact')
    for (const line of input.lines) kami.show(line.text, `${line.quantity ?? 1} × ${line.price}${input.currency ? ' ' + input.currency : ''}`)
    const { Invoices: [made] } = await kami.json(api + 'Invoices', { method: 'POST', header, json: { Invoices: [{
      Type: 'ACCREC', Contact: fits.length ? { ContactID: fits[0].ContactID } : { Name: input.customer }, LineAmountTypes: 'Exclusive', Status: input.approved ? 'AUTHORISED' : 'DRAFT',
      LineItems: input.lines.map(line => ({ Description: line.text, Quantity: line.quantity ?? 1, UnitAmount: line.price, AccountCode: line.account ?? '200' })),
      ...input.date && { Date: input.date }, ...input.due && { DueDate: input.due }, ...input.currency && { CurrencyCode: input.currency }, ...input.reference && { Reference: input.reference },
    }] } })
    return { number: made.InvoiceNumber, id: made.InvoiceID, state: made.Status, total: made.Total, currency: made.CurrencyCode, url: 'https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=' + made.InvoiceID }
  },
}
