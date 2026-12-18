// Run the content script against an offline compose fixture without installing the extension.
import assert from 'node:assert/strict'
import { launchBrowser } from './playwright-path.mjs'

const { browser } = await launchBrowser('chromium')
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<input name="from" value="a@example.test"><div contenteditable="true" aria-label="Message Body">Draft</div>' }))
  await page.goto('http://127.0.0.1/?site=gmail')
  await page.evaluate(() => {
    const sigfree = { defaultProfile: '', signatures: { work: { html: '<b>Work signature</b>' } },
      rules: [{ address: 'b@example.test', profile: 'work' }] }
    window.chrome ??= {}
    window.chrome.storage = { local: { get: (_, done) => queueMicrotask(() => done({ sigfree })) }, onChanged: { addListener(fn) { window.disableSite = () => fn({ sigfree: { newValue: { ...sigfree, sites: { gmail: false } } } }) } } }
  })
  await page.addScriptTag({ path: new URL('../extension/content.js', import.meta.url).pathname })
  const body = page.locator('[data-sigfree-done]')
  const block = body.locator('[data-sigfree-signature]')
  const switchTo = async address => {
    await page.locator('input').fill(address)
    await page.locator('input').dispatchEvent('change')
  }
  assert.equal(await body.innerText(), 'Draft')
  await switchTo('b@example.test')
  assert.equal(await block.innerText(), 'Work signature')
  await switchTo('a@example.test')
  await block.waitFor({ state: 'detached' })
  assert.equal(await body.innerText(), 'Draft')
  await switchTo('b@example.test')
  await block.evaluate(el => { el.textContent = 'Edited' })
  await switchTo('a@example.test')
  await page.waitForTimeout(850)
  assert.equal(await block.innerText(), 'Edited')
  await switchTo('b@example.test')
  await page.waitForTimeout(850)
  await block.evaluate(el => { el.innerHTML = '<b>Work signature</b>' })
  await page.evaluate(() => window.disableSite())
  await switchTo('a@example.test')
  await page.waitForTimeout(850)
  assert.equal(await block.innerText(), 'Work signature')
  console.log('PASS: sender changes with no default preserve draft text and manual edits')
} finally { await browser.close() }
