// "Which AI should I use?": every way to add one, a program that takes long to install, and coming back.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require('playwright')
const { aiFixture } = require('./ai-fixture.cjs')
const { startFixture } = require('./controller-fixture.cjs')
const { choose, signIn } = require('./sign-in.cjs')

async function run() {
  const root = path.resolve(__dirname, '../..'), out = path.join(root, 'test-results/setup-ai')
  await fs.mkdir(out, { recursive: true })
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
  const errors = []
  let page, fixture, ai
  const shot = name => page.screenshot({ path: path.join(out, name + '.png') })
  const intro = () => page.locator('dialog.intro'), row = name => intro().getByRole('region', { name, exact: true })
  const button = (name, scope = intro()) => scope.getByRole('button', { name, exact: true })
  const heading = name => intro().getByRole('heading', { name, exact: true }).waitFor()
  const fits = async name => {
    const over = await intro().evaluate(dialog => ({ wide: [dialog, ...dialog.querySelectorAll('.intro-scene, .intro-plan, .intro-plan-row')].filter(box => box.scrollWidth > box.clientWidth + 1).map(box => box.className), footer: dialog.querySelector('footer').getBoundingClientRect().bottom - innerHeight }))
    assert.deepEqual(over.wide, [], name); assert.ok(over.footer <= 1, name)
  }
  async function open(options) {
    ai = aiFixture(); fixture = await startFixture({ webRoot: path.join(root, 'frontend/dist'), newcomer: true, ai })
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', ...options })
    page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
    await page.goto(fixture.origin); await signIn(page); await intro().waitFor()
  }
  async function toAI(kind) { await intro().getByRole('button', { name: kind }).click(); await button('Continue').click(); await intro().getByRole('region', { name: 'ChatGPT', exact: true }).waitFor() }
  const close = async () => { await page.context().close(); await fixture.close() }
  try {
    // A firm with a Claude plan. The kind must be chosen, and is saved before anything else.
    await open()
    await page.waitForTimeout(700); await shot('1-kind'); assert.ok(await button('Continue').isDisabled())
    await intro().getByRole('button', { name: /My business/ }).click(); await page.waitForTimeout(400); await shot('1-kind-chosen'); await fits('kind')
    fixture.account.fail = true; await button('Continue').click(); await intro().getByText('Could not save this. Try again.').waitFor()
    fixture.account.fail = false; await button('Continue').click(); await heading('Which AI should I use?'); assert.equal(fixture.account.kind, 'business')
    await row('Claude').waitFor(); await page.waitForTimeout(600); await shot('2-ai'); await fits('ai'); assert.ok(await button('Continue').isDisabled())
    await row('Google').getByText('Google does not say clearly whether other apps may use this plan.').waitFor()
    await button('Sign in', row('Claude')).click(); await row('Claude').getByText('Installing Claude Code…').waitFor()
    await intro().getByText('You can go on while it gets ready.').waitFor(); assert.ok(await button('Continue').isEnabled()); await shot('2-installing')
    // The installation goes on while the page is loaded again, and the row finds it.
    await page.reload(); await intro().waitFor(); await toAI(/My business/); await row('Claude').getByText('Installing Claude Code…').waitFor()
    ai.advance('claude', { state: 'waiting', url: 'https://claude.example/sign-in', needsCode: true })
    await row('Claude').getByRole('link', { name: 'Open sign-in page' }).waitFor(); await row('Claude').getByLabel('Code or address from that page').waitFor(); await shot('2-code'); await fits('code')
    ai.advance('claude', { state: 'done' }, { plan: 'Max', name: 'maya@tintaprint.example' })
    await heading('I can think with Claude!'); await row('Claude').getByText('Max · maya@tintaprint.example').waitFor(); await page.waitForTimeout(400); await shot('2-claude')
    // One that did not work says why, and can be begun again.
    await button('Sign in', row('Google')).click(); ai.advance('agy', { state: 'failed', error: 'No plan was found for this account.' })
    await row('Google').getByText('No plan was found for this account.').waitFor(); await button('Start a new sign-in', row('Google')).click(); await row('Google').getByText('Installing Antigravity…').waitFor()
    assert.equal(ai.accounts.filter(item => item.account.cli === 'agy').length, 1, 'trying again makes no second account')
    await button('Cancel', row('Google')).click(); await button('Sign in', row('Google')).waitFor()
    // OpenCode signs in to the others.
    await button('Continue').waitFor(); await intro().getByRole('button', { name: /^Something else/ }).click(); await button('Sign in', row('GitHub Copilot')).waitFor(); await page.waitForTimeout(200); await shot('2-more')
    await button('Sign in', row('GitHub Copilot')).click(); ai.advance('opencode', { state: 'waiting', url: 'https://github.example/device', userCode: 'BAB4-BFD9' })
    await row('GitHub Copilot').getByText('BAB4-BFD9').waitFor(); assert.deepEqual(ai.accounts.at(-1).asked, { cli: 'opencode', service: 'github-copilot', answer: { deploymentType: 'github.com' }, name: 'GitHub Copilot' })
    ai.advance('opencode', { state: 'done' }); await row('GitHub Copilot').getByRole('img', { name: 'Ready' }).waitFor()
    await intro().getByRole('button', { name: /^Something else/ }).click(); await row('GitHub Copilot').waitFor(); assert.equal(await row('SuperGrok').count(), 0)
    // The look, then the chat with what a firm does first.
    await button('Continue').click(); await heading('Now make me yours'); await page.waitForTimeout(500); await shot('3-yours'); await fits('yours')
    await intro().getByLabel('Name', { exact: true }).fill('Luna'); await button('Direct').click(); await intro().getByText('Tuesday: two meetings clash. I’d move the second.', { exact: true }).waitFor()
    await button('Let’s go').click(); await intro().waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Set up my business', exact: true }).click(); assert.match(await page.locator('.composer textarea').inputValue(), /^Set up my business\./); await page.waitForTimeout(300); await shot('4-chat')
    await close()

    // Someone with ChatGPT, on a phone in the dark. Its first model and the default are chosen for them.
    await open({ viewport: { width: 375, height: 667 }, colorScheme: 'dark', reducedMotion: 'reduce' }); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    await page.waitForTimeout(400); await shot('narrow-kind'); await fits('narrow kind'); await toAI(/My own life/); await page.waitForTimeout(300); await shot('narrow-ai'); await fits('narrow ai')
    await button('Sign in', row('ChatGPT')).click(); await page.locator('.extension-auth-dialog').getByText('ABCD-1234').waitFor(); await shot('narrow-chatgpt')
    ai.finishChatGPT(); await page.locator('.extension-auth-dialog').getByRole('button', { name: 'Done', exact: true }).click()
    await heading('I can think with ChatGPT!'); await row('ChatGPT').getByText('maya@tintaprint.example', { exact: true }).waitFor()
    const [id, chat] = Object.entries(ai.endpoints)[0]; assert.deepEqual(chat.models, ['big', 'small']); assert.equal(ai.defaultEndpointId, id)
    await button('Continue').click(); await page.waitForTimeout(200); await shot('narrow-yours'); await fits('narrow yours'); await close()

    // A key beside a ChatGPT sign-in that was left: it is checked, and its model becomes the default.
    await open(); await toAI(/My own life/)
    await button('Sign in', row('ChatGPT')).click(); await page.locator('.extension-auth-dialog').getByText('ABCD-1234').waitFor(); await page.keyboard.press('Escape'); await page.locator('.extension-auth-dialog').waitFor({ state: 'detached' }); await intro().waitFor()
    await intro().getByRole('button', { name: /^Something else/ }).click(); await button('API key').click()
    await intro().getByLabel('API key', { exact: true }).fill('wrong'); await button('Continue', intro().locator('form')).click(); await intro().getByText('The provider did not accept this key.').waitFor(); await shot('key-wrong')
    await intro().getByLabel('API key', { exact: true }).fill('right'); await button('Continue', intro().locator('form')).click()
    await choose(intro().getByRole('combobox', { name: 'Model', exact: true }), 'writer-1'); await shot('key-model'); await button('Use this model').click(); await heading('I can think with OpenAI!')
    const [keyId, key] = Object.entries(ai.endpoints).find(([, item]) => item.name === 'OpenAI'); assert.deepEqual([key.models, key.protocol, ai.defaultEndpointId], [['writer-1'], 'responses', keyId])
    // OpenCode takes the keys of the other providers.
    await choose(intro().getByRole('combobox', { name: 'Provider', exact: true }), 'mistral'); await intro().getByLabel('API key', { exact: true }).fill('other'); await button('Continue', intro().locator('form')).click()
    await row('Mistral').getByText('Installing OpenCode…').waitFor(); assert.deepEqual(ai.accounts.at(-1).asked, { cli: 'opencode', service: 'mistral', apiKey: 'other', name: 'Mistral' })
    // And a model on your computer.
    await button('A model on your computer').click(); await button('Look for models').click(); await intro().getByText('I found none that is running.').waitFor()
    ai.programs = [{ id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'library/small:8b' }] }]
    await button('Look again').click(); await choose(intro().getByRole('combobox', { name: 'Model', exact: true }), '0/library/small:8b'); await shot('local'); await button('Use this model').click()
    await row('Ollama').waitFor(); assert.deepEqual(Object.values(ai.endpoints).find(item => item.name === 'Ollama').models, ['library/small:8b']); await close()

    // Nobody has to have one.
    await open(); await toAI(/My own life/); await button('I don’t have one yet').click(); await heading('Now make me yours'); await button('Let’s go').click()
    await page.getByRole('button', { name: 'Connect email', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Set up my business', exact: true }).count(), 0); await close()
    assert.deepEqual(errors, []); console.log('An AI can be added in every way, also while a program is still being installed.')
  } catch (error) { await shot('failure').catch(() => {}); throw error }
  finally { await browser.close(); await fixture?.close().catch(() => {}) }
}
run().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
