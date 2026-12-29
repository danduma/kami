// The quick window in the real desktop app: calls it, asks something, goes on in Kami, and chooses other keys.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const os = require('node:os')
const { launch } = require('./electron.cjs')
const { startFixture } = require('./controller-fixture.cjs')
const { signIn, openSettings } = require('./sign-in.cjs')

async function run() {
  const fixture = await startFixture(), profile = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-quick-smoke-')), errors = []
  const output = path.resolve(process.env.DESKTOP_QA_OUTPUT || 'test-results/quick')
  await fs.mkdir(output, { recursive: true })
  let app, small
  const watch = page => { page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message)); return page }
  const shot = name => small.screenshot({ path: path.join(output, name + '.png') })
  const call = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.label === 'File').submenu.items.find(item => item.label === 'Quick Window').click())
  const state = () => app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/quick')); return win && { visible: win.isVisible(), focused: win.isFocused(), ...win.getBounds() } })
  const until = async (check, what) => { for (let tries = 0; tries < 60; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)) } assert.fail(what + ': ' + JSON.stringify(await state())) }
  try {
    app = await launch({ args: [path.resolve('.')], env: { ...process.env, KAMI_DESKTOP_USER_DATA: profile, KAMI_DESKTOP_CONTROLLER: fixture.origin } })
    const page = watch(await app.firstWindow())
    await page.evaluate(() => { localStorage.setItem('kami.desktop-language', 'en') }); await page.reload()
    await page.locator('input[autocomplete=username]').waitFor()
    ;[small] = await Promise.all([app.waitForEvent('window'), call()]); watch(small)
    await small.getByText('Sign in to Kami first.').waitFor(); await shot('signed-out')
    await small.keyboard.press('Escape'); await until(async () => !(await state()).visible, 'Escape closes it')

    await signIn(page); await page.getByText('desktop-plan.txt', { exact: true }).waitFor()
    await call(); const box = small.locator('textarea'); await box.waitFor(); await until(async () => (await state()).visible, 'it comes back')
    await until(() => box.evaluate(field => field === document.activeElement), 'one can write at once')
    assert.equal(await small.getByText('desktop-plan.txt').count(), 0, 'what was said before is not shown')
    await small.waitForTimeout(300); const low = await state(); await shot('empty')
    assert.ok(low.height <= 56, 'only a bar: ' + low.height); assert.equal(await small.locator('.quick-foot, .chat-input > :not(.composer)').count(), 0, 'nothing else is on it')
    await box.fill('What is on tomorrow?'); await shot('written'); await box.press('Enter')
    await small.getByText('Streaming reply received.', { exact: true }).last().waitFor(); await small.waitForTimeout(400); await shot('answered')
    const high = await state(); assert.ok(high.height > low.height && high.height <= 640, JSON.stringify([low, high]))
    await page.locator('.transcript-scroll').getByText('What is on tomorrow?').last().waitFor() // Next to the name of the app in front, if there is one.

    // What is written goes along to Kami, and the window begins anew.
    await box.fill('and the day after'); await small.getByRole('button', { name: /^Open in Kami/ }).click()
    await until(async () => !(await state()).visible, 'it goes'); await until(async () => await page.locator('textarea').inputValue() === 'and the day after', 'the text goes along')
    await call(); await until(async () => (await state()).visible, 'it comes again'); await small.waitForTimeout(400)
    assert.equal(await box.inputValue(), ''); assert.equal(await small.getByText('Streaming reply received.').count(), 0)
    await until(async () => Math.abs((await state()).height - low.height) < 3, 'it is small again')

    // Over another app it says which one, and that app stays in front.
    if (process.platform === 'darwin') {
      await small.keyboard.press('Escape')
      const front = () => { const run = (...args) => execFileSync('/usr/bin/lsappinfo', args, { encoding: 'utf8' }); return run('info', '-only', 'name', run('front').trim()) }
      await app.evaluate(({ app }) => app.hide()); await small.waitForTimeout(700)
      const before = front(); await call(); await until(async () => (await state()).visible, 'it opens over another app'); await small.waitForTimeout(500)
      console.log('In front: ' + before.trim() + ' and then ' + front().trim())
      if (!/"(Electron|Kami)"/i.test(before)) { await small.getByRole('button', { name: 'Add attachments' }).click(); await small.getByText('Say that I am in').click(); await small.locator('.about-chip').waitFor(); assert.equal(front(), before, 'the other app stays in front') }
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('/quick')).isVisible()), false, 'Kami itself stays away')
      if (process.env.QUICK_LOOK) await shot('over')
      await small.keyboard.press('Escape'); await app.evaluate(({ app }) => app.emit('activate'))
    }

    await page.bringToFront(); await openSettings(page, 'sliders-horizontal')
    const section = page.locator('.settings-general section', { hasText: 'Quick window' }); await section.scrollIntoViewIfNeeded()
    await section.getByRole('button').first().click(); await page.keyboard.press('Control+Alt+F7')
    await until(async () => JSON.parse(await fs.readFile(path.join(profile, 'desktop.json'), 'utf8')).quick === 'Control+Alt+F7', 'other keys are kept')
    await page.screenshot({ path: path.join(output, 'settings.png') })
    await section.getByRole('button', { name: 'Turn off' }).click(); await section.getByText('No keys').waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS: the quick window, its answer, Kami with what was written, and its keys')
  } catch (error) {
    if (small) await shot('failure').catch(() => {})
    throw error
  } finally { if (app) await app.close(); await fixture.close(); await fs.rm(profile, { recursive: true, force: true }) }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
