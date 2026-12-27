const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require('playwright')
const { startFixture } = require('./controller-fixture.cjs')
const { signIn, openSettings } = require('./sign-in.cjs')

async function run() {
  const root = path.resolve(__dirname, '../..')
  const fixture = await startFixture({ webRoot: path.join(root, 'frontend/dist') })
  const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  let view = { catalog: [{ pluginId: 'office', package: '@fixture/office', name: 'Office tools', version: '1.0.0', icon: '/assets/plugins/office/icon.svg', description: { en: 'Office', 'zh-CN': 'Office' }, maintainer: 'Fixture', license: 'MIT' }], settings: { packages: { '@fixture/office': { catalogId: 'office', version: '1.0.0', enabled: true } } }, status: { runtime: 'running', packages: [{ name: '@fixture/office', version: '1.0.0', present: true }], instances: [{ id: 'office', package: '@fixture/office', state: 'ready' }] } }
  await page.route('**/v1/settings/plugins*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) }))
  try {
    await page.goto(fixture.origin)
    await signIn(page, 'plugin-fixture')
    await openSettings(page, 'plug', 'Connectors')
    const details = page.getByRole('button', { name: 'Details of Office tools', exact: true })
    await details.click()
    await page.getByRole('switch', { name: 'Enable plugin' }).waitFor()
    assert.equal(await page.getByRole('switch').getAttribute('aria-checked'), 'true')
    await page.getByText('Plugin by Fixture', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'More options: Office tools' }).click()
    assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Uninstall'])
    await page.keyboard.press('Escape')

    view.status.instances[0].state = 'failed'
    fixture.emit('extensions.changed', {}, null)
    await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'false')
    let enableRequest
    await page.route('**/v1/settings/plugins/packages/**', route => {
      enableRequest = route.request().postDataJSON()
      view.status.instances[0].state = 'ready'
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) })
    })
    await page.getByRole('switch', { name: 'Enable plugin' }).click()
    await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true')
    assert.deepEqual(enableRequest, { enabled: true })

    view = { ...view, settings: { packages: {} }, status: { runtime: 'stopped', packages: [], instances: [{ id: 'office', package: '@fixture/office', state: 'installing' }] } }
    fixture.emit('extensions.changed', {}, null)
    const installing = page.getByRole('status').getByText('Installing…', { exact: true })
    await installing.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Install Office tools', exact: true }).count(), 0)
    assert.equal(await page.getByRole('switch').count(), 0)
    const out = path.join(root, 'test-results/plugin-recovery')
    await fs.mkdir(out, { recursive: true })
    await page.screenshot({ path: path.join(out, 'background-installing.png') })
    await page.reload()
    // The address survives a reload, and the list still shows what the server is doing.
    await installing.waitFor()

    view = { ...view, status: { runtime: 'stopped', packages: [], instances: [] } }
    fixture.emit('extensions.changed', {}, null)
    const install = page.getByRole('button', { name: 'Install Office tools', exact: true })
    await install.waitFor()
    assert.equal(await page.getByRole('switch').count(), 0)

    // One button installs and starts a plugin. Its menu uninstalls it again.
    let installRequest
    await page.route('**/v1/settings/plugins/packages', route => {
      installRequest = route.request().postDataJSON()
      view = { ...view, settings: { packages: { '@fixture/office': { catalogId: 'office', version: '1.0.0', enabled: true } } }, status: { runtime: 'running', packages: [{ name: '@fixture/office', version: '1.0.0', present: true }], instances: [{ id: 'office', package: '@fixture/office', state: 'ready' }] } }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) })
    })
    await install.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true')
    assert.deepEqual(installRequest, { pluginId: 'office' })
    await page.screenshot({ path: path.join(out, 'installed.png') })
    let removed = false
    await page.unroute('**/v1/settings/plugins/packages/**')
    await page.route('**/v1/settings/plugins/packages/**', route => {
      removed = route.request().method() === 'DELETE'
      view = { ...view, settings: { packages: {} }, status: { runtime: 'running', packages: [], instances: [] } }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) })
    })
    await page.getByRole('button', { name: 'More options: Office tools' }).click()
    await page.getByRole('menuitem', { name: 'Uninstall', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
    await install.waitFor()
    assert.equal(removed, true)

    // A search that finds nothing says so.
    await page.getByRole('searchbox', { name: 'Search connectors' }).fill('nothing like this')
    await install.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await fs.writeFile(path.join(out, 'browser-result.json'), JSON.stringify({ serverProgressWithoutRecord: true, survivesReload: true, failureReturnsToInstall: true, oneButtonInstall: true, uninstallFromMenu: true, failedActivationCanRetry: true, errors }, null, 2))
    console.log('Browser lifecycle passed: server progress without account record, reload, failed restore, one-button install and uninstall from the menu.')
  } finally { await browser.close(); await fixture.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
