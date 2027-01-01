// What an owner does with the Apps of a business, over the invented print shop with the real commands.
//   node --test frontend/tests/businessAppsJourney.cjs     (needs the packages of build/apps and a Chromium of Playwright)
const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { businessApps } = require('./businessApps.cjs')

const names = ['company', 'customers', 'invoices', 'marketing', 'money', 'support']
let shop
before(async () => { shop = await businessApps() })
after(() => shop?.close())

/** Opens an App, does something in it, and says what was on the page if that fails. `hears` is about what Kami shows, such as a notice. */
async function use(name, options, work) {
  const view = await shop.page(name, options), { page } = view, press = (role, label) => page.getByRole(role, { name: label }).first().click()
  try { await page.locator('.k-page,.b-split').first().waitFor(); await work({ ...view, press, sees: text => page.getByText(text).first().waitFor(), hears: async text => { for (let left = 40; !JSON.stringify(view.said).includes(text); left--) { if (!left) throw Error('Not said: ' + text + '\n' + JSON.stringify(view.said)); await page.waitForTimeout(100) } } }) }
  catch (error) { error.message += '\nOn the page:\n' + (await page.locator('body').innerText()).slice(0, 1500); throw error }
  finally { await view.close() }
}

test('Customers: two that are the same become one, and a note is written down', () => use('customers', {}, async ({ press, sees, page }) => {
  await press('button', 'Join them')
  await page.getByRole('button', { name: 'Join them' }).waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: /^(LI )?Leo Invented/ }).count(), 1)
  await press('button', /^Bakery Korn/)
  await press('button', 'Add a note')
  await page.getByLabel('Note', { exact: true }).last().fill('Wants the menus in green.')
  await press('button', 'Save')
  await sees('Wants the menus in green.')
}))

test('Invoices: an accepted quote becomes an invoice with a number, and is paid', () => use('invoices', {}, async ({ press, sees }) => {
  await press('button', /^Bakery.*Quote/)
  await press('button', 'Accepted')
  await press('button', 'Make the invoice')
  await press('button', 'Finish')
  await sees(new RegExp(new Date().getFullYear() + '-\\d{4}'))
}))

test('Money: a question is answered, and a what-if changes nothing in the books', () => use('money', {}, async ({ press, sees }) => {
  await press('tab', /^Questions/)
  await sees(/What was it for|Is it|It pays/)
  await press('tab', 'Now')
  await press('button', /What if/)
  await sees(/Nothing in the books changes/)
}))

test('Support: an answer goes out as a mail card', () => use('support', {}, async ({ press, hears, page }) => {
  await press('button', /^Do you print/)
  await page.getByLabel('Answer', { exact: true }).last().fill('Yes, up to 50 by 70.')
  await press('button', 'Send by mail')
  await hears('The mail waits for you in the main chat.')
}))

test('Marketing: a campaign is done, and what came of it is written down', () => use('marketing', {}, async ({ press, sees }) => {
  await press('button', /^Menus/)
  await press('button', 'Done')
  await sees('What came of it')
}))

test('Company: the map says where it gets stuck and shows the records behind it', () => use('company', {}, async ({ press, sees }) => {
  await sees(/It gets stuck here/)
  await press('button', 'Show')
  await sees(/Good is/)
  await press('button', 'Close')
  await press('tab', 'Where things are')
  await sees('Not set up')
}))

test('each App fits a phone, a desktop and a chat, light and dark, in several languages', async () => {
  const looks = [{ language: 'de' }, { language: 'fr', theme: 'dark' }, { language: 'ja', width: 320 }, { width: 1280, height: 860, language: 'pt-BR' }, { place: 'chat', input: { example: true }, language: 'es', height: 260 }]
  await Promise.all(names.map(async name => {
    for (const options of looks) await use(name, options, async ({ page }) => {
      const [wide, room] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
      assert.ok(wide <= room, `${name} is ${wide} wide in ${room}: ${JSON.stringify(options)}`)
    })
  }))
})

test('no page has said an error', () => assert.deepEqual(shop.errors, []))

test('a business without anything opens each App with its first step', async () => {
  const full = shop; shop = await businessApps({ empty: true, build: false })
  try {
    await Promise.all(names.map(name => use(name, {}, ({ page }) => page.getByRole('button').first().waitFor())))
    assert.deepEqual(shop.errors, [])
  } finally { await shop.close(); shop = full }
})
