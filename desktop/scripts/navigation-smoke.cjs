const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')
const { launch } = require('./electron.cjs')
const { startNavigationFixture } = require('./navigation-fixture.cjs')
const { choose, signIn, openSettings } = require('./sign-in.cjs')
async function run() {
  const root = path.resolve(__dirname, '../..'), out = path.join(root, 'test-results/navigation-redesign')
  await fs.mkdir(out, { recursive: true })
  const fixture = await startNavigationFixture(), profile = await fs.mkdtemp(path.join(os.tmpdir(), 'navigation-'))
  let browser, app, page
  const native = process.env.NAVIGATION_NATIVE_DESKTOP === '1', mode = native ? 'desktop' : 'web', errors = [], checks = []
  try {
    if (native) {
      app = await launch({ args: [path.join(root, 'desktop')], env: { ...process.env, KAMI_DESKTOP_USER_DATA: profile, KAMI_DESKTOP_CONTROLLER: fixture.origin } })
      page = await app.firstWindow()
    } else {
      browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
      page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })
      await page.goto(fixture.origin)
    }
    if (native) { await page.evaluate(() => localStorage.setItem('kami.desktop-language','en')); await page.reload(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280,900)) }
    page.setDefaultTimeout(15000)
    console.log(mode, 'opened connection screen')
    page.on('pageerror', error => errors.push(error.message))
    await signIn(page, 'marlo')
    console.log(mode, 'connected')
    await page.getByRole('button', { name: 'Apps', exact: true }).click()
    console.log(mode, 'opened Apps')
    await page.getByRole('heading', { name: 'A place for your everyday things' }).waitFor()
    assert.equal(await page.locator('#chat-sidebar').isVisible(), true)
    const catalog = await page.locator('.apps-catalog').boundingBox()
    assert.ok(Math.abs(catalog.x - (await page.locator('#chat-sidebar').boundingBox()).width) < 2)
    checks.push('The catalog of apps stands beside the sidebar')
    const all = () => page.locator('.app-catalog-back').click()
    await page.screenshot({ path: path.join(out, mode + '-apps-empty.png') })
    await page.locator('.app-entry').filter({ hasText: 'Family Dashboard' }).click()
    await page.frameLocator('iframe.app-frame').getByRole('heading', { name: 'Family Dashboard' }).waitFor()
    await page.screenshot({ path: path.join(out, mode + '-apps-selected.png') })
    assert.equal(await page.locator('.apps-catalog').isVisible(), false, 'an open app has the page to itself')
    await all(); await page.locator('.app-entry').filter({ hasText: 'Chess Training' }).click()
    await page.frameLocator('iframe.app-frame').getByRole('heading', { name: 'Chess Training' }).waitFor()
    assert.equal(await page.locator('.app-toolbar-title strong').innerText(), 'Chess Training')
    assert.equal(new URL(page.url()).pathname, '/apps/' + fixture.apps[1].id)
    await page.reload()
    await page.frameLocator('iframe.app-frame').getByRole('heading', { name: 'Chess Training' }).waitFor()
    assert.equal(await page.getByLabel('Account name', { exact: true }).count(), 0)
    checks.push('Switching apps updates title, iframe and route')
    await all()
    for (const [type, icon] of [['travel', 'map'], ['unknown-category', 'layers-2'], ['game', 'chess-knight']]) {
      fixture.apps[1].type = type
      await page.getByRole('button', { name: 'Reload', exact: true }).click()
      await page.locator('.app-entry').filter({ hasText: 'Chess Training' }).locator('svg.lucide-' + icon).waitFor()
    }
    checks.push('Business type determines the icon independently of the title, with an unknown-type fallback')
    await page.getByLabel('Search apps', { exact: true }).fill('Scotland')
    assert.equal(await page.locator('.app-entry').count(), 1)
    await page.getByLabel('Search apps', { exact: true }).fill('no-match-983')
    await page.getByText('No matching apps.', { exact: true }).waitFor()
    await page.getByLabel('Search apps', { exact: true }).fill('')
    await page.locator('.app-entry').nth(20).waitFor()
    assert.deepEqual(await page.locator('.app-entry').allInnerTexts(), fixture.apps.map(row => row.title))
    checks.push('Catalog search and empty state work, and clearing the search lists every app')
    await page.locator('.app-entry').filter({ hasText: 'Chess Training' }).click()
    await page.getByRole('button', { name: 'App actions', exact: true }).click()
    await page.getByRole('button', { name: 'Pin', exact: true }).click()
    await page.locator('.app-entry').filter({ hasText: 'Chess Training' }).getByLabel('Pinned', { exact: true }).waitFor({ state: 'attached' })
    assert.equal(fixture.apps[1].pinned, true)
    checks.push('App actions remain functional in the compact overflow menu')
    const speak = async id => {
      await openSettings(page, 'sliders-horizontal')
      await choose(page.locator('.language-settings .select-trigger'), id); await page.waitForFunction(id => document.documentElement.lang === id, id)
    }
    await speak('zh-CN'); await page.locator('.settings-back').click()
    await page.locator('.app-toolbar-title strong').waitFor(); await page.getByRole('button', { name: '返回', exact: true }).waitFor()
    assert.equal(await page.locator('.app-toolbar-title strong').innerText(), 'Chess Training')
    await page.screenshot({ path: path.join(out, mode + '-apps-zh.png') })
    checks.push('Chinese interface labels preserve original App names')
    await speak('en')
    for (const [row, name] of [['nav', 'AI'], ['pages', 'Web search'], ['nav', 'Accounts'], ['pages', 'Channels']]) {
      await page.locator('.settings-' + row).getByRole('button', { name, exact: true }).press('Enter')
      await page.locator('.settings-' + row + ' [aria-current]').filter({ hasText: name }).waitFor()
      assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), name)
    }
    checks.push('A settings tab keeps the keyboard focus')
    await page.getByRole('button', { name: 'Apps', exact: true }).click()
    await page.locator('.app-entry').filter({ hasText: 'Chess Training' }).click()
    if (!native) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.locator('.app-entry').filter({ hasText: 'Family Dashboard' }).click()
      await page.frameLocator('iframe.app-frame').getByRole('heading', { name: 'Family Dashboard' }).waitFor()
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({ path: path.join(out, 'web-narrow-space.png') })
      checks.push('Narrow Web switches between catalog and content without overflow')
    }
    assert.deepEqual(errors, [])
    await fs.writeFile(path.join(out, mode + '-checks.json'), JSON.stringify({ checks, errors, catalog, realNativeWindow: native }, null, 2))
    console.log(mode, checks)
  } catch (error) { await page?.screenshot({path:path.join(out,mode+'-failure.png')}).catch(()=>{}); throw error } finally { await app?.close(); await browser?.close(); await fixture.close(); await fs.rm(profile, { recursive: true, force: true }) }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
