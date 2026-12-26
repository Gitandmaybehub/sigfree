import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { launchBrowser } from './playwright-path.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='
const initial = `<div><p>Alpha Beta</p><p>Move here</p><img src="${pixel}" width="80" alt="Profile"></div>`
// Start the browser first: if no Playwright copy can start one, nothing else is left running.
const { browser } = await launchBrowser('chromium')
const server = await createServer({ root, configFile: false, plugins: [react(), {
  name: 'freeform-test-page',
  configureServer(vite) {
    vite.middlewares.use('/freeform-test', async (_req, res) => {
      const html = await vite.transformIndexHtml('/freeform-test', `<html><body><div id="root"></div><script type="module">
        import React, {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import Editor from '/src/components/FreeformEditor.tsx';
        import {sanitizeSignatureHtml,signatureHtmlToText} from '/src/lib/freeform.ts';
        window.sanitize = sanitizeSignatureHtml; window.toText = signatureHtmlToText;
        function App(){const [html,setHtml]=useState(${JSON.stringify(initial)});window.lastHtml=html;window.setHtml=setHtml;return React.createElement(Editor,{html,onChange:setHtml})}
        createRoot(document.getElementById('root')).render(React.createElement(App));
      </script></body></html>`)
      res.setHeader('Content-Type', 'text/html'); res.end(html)
    })
  },
}], server: { host: '127.0.0.1', port: 0 } })
try {
  await server.listen()
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/freeform-test`)
  const editor = page.getByRole('textbox', { name: 'Freeform signature editor' })
  await editor.locator('p').first().waitFor({ timeout: 10000 })
  const clean = await page.evaluate(() => window.sanitize('<table width="520" style="width:520px;table-layout:fixed;padding:12px;border:1px solid #ddd;color:#123456;font-family:Georgia"><tr><td><script>window.bad=1</script><svg onload="window.bad=1"></svg><a href="javascript:alert(1)">Safe</a><img src="data:image/svg+xml;base64,PHN2Zz4=" onerror="window.bad=1"><b onclick="window.bad=1" style="position:fixed;background:image-set(\'https://host.test/a\' 1x)">Text</b></td></tr></table>'))
  assert.ok(!/script|onload|onerror|onclick|javascript|image-set|position|<svg/.test(clean), clean)
  assert.ok(clean.includes('width="520"') && clean.includes('table-layout: fixed') && clean.includes('padding: 12px') && clean.includes('border-width: 1px') && clean.includes('border-style: solid'), clean)
  assert.equal(await page.evaluate(() => window.toText('<p>One</p><p>Two <a href="https://host.test">Website</a></p>')), 'One\nTwo Website (https://host.test/)')
  await editor.locator('p').first().evaluate(node => { const range = document.createRange(); range.setStart(node.firstChild, 5); range.collapse(true); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); node.closest('[contenteditable]').focus() })
  await page.keyboard.type(' first')
  assert.equal(await editor.locator('p').first().textContent(), 'Alpha first Beta')
  await editor.locator('p').first().evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
  await page.getByRole('button', { name: 'Bold', exact: true }).click()
  await page.getByLabel('Selection text size').selectOption('20')
  await page.getByLabel('Selection font').selectOption({ label: 'Georgia' })
  assert.ok(/font-weight: bold|<b>/.test(await page.evaluate(() => window.lastHtml)))
  assert.ok((await page.evaluate(() => window.lastHtml)).includes('font-size: 20px'))
  assert.ok((await page.evaluate(() => window.lastHtml)).includes('Georgia'))
  // The same size and font again, on other text. Each pick has to work.
  await editor.locator('p').nth(1).evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
  assert.equal(await page.getByLabel('Selection text size').inputValue(), '')
  assert.equal(await page.getByLabel('Selection font').inputValue(), '')
  await page.getByLabel('Selection text size').selectOption('20')
  await page.getByLabel('Selection font').selectOption({ label: 'Georgia' })
  const again = await editor.locator('p').nth(1).evaluate(node => { const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); const style = getComputedStyle(walker.nextNode().parentElement); return [style.fontSize, style.fontFamily] })
  assert.equal(again[0], '20px'); assert.match(again[1], /Georgia/)
  // Selected text dragged to a new spot moves there. It must not leave a second copy behind.
  const spots = await editor.evaluate(node => {
    const find = word => { const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); while (walker.nextNode()) { const at = walker.currentNode.data.indexOf(word); if (at >= 0) return [walker.currentNode, at] } }
    const [from, start] = find('Beta'), [to, begin] = find('here')
    const word = document.createRange(); word.setStart(from, start); word.setEnd(from, start + 4)
    const target = document.createRange(); target.setStart(to, begin); target.setEnd(to, begin + 4)
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(word)
    const a = word.getBoundingClientRect(), b = target.getBoundingClientRect()
    return { from: [a.left + a.width / 2, a.top + a.height / 2], to: [b.right - 1, b.top + b.height / 2] }
  })
  await page.mouse.move(...spots.from); await page.mouse.down()
  // On a Mac, text is dragged only after a short press. Moving sooner starts a new selection.
  await page.waitForTimeout(300)
  await page.mouse.move(spots.from[0] + 12, spots.from[1] + 6, { steps: 4 }); await page.mouse.move(...spots.to, { steps: 8 }); await page.mouse.up()
  assert.equal((await editor.textContent()).split('Beta').length - 1, 1, 'dragged text is there once')
  assert.match(await editor.locator('p').nth(1).textContent(), /Move here\s*Beta/)
  assert.ok(!(await editor.locator('p').first().textContent()).includes('Beta'))
  await editor.locator('img').click()
  await page.getByLabel('Picture width', { exact: true }).fill('140')
  await page.getByLabel('Picture width', { exact: true }).dispatchEvent('input')
  assert.equal(await editor.locator('img').getAttribute('width'), '140')
  await editor.locator('img').dragTo(editor.locator('p').nth(1))
  assert.equal(await editor.locator('img').count(), 1)
  assert.equal(await editor.locator('p').nth(1).locator('img').count(), 1)
  await editor.evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node); range.collapse(false); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    const data = new DataTransfer(); data.setData('text/html', '<p onclick="window.bad=1">Pasted<script>window.bad=1</script><img src="javascript:alert(1)" onerror="window.bad=1"></p>')
    node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  assert.ok((await editor.textContent()).includes('Pasted'))
  assert.ok(!/script|onclick|onerror|javascript/.test(await editor.innerHTML()))
  assert.equal(await page.evaluate(() => window.bad), undefined)
  assert.deepEqual(errors, [])
  console.log('PASS: sanitized paste, styles, text export, caret persistence, text formatting, image resizing, and moving images and text')
} finally { await browser.close(); await server.close() }
