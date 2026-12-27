// Choosing another server in the desktop app, between two pretend ones: a wrong address, the change, a restart, and back.
// Run after a build of the renderer: node desktop/scripts/server-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright')
const { startFixture } = require('./controller-fixture.cjs')

async function run() {
  const root = path.resolve(__dirname, '..'), shots = process.argv[2]
  const [first, second] = await Promise.all([startFixture(), startFixture()])
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-server-'))
  const { KAMI_DESKTOP_CONTROLLER: _, ...env } = process.env
  let app
  const open = async () => {
    app = await _electron.launch({ args: [root], env: { ...env, KAMI_DESKTOP_USER_DATA: profile } })
    const page = await app.firstWindow(); page.setDefaultTimeout(15000)
    await page.locator('.account-server strong').waitFor()
    return page
  }
  const shows = (page, origin) => page.locator('.account-server strong', { hasText: new URL(origin).host }).waitFor()
  try {
    // The choice is what a start reads, so this starts at the first server and not at a real one on this computer.
    await fs.writeFile(path.join(profile, 'desktop.json'), JSON.stringify({ server: first.origin, language: 'en' }))
    let page = await open()
    await shows(page, first.origin)
    await page.getByRole('button', { name: 'Change server' }).click()
    const address = page.getByLabel('Server address')
    await address.fill('http://kami.example.com'); await address.press('Enter')
    await page.getByText('Enter the full address of the server', { exact: false }).waitFor()
    await address.fill('http://127.0.0.1:9'); await page.getByRole('button', { name: 'Connect', exact: true }).click()
    await page.getByText('No Kami answers at this address.', { exact: false }).waitFor()
    if (shots) await page.screenshot({ path: path.join(shots, 'server-choice.png') })
    await address.fill(second.origin); await address.press('Enter')
    await shows(page, second.origin)
    await app.close()
    assert.equal(JSON.parse(await fs.readFile(path.join(profile, 'desktop.json'), 'utf8')).server, second.origin)
    page = await open()
    await shows(page, second.origin)
    console.log('server smoke passed')
  } finally {
    await app?.close().catch(() => {})
    await Promise.all([first.close(), second.close()]); await fs.rm(profile, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exit(1) })
