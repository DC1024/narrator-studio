// Exercise the shipped launcher with a fresh browser context, no credentials or user media.
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { once } = require('node:events')
const { chromium } = require('playwright')

const windows = process.platform === 'win32'
const origin = 'http://127.0.0.1:17362'
const entry = windows ? 'Start.cmd' : 'node server.mjs'

async function test() {
  const child = spawn(windows ? process.env.ComSpec : process.execPath,
    windows ? ['/d', '/c', 'Start.cmd'] : ['server.mjs'], {
      cwd: __dirname, windowsHide: true, env: {...process.env, NARRATOR_NO_BROWSER:'1'},
      stdio: ['ignore', 'pipe', 'inherit']
    })
  let browser
  try {
    // Wait for this child's listening event. Never test a different process on the same port.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Local startup timed out')), 15000)
      let output = ''
      child.once('error', reject)
      child.once('exit', code => {
        clearTimeout(timer)
        reject(Error(entry + ' exited before startup: ' + code))
      })
      child.stdout.on('data', data => {
        output += data
        if (output.includes('Narrator Studio API | ' + origin)) {
          clearTimeout(timer)
          resolve()
        }
      })
    })
    browser = await chromium.launch({channel:'chrome', headless:true})
    const page = await browser.newPage({acceptDownloads:true, serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    const failures = []
    page.on('pageerror', error => failures.push(error.message))
    const allowed = new Set(['GET /','GET /sample.mp4','GET /favicon.ico','POST /status','POST /demo'])
    await page.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin === origin && (url.protocol === 'blob:' || allowed.has(req.method() + ' ' + url.pathname))) {
        return route.continue()
      }
      failures.push('Unexpected browser request')
      return route.abort()
    })
    const response = await page.goto(origin)
    assert.equal(response.status(), 200)
    await page.waitForSelector('#demo:enabled')
    assert(await page.isDisabled('#probe'))
    await page.click('#demo')
    await page.waitForSelector('#segments textarea')
    const fields = page.locator('#segments textarea')
    assert.equal(await fields.count(), 3)
    await fields.first().fill('CI synthetic narration')
    const download = page.waitForEvent('download')
    await page.click('#export')
    assert(readFileSync(await (await download).path(), 'utf8').includes('CI synthetic narration'))
    assert.deepEqual(failures, [])
    assert.equal(child.exitCode, null)
    console.log(entry + ': HTTP, offline sample, timeline editing and TXT download passed')
  } finally {
    try {
      if (browser) await browser.close()
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit')
        // Windows Start.cmd owns the Node child. Stop only this launcher's process tree.
        if (windows) execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true})
        else child.kill()
        await exited
      }
    }
  }
}

test().catch(error => { console.error(error); process.exitCode = 1 })
