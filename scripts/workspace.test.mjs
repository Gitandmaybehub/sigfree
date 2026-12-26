// End-to-end release check. A loopback fixture with its own storage and mock Mail, never the installed service.
// Run after a build: node scripts/workspace.test.mjs [chromium|webkit]. Optional SIGFREE_SHOTS directory.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './playwright-path.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening')
const port = probe.address().port; await new Promise(r => probe.close(r))
assert.notEqual(port, 8793)
const base = `http://127.0.0.1:${port}`
const fixture = spawn(process.execPath, [join(root,'scripts/sandbox.mjs'), String(port)], { cwd:root, env:{...process.env, SANDBOX_STORAGE:'ready', SANDBOX_ONLINE:'', SANDBOX_LOCAL_MEDIA:process.env.SIGFREE_QA_PHOTO || process.env.SIGFREE_QA_LOGO ? '' : '1', SANDBOX_DIST:resolve(root, process.env.SANDBOX_DIST || 'dist')}, stdio:['ignore','pipe','inherit'] })
const closed = once(fixture, 'exit'); let browser
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64')
const engine = process.argv[2] || 'chromium'
const shots = process.env.SIGFREE_SHOTS
const pause = ms => new Promise(r => setTimeout(r, ms))
const header = { 'Content-Type':'application/json','Origin':base,'X-Sigfree-Upload':'1' }
const endpoint = async (name, body) => {
  const r = await fetch(base+'/api/'+name,body ? {method:'PUT',headers:header,body:JSON.stringify(body)} : {}); assert.ok(r.ok,`${name} ${r.status}`); return r.json()
}
const untilSaved = async test => {
  const end = Date.now()+8000
  do { const value = await endpoint('webmail-signature'); if (test(value)) return value; await pause(65) } while (Date.now()<end)
  throw Error('Timed out waiting for the saved add-on change')
}
const log = text => console.log(`${engine}: ${text}`)
try {
  await Promise.race([once(fixture.stdout,'data'), closed.then(()=>{throw Error('Test copy stopped')})]);
  const legacy = '<table><tr><td>Existing installed signature</td></tr></table>'
  ;({browser} = await launchBrowser(engine))
  const context = await browser.newContext({viewport:{width:1440,height:900}})
  if (shots) await mkdir(shots,{recursive:true})
  const photos = {}; for (const name of ['photo','logo']) if (process.env['SIGFREE_QA_'+name.toUpperCase()]) photos[name] = await readFile(process.env['SIGFREE_QA_'+name.toUpperCase()])
  // Intercept external pictures only. Routing loopback requests through Playwright can make WebKit report a spurious access-control error on reload.
  if (Object.keys(photos).length) await context.route(/^https:\/\//, async route => {
    const u = new URL(route.request().url()); if(u.origin===base) return route.continue()
    if(u.hostname==='signature.example' && photos[u.pathname.slice(1)]) return route.fulfill({contentType:u.pathname==='/photo'?'image/jpeg':'image/png',body:photos[u.pathname.slice(1)]})
    if(u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/gh/tester/')) {
      const r=await fetch(`${base}/__fake-picture?url=${encodeURIComponent(u.href)}`); if(r.ok) return route.fulfill({contentType:r.headers.get('content-type'),body:Buffer.from(await r.arrayBuffer())})
    }
    await route.fulfill({contentType:'image/png',body:png})
  })
  await context.addInitScript(() => {
    // A clipboard belonging only to this test. Never replace the Mac owner's clipboard.
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async items=>{const item=items[0]; window.testCopy={html:await (await item.getType('text/html')).text(),text:await (await item.getType('text/plain')).text()}},writeText:async text=>{window.testCopy={text}}}})
  })
  const page = await context.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message)); page.setDefaultTimeout(5500)
  const nav = label => page.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:label,exact:true})
  await page.goto(base + '/#install')
  const addonButton = page.getByRole('button', { name: 'Gmail, Outlook and iCloud.com in Chrome', exact: true })
  await addonButton.waitFor()
  if (await addonButton.getAttribute('aria-expanded') !== 'true') await addonButton.click()
  const defaultChoice = page.getByRole('combobox', { name: 'Default signature' })
  assert.equal(await defaultChoice.inputValue(), '')
  await defaultChoice.selectOption('work')
  await untilSaved(s => s.defaultProfile === 'work')
  await page.goto('about:blank')
  await endpoint('webmail-signature',{profile:'work',html:legacy})
  await page.goto(base); await page.locator('.edit-paper [data-part="name"]').first().waitFor(); await pause(2250)
  assert.equal((await endpoint('webmail-signature')).html,legacy); assert.equal((await endpoint('state')).state,null)
  await page.waitForLoadState('networkidle'); await page.reload(); await page.locator('.edit-paper').waitFor(); assert.equal((await endpoint('webmail-signature')).html,legacy)
  log('Opening and reloading a fresh browser preserves the installed legacy signature and does not back up presets')
  await page.evaluate(({picture,logo})=>{
    const data={name:'Jordan Lee',title:'Founder',company:'Lee Studio',email:'jordan@example.com',website:'example.com',photoUrl:picture,logoUrl:logo,socials:{instagram:'https://www.instagram.com/example',facebook:'https://www.facebook.com/example'},cta:{text:'Book a call',url:'https://example.com/book'}}
    localStorage.setItem('sigfree.data.v3',JSON.stringify(data));localStorage.setItem('sigfree.style.v3','{}');localStorage.setItem('sigfree.app-settings.v1',JSON.stringify({saveDelay:50,serverSaveDelay:500,iconDelay:200,checkPictures:false,motion:'off'}));
    localStorage.setItem('sigfree.install-open.v1',JSON.stringify({mail:false,addon:false,copy:true,files:false,pictures:false}));
  },{picture:photos.photo?'https://signature.example/photo':'',logo:photos.logo?'https://signature.example/logo':''})
  await page.waitForLoadState('networkidle'); await page.reload(); await page.locator('.edit-paper [data-part="name"]').first().waitFor(); await page.evaluate(()=>document.fonts.ready); await pause(1000)
  for(const [width,height] of [[1920,1000],[960,900],[480,844],[390,844]]){
    await page.setViewportSize({width,height});
    for(const [route,selector] of [['Edit','.edit-paper'],['Install','.install-paper'],['Settings','.settings h1, .set-page h1, h1']]) {
      await nav(route).click(); await page.locator(selector).first().waitFor({state:'attached'}); await page.waitForFunction(s=>document.querySelector('main')?.querySelector(s),selector); await pause(100)
      const m=await page.evaluate(()=>{const nav=document.querySelector('.nav').getBoundingClientRect(), brand=document.querySelector('.brand').getBoundingClientRect(), header=document.querySelector('.topbar').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,tabTop:nav.top,tabBottom:nav.bottom,tabLeft:nav.left,brandRight:brand.right,headerBottom:header.bottom}})
      assert.ok(m.overflow<=1,`${route} ${width} overflow ${m.overflow}`); if(width<=640){assert.ok(m.tabLeft>=m.brandRight && m.tabTop>=0 && m.tabBottom<=m.headerBottom+1,`${route} mobile navigation overlaps content ${JSON.stringify(m)}`)}
      if(shots && (width===1920 || width===390 || width===960)) await page.screenshot({path:join(shots,`${engine}-${route.toLowerCase()}-${width}.png`),animations:'disabled'})
    }
  }
  log('Edit, Install, Settings fit 1920, 960, 480 and 390 pixels; small-window navigation has its own space above the form')
  const light=page.getByRole('group',{name:'Appearance'}).getByRole('button',{name:'Light'}); await light.click(); assert.equal(await page.locator('html').getAttribute('data-theme'),'light')
  await page.getByPlaceholder('Find a setting').fill('accent'); await page.getByRole('textbox',{name:'Accent',exact:true}).waitFor(); await page.getByPlaceholder('Find a setting').fill('');
  if(shots) await page.screenshot({path:join(shots,`${engine}-settings-light.png`)})
  await page.getByRole('group',{name:'Appearance'}).getByRole('button',{name:'Dark'}).click();
  await page.setViewportSize({width:1440,height:900}); await nav('Edit').click();
  await page.locator('#section-box .section-toggle').click()
  const color = page.getByRole('textbox', { name: 'Box color', exact: true })
  await color.pressSequentially('#087f79')
  assert.equal(await color.inputValue(), '#087f79')
  await color.fill(''); await color.blur(); await pause(1000)
  // The slider keeps focus after a change, and Command Z still has to undo it.
  const widthSlider = page.locator('#section-box').getByRole('slider', { name: 'Signature width', exact: true })
  const widthBefore = await widthSlider.inputValue()
  await widthSlider.focus(); await page.keyboard.press('ArrowRight')
  assert.notEqual(await widthSlider.inputValue(), widthBefore)
  await page.keyboard.press('Meta+z')
  await page.waitForFunction(([slider, value]) => slider.value === value, [await widthSlider.elementHandle(), widthBefore])
  // On Settings the same keys after a slider must not undo a signature that is out of sight.
  const savedStyle = () => page.evaluate(() => localStorage.getItem('sigfree.style.v3'))
  await widthSlider.press('ArrowRight'); await pause(1000)
  const styleBefore = await savedStyle()
  await nav('Settings').click(); await page.locator('main').getByRole('slider').first().press('ArrowRight'); await page.keyboard.press('Meta+z'); await pause(500)
  assert.equal(await savedStyle(), styleBefore)
  await nav('Edit').click(); await page.getByRole('button', { name: 'Undo (Command Z)', exact: true }).click()
  const find = page.getByRole('searchbox')
  await find.fill('colors')
  await page.locator('#section-colors .row').first().waitFor()
  await find.fill('')
  const menu=page.locator('.edit-bar .menu-button'); await menu.click(); await page.getByRole('menuitem',{name:'Duplicate',exact:true}).click();
  const dialog=page.getByRole('dialog'); await dialog.locator('input').fill('QA copy'); await dialog.locator('[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('.edit-bar .menu-button')?.textContent.includes('QA copy'));
  await menu.click();await page.getByRole('menuitem',{name:'Delete',exact:true}).click(); const confirm=page.getByRole('alertdialog');await confirm.waitFor();assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Cancel'); await page.keyboard.press('Escape'); await confirm.waitFor({state:'detached'});
  await pause(750);assert.equal((await endpoint('webmail-signature')).html,legacy);const state=await endpoint('state');assert.ok(state.state.workspace.profiles.some(p=>p.label==='QA copy'));
  log('Old browser keys migrate, profile edits back up, and Cancel keeps a signature; other edits leave webmail unchanged')
  await nav('Install').click(); await page.locator('.install-copy').waitFor(); const groups=page.getByRole('radiogroup',{name:'Mail app'});
  await groups.getByRole('radio',{name:'Gmail',exact:true}).click(); await page.getByRole('button',{name:'Copy signature',exact:true}).click();
  await page.waitForFunction(()=>window.testCopy?.html?.includes('<table') && window.testCopy.text.includes('\n')); assert.ok((await page.evaluate(()=>window.testCopy.text)).includes('https://example.com/book'));
  await groups.getByRole('radio',{name:'iCloud.com text'}).click(); await page.getByRole('button',{name:'Copy signature',exact:true}).click(); await page.waitForFunction(()=>window.testCopy && !window.testCopy.html && window.testCopy.text.includes('Lee Studio'));
  await page.getByRole('button',{name:'Files',exact:true}).click(); const download=page.waitForEvent('download'); await page.getByRole('button',{name:'Download HTML file'}).click();assert.match((await download).suggestedFilename(),/\.html$/)
  await page.getByRole('button',{name:'Gmail, Outlook and iCloud.com in Chrome',exact:true}).click(); await page.getByRole('switch',{name:'Add to Gmail',exact:true}).click(); await untilSaved(s=>s.sites.gmail); assert.equal((await endpoint('webmail-signature')).html,legacy);
  await page.getByRole('button',{name:'Use this signature as default'}).click();const saved=await untilSaved(s=>s.defaultProfile.startsWith('p-')); assert.equal(saved.signatures.work.html,legacy);assert.ok(saved.html.includes('Book a call'),JSON.stringify({selected:saved.defaultProfile,label:saved.signatures[saved.defaultProfile]?.label,preview:saved.html.replace(/<[^>]+>/g,' ').slice(-600),profileIds:Object.keys(saved.signatures)}));
  await nav('Edit').click();await page.locator('.edit-paper [data-part="name"]').first().click();const nameField=page.getByRole('textbox',{name:'Full name',exact:true});await nameField.fill('Updated Test');
  await untilSaved(s=>s.html.includes('Updated Test')); assert.equal((await endpoint('webmail-signature')).signatures.work.html,legacy);
  await page.waitForLoadState('networkidle'); await page.reload(); await page.locator('.edit-paper').getByText('Updated Test',{exact:true}).waitFor();assert.deepEqual(errors,[])
  log('Rich and plain copy, file download, site permissions, explicit publication, edit sync, unrelated profile preservation and reload all pass')
  // A brand new browser that did not store any signatures must wait for the real Mac copy.
  // Closing the old (clean) tab cannot replace a new edit from another tab in the same browser.
  const other=await context.newPage(); const backupCalls=[]; other.on('response',q=>{if(new URL(q.url()).pathname==='/api/state')backupCalls.push([q.request().method(),q.status()])}); other.setDefaultTimeout(6000);
  let receive; const gettingMac=new Promise(r=>{receive=r}); await other.route('**/api/state', async req=>{ if(req.request().method()==='GET')await gettingMac; await req.continue() });
  await other.goto(base+'/#edit');
  await other.getByRole('textbox',{name:'Full name',exact:true}).fill('Saved in a second tab');
  await other.waitForFunction(()=>localStorage.getItem('sigfree.data.v3')?.includes('Saved in a second tab'));
  receive(); await page.close(); assert.equal(await other.evaluate(()=>JSON.parse(localStorage.getItem('sigfree.data.v3')).name),'Saved in a second tab');
  const deadline=Date.now()+6500; let latestState
  do { latestState=(await endpoint('state')).state; if(latestState?.workspace?.profiles.some(p=>p.data.name==='Saved in a second tab')) break; await pause(60) } while(Date.now()<deadline)
  assert.ok(latestState.workspace.profiles.some(p=>p.data.name==='Saved in a second tab'),JSON.stringify({backupCalls,notices:await other.locator('.edit-notices').allTextContents(),workspace:latestState.workspace.profiles.map(p=>p.label)}));
  const fresh=await browser.newContext(); let release; const gate=new Promise(r=>{release=r});
  if (Object.keys(photos).length) await fresh.route(/^https:\/\//,route=>route.fulfill({contentType:'image/png',body:png}));
  await fresh.route('**/api/state',async route=>{if(route.request().method()==='GET') await gate;return route.continue()});
  const restoring=await fresh.newPage(); await restoring.goto(base+'/#edit'); await restoring.locator('.edit-paper').waitFor(); await pause(500);
  assert.equal(await restoring.evaluate(()=>localStorage.getItem('sigfree.data.v3')),null,'presets were persisted before the copy arrived');release();
  await restoring.locator('.edit-paper').getByText('Saved in a second tab',{exact:true}).waitFor();
  assert.equal((await endpoint('webmail-signature')).signatures.work.html,legacy);await fresh.close();await context.close();
  log('A stale tab closing cannot undo newer edits; a fresh browser waits for the Mac copy and restores the latest saved signature')
} finally { await browser?.close(); if(fixture.exitCode===null) fixture.kill('SIGTERM'); await closed }
