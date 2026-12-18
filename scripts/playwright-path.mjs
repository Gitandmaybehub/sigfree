// Finds a copy of Playwright on this Mac whose browser really starts, so tests do not break when one
// copy updates and its browser is not downloaded yet. Newest version first.
//   import { launchBrowser, findPlaywright } from './playwright-path.mjs'
//   const { browser } = await launchBrowser('chromium')     // a started headless browser
//   const { playwright } = await findPlaywright('webkit')   // the module, for your own launch options
// Run `node scripts/playwright-path.mjs [chromium|webkit|firefox]` to print the copy it picks.
// SIGFREE_PLAYWRIGHT=<folder or index.mjs> puts one copy first.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

function versionOf(entry) {
  try { return JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')).version || '0.0.0' } catch { return '0.0.0' }
}

/** Newer first. A test build (1.66.0-alpha) comes after its final release (1.66.0) but before 1.65.x. */
function newer(a, b) {
  const parse = version => {
    const [main, ...pre] = version.split('-')
    return { parts: main.split('.').map(part => Number(part) || 0), pre: pre.join('-') }
  }
  const x = parse(a), y = parse(b)
  for (let i = 0; i < 3; i++) if ((x.parts[i] ?? 0) !== (y.parts[i] ?? 0)) return (y.parts[i] ?? 0) - (x.parts[i] ?? 0)
  if (x.pre === y.pre) return 0
  if (!x.pre) return -1
  if (!y.pre) return 1
  return y.pre.localeCompare(x.pre)
}

/** Every Playwright copy this Mac has, in the order they are tried. */
export function playwrightInstalls() {
  const found = new Map()
  const add = (path, first = false) => {
    const entry = path.endsWith('.mjs') ? resolve(path) : join(resolve(path), 'index.mjs')
    if (existsSync(entry) && !found.has(entry)) found.set(entry, { entry, version: versionOf(entry), first })
  }
  if (process.env.SIGFREE_PLAYWRIGHT) add(process.env.SIGFREE_PLAYWRIGHT, true)
  add(join(here, '..', 'node_modules', 'playwright'))
  const npx = join(homedir(), '.npm', '_npx')
  if (existsSync(npx)) for (const name of readdirSync(npx)) add(join(npx, name, 'node_modules', 'playwright'))
  return [...found.values()].sort((a, b) => (b.first - a.first) || newer(a.version, b.version))
}

const chosen = new Map()

/**
 * Starts `name` (chromium, webkit or firefox) with the first copy that works and returns the open browser.
 * `options` go to browserType.launch, so a caller that needs { channel: 'chromium' } gets a copy that has it.
 */
export async function launchBrowser(name = 'chromium', options = {}) {
  const key = `${name} ${JSON.stringify(options)}`
  const known = chosen.get(key)
  const tried = []
  for (const install of known ? [known] : playwrightInstalls()) {
    try {
      const playwright = await import(pathToFileURL(install.entry).href)
      const browser = await playwright[name].launch({ headless: true, ...options })
      chosen.set(key, install)
      return { browser, playwright, version: install.version, entry: install.entry }
    } catch (error) {
      tried.push(`${install.version} (${install.entry}): ${String(error?.message || error).split('\n')[0]}`)
    }
  }
  throw new Error(`No Playwright copy on this Mac could start ${name}. Tried:\n${tried.join('\n') || 'none found'}`)
}

/** The Playwright module whose `name` browser starts. The test browser it opened to check is closed again. */
export async function findPlaywright(name = 'chromium', options = {}) {
  const { browser, playwright, version, entry } = await launchBrowser(name, options)
  await browser.close()
  return { playwright, version, entry }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const name = process.argv[2] || 'chromium'
  const { version, entry } = await findPlaywright(name)
  console.log(`${name}: Playwright ${version} at ${entry}`)
}
