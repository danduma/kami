const last = id => id?.split('/').pop()
const filled = list => [...new Set(list.map(text => text?.trim()).filter(Boolean))]

async function ask(query, variables, kami) {
  const { data, errors } = await kami.json('/admin/api/2026-10/graphql.json', { method: 'POST', json: { query, variables } })
  if (errors?.some(error => error.extensions?.code === 'THROTTLED')) { await kami.wait(5000); return ask(query, variables, kami) }
  if (!data || errors?.length && Object.values(data).every(part => part === null)) throw new Error(errors?.map(error => error.message).join('. ') || 'Shopify gave no answer')
  return data
}
/** Every node of a list, the latest change first. `since` leaves out what did not change. */
async function each(list, size, fields, since, give, kami, sort = 'UPDATED_AT') {
  for (let after = null; ;) {
    const data = await ask(`query($first:Int!,$after:String,$query:String){${list}(first:$first,after:$after,query:$query,sortKey:${sort}${sort === 'ID' ? '' : ',reverse:true'}){nodes{${fields}} pageInfo{hasNextPage endCursor}}}`, { first: size, after, query: since ? `updated_at:>='${since}'` : null }, kami)
    await kami.items(data[list].nodes.map(node => ({ version: '1', ...give(node) })))
    if (!data[list].pageInfo.hasNextPage) return
    after = data[list].pageInfo.endCursor
  }
}

const news = { SUBSCRIBED: 'yes', UNSUBSCRIBED: 'no' }
const person = (one, values) => {
  const email = one.defaultEmailAddress, where = one.defaultAddress
  return {
    id: 'customers/' + last(one.id), title: one.displayName || email?.emailAddress || 'Customer ' + last(one.id), at: one.createdAt, url: `https://${values.site}/admin/customers/${last(one.id)}`, text: ['Shopify customer', email?.emailAddress, one.note].filter(Boolean).join('\n'),
    record: { collection: 'parties', value: {
      name: one.displayName || email?.emailAddress, email: filled([email?.emailAddress]), phone: filled([one.defaultPhoneNumber?.phoneNumber, where?.phone]), roles: ['customer'], note: one.note || undefined, tags: one.tags?.length ? one.tags : undefined, language: one.locale?.slice(0, 2), news: news[email?.marketingState], newsHow: news[email?.marketingState] === 'yes' ? 'Shopify' : undefined,
      address: where ? { street: where.address1, more: where.address2, postcode: where.zip, city: where.city, region: where.provinceCode, country: where.countryCodeV2 } : undefined,
    } },
  }
}

/** An order is what the customer bought, with what was taken back already left out. */
const order = (one, values, kami) => {
  const cents = set => kami.cents(set?.shopMoney?.amount, set?.shopMoney?.currencyCode), gross = cents(one.currentTotalPriceSet), tax = cents(one.currentTotalTaxSet), open = cents(one.totalOutstandingSet)
  return {
    id: 'orders/' + last(one.id), title: ['Order ' + one.name, one.customer?.displayName].filter(Boolean).join(' '), author: one.customer?.displayName, at: one.processedAt, url: `https://${values.site}/admin/orders/${last(one.id)}`,
    text: [one.displayFinancialStatus, one.displayFulfillmentStatus, one.note, ...one.lineItems.nodes.map(line => `${line.currentQuantity} × ${line.title}`)].filter(Boolean).join('\n'),
    record: { collection: 'papers', value: {
      kind: 'invoice', number: one.name, party: one.customer ? 'customers/' + last(one.customer.id) : undefined, partyName: one.customer?.displayName, issued: one.processedAt.slice(0, 10), currency: gross?.currency, note: one.note || undefined, tags: one.tags?.length ? one.tags : undefined,
      state: one.cancelledAt ? 'cancelled' : undefined, gross, tax, net: gross && tax && { amount: gross.amount - tax.amount, currency: gross.currency }, open: one.cancelledAt ? undefined : open,
      lines: one.lineItems.nodes.filter(line => line.currentQuantity > 0).map(line => ({ text: [line.title, line.variantTitle].filter(Boolean).join(', '), item: line.variant ? 'variants/' + last(line.variant.id) : undefined, quantity: line.currentQuantity, ...!one.taxesIncluded && { price: cents(line.discountedUnitPriceSet) } })),
      shipping: one.displayFulfillmentStatus,
    } },
  }
}

const variant = (one, currency, values, kami) => {
  const title = one.title && one.title !== 'Default Title' ? `${one.product.title}, ${one.title}` : one.product.title
  return {
    id: 'variants/' + last(one.id), title, url: `https://${values.site}/admin/products/${last(one.product.id)}`, text: ['Shopify product', one.sku, one.product.vendor].filter(Boolean).join('\n'),
    record: { collection: 'items', value: { name: title, number: one.sku || undefined, kind: 'product', price: kami.cents(one.price, currency), cost: kami.cents(one.inventoryItem?.unitCost?.amount, one.inventoryItem?.unitCost?.currencyCode), barcode: one.barcode || undefined, category: one.product.productType || undefined, counted: one.inventoryItem?.tracked || undefined, stock: one.inventoryItem?.tracked ? one.inventoryQuantity : undefined, archived: one.product.status === 'ARCHIVED' || undefined, vendor: one.product.vendor || undefined } },
  }
}

const set = 'shopMoney{amount currencyCode}'
export default {
  async profile({ values }, kami) {
    const { shop } = await ask('{shop{name myshopifyDomain}}', {}, kami)
    return { name: shop.name, handle: shop.myshopifyDomain ?? values.site }
  },

  async list({ source, values, since }, kami) {
    if (source === 'customers') return each('customers', 100, 'id displayName createdAt note tags locale defaultEmailAddress{emailAddress marketingState} defaultPhoneNumber{phoneNumber} defaultAddress{address1 address2 zip city provinceCode countryCodeV2 phone}', since, one => person(one, values), kami)
    if (source === 'orders') return each('orders', 20, `id name processedAt cancelledAt note tags taxesIncluded displayFinancialStatus displayFulfillmentStatus customer{id displayName} currentTotalPriceSet{${set}} currentTotalTaxSet{${set}} totalOutstandingSet{${set}} lineItems(first:30){nodes{title variantTitle currentQuantity variant{id} discountedUnitPriceSet{${set}}}}`, since, one => order(one, values, kami), kami)
    const { shop } = await ask('{shop{currencyCode}}', {}, kami)
    return each('productVariants', 100, 'id title sku price barcode inventoryQuantity inventoryItem{tracked unitCost{amount currencyCode}} product{id title status vendor productType}', undefined, one => variant(one, shop.currencyCode, values, kami), kami, 'ID')
  },
}
