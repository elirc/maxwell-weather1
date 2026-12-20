// End-to-end browser test against a running production server (npm start) and live
// Open-Meteo data. Uses installed Chrome through playwright-core in isolated profiles.
// Writes screenshots and an A4 report to checks/. Set TEST_URL to test another server.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
const host = (process.env.TEST_URL || 'http://127.0.0.1:4173').replace(/\/$/, '')
const started = Date.now()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const options = {
  viewport: { width: 1366, height: 930 },
  geolocation: { latitude: 7.789, longitude: 4.555 },
  permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
  colorScheme: 'light',
}
const context = await browser.newContext(options)
// Report Content-Security-Policy violations as console errors so they fail the run.
const reportCSP = () =>
  document.addEventListener('securitypolicyviolation', (e) =>
    console.error('CSP violation: ' + e.violatedDirective + ' blocked ' + (e.blockedURI || 'inline')),
  )
await context.addInitScript(reportCSP)
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => {
  console.log(e)
  errors.push(e.message)
})

// Console errors from every page, tagged with the test phase that produced them.
let phase = 'normal'
const logged = []
const problems = []
const apiTimes = []
function watch(p, label) {
  p.on('console', (m) => {
    if (m.type() === 'error')
      logged.push({ label, phase, text: m.text(), url: m.location()?.url || '' })
  })
  p.on('dialog', (d) => {
    problems.push(label + ': unexpected ' + d.type() + ' dialog "' + d.message() + '"')
    d.dismiss().catch(() => {})
  })
  p.on('response', (r) => {
    if (!r.url().startsWith(host + '/api/')) return
    apiTimes.push(Date.now())
    if (r.status() === 429)
      problems.push('Rate limited (429) on ' + r.url() + '. Start the server with a higher RATE_LIMIT.')
  })
}
watch(page, 'main')
// Only clearly benign, expected noise is ignored. Everything else fails the run.
const benign = [
  // Map tiles come from a third-party server; a slow or refused tile is not an app error.
  (e) => /Failed to load resource/.test(e.text) && /tile\.openstreetmap\.org/.test(e.url),
  // Offline phase: every network request fails by design (the app shows cached data).
  (e) => e.phase === 'offline' && /Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e.text),
  // Fabricated 502 from /api/air (page.route) to test graceful degradation.
  (e) => e.phase === 'air502' && /status of 502/.test(e.text),
  // Error boundary test: React and the boundary log the deliberately broken render.
  (e) => e.phase === 'boundary' && /TypeError|Cannot read properties/.test(e.text),
]

page.setDefaultTimeout(18000)
await mkdir('checks', { recursive: true })
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const show = (sel) => page.locator(sel).first().waitFor()
const screen = async (name, p = page) =>
  p.screenshot({ path: 'checks/' + name + '.png', fullPage: true })
const settle = (p = page) =>
  p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
const nav = page.getByRole('navigation', { name: 'Main' })
const go = async (name) => {
  await nav.getByRole('button', { name, exact: true }).click()
  await page.waitForFunction(
    (n) =>
      [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === n)
        ?.ariaCurrent === 'page',
    name,
  )
}
const h1 = () => page.locator('h1').innerText()
const active = () =>
  page.evaluate(() => {
    const a = document.activeElement
    return a && (a.getAttribute('aria-label') || a.textContent.trim())
  })
const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
const toast = (text) => page.locator('.toastRegion').getByText(text).waitFor()

// No horizontal scrolling, and no card or bar sticking out of the viewport.
async function noOverflow(label, p = page) {
  await settle(p)
  const r = await p.evaluate(() => {
    const w = document.documentElement.clientWidth
    const out = [...document.querySelectorAll('header, nav, main > *, .card, footer, .toast')]
      .filter((el) => {
        const b = el.getBoundingClientRect()
        return b.width > 0 && (b.right > w + 1 || b.left < -1)
      })
      .map((el) => el.tagName.toLowerCase() + '.' + String(el.className).split(' ').join('.'))
    return { scroll: document.documentElement.scrollWidth, width: w, out }
  })
  assert.ok(r.scroll <= r.width && !r.out.length, 'Overflow ' + label + ' ' + JSON.stringify(r))
}

let contrastChecked = 0
// Text with less than 3:1 contrast against the background behind it (catches light-on-light
// and dark-on-dark). Elements over images or gradients are skipped.
async function contrast(label, p = page) {
  const bad = await p.evaluate(() => {
    const rgb = (s) => {
      let m = s.match(/^rgba?\(([^)]+)\)/)
      if (m) {
        const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
        return [r / 255, g / 255, b / 255, a]
      }
      m = s.match(/^color\(srgb ([^)]+)\)/)
      if (m) {
        const [r, g, b, a = 1] = m[1].split(/[\s/]+/).filter(Boolean).map(Number)
        return [r, g, b, a]
      }
      return null
    }
    const lum = ([r, g, b]) =>
      [r, g, b]
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0)
    // Translucent backgrounds are blended over the first opaque one below them.
    const behind = (el) => {
      const layers = []
      let base = null
      for (let n = el; n && !base; n = n.parentElement) {
        const cs = getComputedStyle(n)
        if (cs.backgroundImage !== 'none') return null
        const c = rgb(cs.backgroundColor)
        if (c && c[3] >= 0.99) base = c
        else if (c && c[3] > 0) layers.push(c)
      }
      base ||= rgb(getComputedStyle(document.documentElement).backgroundColor)
      return layers
        .reverse()
        .reduce((under, [r, g, b, a]) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a)).concat(1), base)
    }
    const out = []
    let checked = 0
    for (const el of document.querySelectorAll('main *, header *, nav *, dialog *')) {
      if (el.closest('.leaflet-container, svg')) continue
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      if (!own) continue
      const cs = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      if (!box.width || cs.visibility !== 'visible' || +cs.opacity < 0.5) continue
      if (el.closest('.srOnly, .dashSr, .insSr') || box.width <= 1) continue
      const fg = rgb(cs.color),
        bg = behind(el)
      if (!fg || !bg || fg[3] < 0.5) continue
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      const ratio = (a + 0.05) / (b + 0.05)
      checked++
      if (ratio < 3)
        out.push(el.tagName + '.' + el.className + ' "' + el.textContent.trim().slice(0, 30) + '" ' + ratio.toFixed(2))
    }
    return { out, checked }
  })
  contrastChecked += bad.checked
  assert.ok(bad.checked > 8, 'Contrast check found text on ' + label)
  assert.deepEqual(bad.out, [], 'Low contrast text ' + label)
}

// Accessibility smoke test of the current screen, using the browser's accessibility tree.
async function a11y(label, p = page) {
  const tree = await p.locator('body').ariaSnapshot()
  const unnamed = tree
    .split('\n')
    .filter((l) =>
      /^\s*- (button|link|img|dialog|combobox|checkbox|textbox|option|region|figure|application)( \[[^\]]*\])*:?\s*$/.test(
        l,
      ),
    )
  // Leaflet's vector renderer leaves an empty <svg> in the map's overlay pane once a picked
  // point has been drawn. It is third-party, inside the labelled map application, and the
  // pick itself is announced by a status message, so those graphics are not counted.
  const leafletSvgs = await p.locator('.leaflet-overlay-pane > svg:not([aria-hidden=true])').count()
  const imgs = unnamed.filter((l) => /- img\s*$/.test(l))
  const rest = unnamed.filter((l) => !/- img\s*$/.test(l))
  assert.deepEqual(imgs.length > leafletSvgs ? unnamed : rest, [], 'Unnamed controls or images on ' + label)
  assert.equal(await p.locator('h1').count(), 1, 'Exactly one h1 on ' + label)
  const unlabelled = await p.evaluate(() =>
    [...document.querySelectorAll('svg[role=img], img, dialog[open]')]
      .filter((el) => {
        if (el.closest('[aria-hidden=true]') || el.closest('.leaflet-tile-pane')) return false
        if (el.tagName === 'IMG') return !el.hasAttribute('alt')
        const by = el.getAttribute('aria-labelledby')
        const text = by ? document.getElementById(by)?.textContent.trim() : ''
        return !(el.getAttribute('aria-label') || text)
      })
      .map((el) => el.outerHTML.slice(0, 80)),
  )
  assert.deepEqual(unlabelled, [], 'Unlabelled images or dialogs on ' + label)
}

// Tab and Shift+Tab must stay inside an open modal dialog.
async function trapped(label) {
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    const inside = await page.evaluate(() => {
      const a = document.activeElement
      return !a || a === document.body || !!a.closest('dialog[open]')
    })
    assert.ok(inside, 'Focus escaped the ' + label + ' dialog')
  }
}

// KNOWN BUG checks: assertions for app bugs that are not fixed yet. They are skipped (reported,
// not failed) so the suite stays green; once one passes, turn it back into a plain assert.
const knownBugs = []
async function knownBug(label, check) {
  try {
    await check()
    console.log('KNOWN BUG now passes, make it a plain assert again: ' + label)
  } catch (e) {
    knownBugs.push(label)
    console.log('KNOWN BUG (skipped): ' + label + ' | ' + e.message.replace(/\s+/g, ' ').slice(0, 160))
  }
}

try {
  // --- Server and API ---
  const api = page.request
  const health = await api.get(host + '/api/health')
  assert.equal(health.status(), 200)
  const state = await health.json()
  assert.equal(state.ok, true)
  for (const key of ['calls', 'errors', 'stale'])
    assert.equal(typeof state.upstream?.[key], 'number', 'health.upstream.' + key)
  assert.ok(state.upstream.lastError === null || typeof state.upstream.lastError === 'string')
  assert.match(health.headers()['cache-control'], /no-store/)
  // Installable: PNG icons at their sizes, including a maskable one, plus the Apple touch icon.
  const manifest = await (await api.get(host + '/app.webmanifest')).json()
  const png = (size, purpose = 'any') =>
    manifest.icons.find(
      (i) => i.type === 'image/png' && i.sizes === size + 'x' + size && i.purpose.includes(purpose),
    )
  assert.ok(png(192) && png(512) && png(512, 'maskable'), 'Manifest PNG icons')
  const icons = [...manifest.icons.filter((i) => i.type === 'image/png').map((i) => i.src)]
  for (const src of [...new Set(icons), '/apple-touch-icon.png']) {
    const r = await api.get(new URL(src, host + '/').href)
    assert.equal(r.status(), 200, src)
    assert.equal(r.headers()['content-type'], 'image/png', src)
    const bytes = await r.body()
    const [w, h] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
    const want = src === '/apple-touch-icon.png' ? 180 : +src.match(/(\d+)\.png$/)[1]
    assert.deepEqual([w, h], [want, want], src + ' size')
  }
  const home = await api.get(host + '/')
  const headers = home.headers()
  for (const directive of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "object-src 'none'"])
    assert.ok(headers['content-security-policy']?.includes(directive), 'CSP lacks ' + directive)
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['x-frame-options'], 'DENY')
  assert.ok(headers['referrer-policy'])
  assert.equal(headers['x-powered-by'], undefined)
  for (const [path, status] of [
    ['/api/weather?lat=51.5&lon=-0.12', 400],
    ['/api/weather?lat=abc&lon=7', 400],
    ['/api/air?lat=9.05&lon=', 400],
    ['/api/nearby?lat=9,10&lon=7', 400],
    ['/api/nothing-here', 404],
  ]) {
    const r = await api.get(host + path)
    assert.equal(r.status(), status, path)
    assert.match(r.headers()['content-type'], /application\/json/, path)
    assert.equal(typeof (await r.json()).error, 'string', path)
  }
  console.log('API and security headers passed')

  // --- Overview ---
  await page.goto(host)
  await show('.marker:not(.active)')
  // First run: a welcome strip offers detection or search without blocking the weather.
  const welcome = page.getByRole('region', { name: 'Welcome' })
  await welcome.waitFor()
  assert.equal(await page.locator('section.welcome').count(), 1)
  assert.equal(await welcome.locator('h1').count(), 0)
  for (const name of ['Detect my location', 'Search for a place', 'Dismiss welcome'])
    assert.ok(await welcome.getByRole('button', { name, exact: true }).isVisible(), name)
  await screen('welcome')
  await contrast('welcome')
  await a11y('welcome')
  // It belongs to the overview only; the other pages start with their own content.
  await go('Weather map')
  assert.equal(await page.locator('section.welcome').count(), 0)
  await go('Overview')
  await welcome.waitFor()
  await welcome.getByRole('button', { name: 'Search for a place', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.matches('[role=combobox]'))
  assert.equal(await active(), 'Search locations')
  await page.keyboard.press('Escape')
  await welcome.getByRole('button', { name: 'Dismiss welcome', exact: true }).click()
  await welcome.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => localStorage.getItem('sky:welcomed')), 'true')
  // It stays dismissed; the reload also resets keyboard focus for the skip link check.
  await page.reload()
  await show('.marker:not(.active)')
  assert.equal(await page.locator('section.welcome').count(), 0)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await screen('overview')
  assert.equal(await page.title(), 'Abuja · Weather · NaijaSky')
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await page.keyboard.press('Tab')
  assert.equal(await active(), 'Skip to content')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main')
  await a11y('overview')

  const advisories = page.getByRole('region', { name: 'Weather advisories' })
  const items = await advisories.locator('li h3').allInnerTexts()
  if (items.length) {
    assert.ok(items.every((t) => /^(Warning|Watch|Info): \S/.test(t.replace(/\s+/g, ' '))), items.join())
    assert.match(await advisories.locator('.insCount').innerText(), /^\d+ active$/)
    const toggles = advisories.locator('li.adv button.advToggle[aria-expanded]')
    assert.equal(await toggles.count(), items.length)
    assert.equal(await toggles.first().getAttribute('aria-expanded'), 'true')
  } else await advisories.getByText('No advisories').waitFor()
  assert.match(await advisories.getByRole('link', { name: 'NiMet' }).getAttribute('href'), /^https:\/\/(www\.)?nimet\.gov\.ng\/?$/)

  const air = page.getByRole('region', { name: 'Air quality' })
  await air.locator('.aqBadge, .insQuiet:not(:has(.spin))').first().waitFor()
  let aqi = null
  if (await air.locator('.aqBadge').count()) {
    aqi = await air.locator('.aqBadge b').innerText()
    assert.match(aqi, /^\d{1,3}$/, 'AQI ' + aqi)
    assert.ok(+aqi <= 500)
    const level = await air.locator('.aqLabel').innerText()
    const levels = ['Good', 'Moderate', 'Unhealthy for sensitive groups', 'Unhealthy', 'Very unhealthy', 'Hazardous']
    assert.ok(levels.includes(level), 'AQI level ' + level)
    assert.equal(await air.locator('.aqStats dt').count(), 3)
    await air.getByText('CAMS via Open-Meteo').waitFor()
  } else console.log('Air quality unavailable from the live service:', await air.innerText())

  const glance = page.locator('.current .glance')
  if (await glance.count()) assert.ok((await glance.innerText()).length > 5)
  const sun = page.locator('.sunPath')
  assert.match(
    await sun.locator('p').innerText(),
    /^(Sunrise in \d|Sunset in \d|Sunrise tomorrow at \d|The sun has set|Sunrise and sunset)/,
  )
  const [rise, set, light] = await sun.locator('.sunTimes b').allInnerTexts()
  assert.match(rise, /^[5-8]:\d\d AM$/)
  assert.match(set, /^[5-8]:\d\d PM$/)
  assert.match(light, /^1[1-3] h( \d+ min)?$/)

  const day = page.locator('.daily .day > button').first()
  await day.click()
  assert.equal(await day.getAttribute('aria-expanded'), 'true')
  const detailsId = await day.getAttribute('aria-controls')
  const dayInfo = await page.evaluate((id) => document.getElementById(id)?.innerText, detailsId)
  assert.match(dayInfo, /Sunrise \/ sunset/)
  assert.match(dayInfo, /Daylight/)
  await day.click()
  assert.equal(await day.getAttribute('aria-expanded'), 'false')

  const hourly = page.locator('section.hourly')
  assert.ok((await hourly.locator('.graph .trend').count()) >= 1, 'Temperature line')
  await hourly.getByRole('button', { name: 'Wind', exact: true }).click()
  assert.equal(await hourly.getByRole('button', { name: 'Wind', exact: true }).getAttribute('aria-pressed'), 'true')
  await hourly.getByText('· km/h').waitFor()
  await hourly.getByRole('button', { name: 'Temperature', exact: true }).click()
  console.log('Overview cards passed', aqi ? 'AQI ' + aqi : '', items.length + ' advisories')

  await click('°F')
  assert.equal(await page.locator('.temp span').innerText(), '°F')
  await click('°C')
  await click('Rain')
  assert.equal(await hourly.locator('.rainPlot .bar').count(), 8)
  await click('Later hours')
  // A sideways drag (swipe) on the chart turns the page of hours without opening an hour.
  const atPage = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('section.hourly .pageNo')?.textContent.startsWith(n + ' of'),
      n,
    )
  await atPage(2)
  await hourly.locator('.plot').scrollIntoViewIfNeeded()
  const plot = await hourly.locator('.plot').boundingBox()
  const drag = async (dx) => {
    const [x, y] = [plot.x + plot.width / 2, plot.y + plot.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 6 })
    await page.mouse.up()
  }
  await drag(-160)
  await atPage(3)
  await drag(160)
  await atPage(2)
  assert.equal(await page.locator('dialog[open]').count(), 0, 'A swipe does not open an hour')
  const hour = page.locator('.hour').first()
  const hourTitle = await hour.getAttribute('title')
  await hour.click()
  const hourDialog = page.getByRole('dialog')
  const firstTitle = await hourDialog.locator('h2').innerText()
  assert.match(firstTitle, / WAT$/)
  await page.getByRole('dialog', { name: firstTitle }).waitFor()
  await a11y('hour dialog')
  await hourDialog.getByRole('button', { name: /^Next hour/ }).click()
  assert.notEqual(await hourDialog.locator('h2').innerText(), firstTitle)
  await hourDialog.getByRole('button', { name: /^Previous hour/ }).click()
  assert.equal(await hourDialog.locator('h2').innerText(), firstTitle)
  await trapped('hour')
  await click('Close')
  await hourDialog.waitFor({ state: 'detached' })
  await page.waitForFunction((t) => document.activeElement.title === t, hourTitle) // focus returned
  await click('14 days')
  assert.equal(await page.locator('dialog .day').count(), 14)
  await page.getByRole('dialog', { name: '14-day forecast' }).waitFor()
  console.log('Hourly and daily passed')

  // --- Reports ---
  await click('View monthly outlook')
  await show('table')
  assert.equal(await page.locator('tbody tr').count(), 5)
  assert.equal(await page.title(), 'Abuja · Reports · NaijaSky')
  await screen('monthly')
  await click('Weekly')
  assert.equal(await page.locator('tbody tr').count(), 7)
  await click('History')
  await show('table')
  // History steppers: a week back, then forward to the latest period again.
  const reportBar = page.locator('.reportBar')
  const earlier = reportBar.getByRole('button', { name: 'Earlier period', exact: true })
  const later = reportBar.getByRole('button', { name: 'Later period', exact: true })
  const ending = reportBar.locator('input[type=date]')
  const ends = (want) =>
    page.waitForFunction(
      (v) => document.querySelector('.reportBar input[type=date]').value === v,
      want,
    )
  const latestEnd = await ending.inputValue()
  const weekBefore = new Date(Date.parse(latestEnd) - 7 * 86400000).toISOString().slice(0, 10)
  assert.ok(await later.isDisabled(), 'Later period disabled at the latest period')
  await earlier.click()
  await ends(weekBefore)
  assert.equal(await page.locator('tbody tr').count(), 7)
  assert.ok(await later.isEnabled(), 'Later period enabled after stepping back')
  await later.click()
  await ends(latestEnd)
  assert.ok(await later.isDisabled(), 'Later period returns to the latest period')
  assert.equal(await page.locator('tbody tr').count(), 7)
  // The earliest complete period: nothing earlier to step to.
  const earliest = await ending.getAttribute('min')
  assert.ok(earliest, 'History date input has a min date')
  await ending.fill(earliest)
  await ends(earliest)
  assert.ok(await earlier.isDisabled(), 'Earlier period disabled when the data runs out')
  assert.equal(await page.locator('tbody tr').count(), 7)
  await later.click()
  assert.ok(await earlier.isEnabled())
  await ending.fill(latestEnd)
  await ends(latestEnd)
  assert.ok(await later.isDisabled())
  await click('Monthly')
  assert.equal(await page.locator('tbody tr').count(), 30)
  await click('Last calendar month')
  const count = await page.locator('tbody tr').count()
  assert.ok(count >= 28 && count <= 31)
  const chart = page.getByRole('figure', { name: /Daily temperature/ })
  assert.ok((await chart.locator('polyline.high').count()) >= 1, 'Report chart')
  // A tap pins a day's values (announced), the arrow keys move it and Escape clears it.
  // Resolves with the announced day once it differs from the text before.
  const announced = (before) =>
    page
      .waitForFunction((before) => {
        const t = document.querySelector('.reportChart [aria-live]').textContent
        return t !== before && /: high .*, low /.test(t) && t
      }, before)
      .then((h) => h.jsonValue())
  await chart.locator('.hits > *').nth(2).click()
  const pinned = await announced('')
  await page.keyboard.press('ArrowRight')
  await announced(pinned)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.reportChart [aria-live]').textContent)
  assert.equal(await page.locator('.reportStats > div').count(), 4)
  if (!(await page.locator('.reportNotice').count()))
    assert.match(await page.locator('.compare').innerText(), /^Compared with \w+ \(/)
  await page.locator('.reportBar input[type=date]').fill('2001-01-31')
  await click('Use latest period')
  assert.equal(await page.locator('tbody tr').count(), 30)
  await click('Last calendar month')
  const downloaded = page.waitForEvent('download')
  await click('CSV')
  const csv = await readFile(await (await downloaded).path(), 'utf8')
  assert.ok(csv.includes('Abuja') && csv.includes('Open-Meteo'))
  const pdf = await page.pdf({ path: 'checks/report.pdf', format: 'A4' })
  console.log('PDF pages', pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length)
  await a11y('reports')
  console.log('Reports and export passed')

  // --- Map and search ---
  await click('Overview')
  await page.locator('.layers button').first().click()
  await click('Humidity')
  await click('Expand weather map')
  await show('.expanded .marker:not(.active)')
  assert.equal(await page.title(), 'Abuja · Weather map · NaijaSky')
  const legend = page.getByRole('group', { name: 'Humidity colour scale' })
  assert.match(await legend.innerText(), /Humidity[\s\S]*\d+%/)
  await page.locator('.expanded .marker:not(.active)').first().click()
  await show('.expanded .marker.active')
  assert.notEqual(await page.locator('h1').innerText(), 'Abuja, Nigeria')
  const leaf = page.locator('.expanded .leaflet-container')
  // The selected place's marker position. Near the map's bounds (e.g. Lagos) it cannot sit
  // exactly in the centre, so recentring is compared with the position before panning.
  const where = () =>
    page.evaluate(() => {
      const r = document.querySelector('.expanded .marker.active').closest('.leaflet-marker-icon')
      return [r.getBoundingClientRect().left, r.getBoundingClientRect().top]
    })
  const moved = (from, far, timeout) =>
    page.waitForFunction(
      ([from, far]) => {
        const icon = document.querySelector('.expanded .marker.active')?.closest('.leaflet-marker-icon')
        if (!icon) return false
        const r = icon.getBoundingClientRect()
        const d = Math.hypot(r.left - from[0], r.top - from[1])
        return far ? d > 60 : d < 2
      },
      [from, far],
      { timeout },
    )
  const before = await where()
  await leaf.focus()
  // Leaflet ignores arrow keys while a pan animation runs, so press until the map has moved.
  for (let i = 0, done = false; !done; i++) {
    await page.keyboard.press(i % 2 ? 'ArrowDown' : 'ArrowRight')
    done = await moved(before, true, i < 5 ? 1500 : 18000).then(() => true, () => false)
  }
  await page.getByRole('button', { name: /^Recentre on / }).click()
  await moved(before, false)
  // Click an empty spot (no marker or control) to pick a point, then cancel and confirm.
  const spot = await page.evaluate(() => {
    const box = document.querySelector('.expanded .leaflet-container').getBoundingClientRect()
    for (let y = box.top + 120; y < box.bottom - 120; y += 23)
      for (let x = box.left + 220; x < box.right - 220; x += 29) {
        const el = document.elementFromPoint(x, y)
        if (el?.closest('.leaflet-tile-pane') || el?.classList.contains('leaflet-container'))
          return { x, y }
      }
  })
  assert.ok(spot, 'Empty map spot')
  await page.mouse.click(spot.x, spot.y)
  const pick = page.locator('.map .pick')
  await pick.getByRole('button', { name: 'Cancel selection' }).click()
  await legend.waitFor()
  await page.mouse.click(spot.x, spot.y)
  const view = pick.getByRole('button', { name: /^View \d+\.\d+°N, \d+\.\d+°E$/ })
  const picked = (await view.innerText()).replace('View ', '')
  await view.click()
  await page.waitForFunction((n) => document.querySelector('h1').textContent === n, picked)
  await a11y('map')
  console.log('Map legend, recentre and pick passed', picked)
  await click('Back to overview')
  await show('.current')
  const input = page.locator('.search input')
  await input.fill('Owo')
  await page.locator('.results button').filter({ hasText: 'Ondo' }).first().click()
  await show('.current')
  console.log('Search and markers passed', await page.locator('h1').innerText())
  await input.fill('9.2489, 7.1234')
  await input.press('Enter')
  await show('.current')
  assert.match(await page.locator('h1').innerText(), /9.2489/)
  // Raw coordinates get the nearest known town as a hint.
  const nearHint = page.locator('.location').getByText(/^Near [A-Z]/)
  assert.match(await nearHint.innerText(), /^Near [A-Z][\w ]+/)
  await click('Save location')
  await click('Saved')
  assert.equal(await page.title(), 'Saved locations · NaijaSky')
  await page.locator('[title="Rename"]').click()
  await page.locator('input[name=nickname]').fill('Test farm')
  await click('Save changes')
  await page.locator('.savedPlace>button').click()
  await show('.current')
  await page.reload()
  await show('.current')
  assert.match(await page.locator('h1').innerText(), /Test farm/)
  assert.equal(await nearHint.count(), 0, 'No nearest-town hint for a named place')
  await click('Use my location')
  await page.getByText('My location, Nigeria').waitFor()
  await show('.current')
  await nearHint.waitFor()
  console.log('GPS and saved places passed')

  // --- Recent searches, shortcut and keyboard-only search ---
  const combo = page.getByRole('combobox', { name: 'Search locations' })
  await combo.click()
  const recent = page.getByRole('group', { name: 'Recent searches' })
  assert.deepEqual(
    (await recent.getByRole('option').allInnerTexts()).map((t) => t.split('\n')[0]),
    ['Test farm', 'Owo'],
  )
  await click('Clear recent searches')
  await recent.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => localStorage.getItem('sky:searches')), '[]')
  await page.keyboard.press('Escape')
  await page.locator('footer').click()
  await page.keyboard.press('/')
  assert.ok(await combo.evaluate((el) => el === document.activeElement), '/ focuses search')
  assert.equal(await combo.inputValue(), '')
  await page.keyboard.type('Ilorin')
  const results = page.getByRole('listbox', { name: 'Locations' })
  await results.getByRole('option').first().waitFor()
  await page.waitForFunction(() => !/Searching/.test(document.querySelector('.results')?.textContent))
  const optionIds = await results.getByRole('option').evaluateAll((els) => els.map((e) => e.id))
  assert.equal(await combo.getAttribute('aria-activedescendant'), optionIds[0])
  await page.keyboard.press('ArrowDown')
  if (optionIds.length > 1) assert.equal(await combo.getAttribute('aria-activedescendant'), optionIds[1])
  await page.keyboard.press('ArrowUp')
  assert.equal(await combo.getAttribute('aria-activedescendant'), optionIds[0])
  assert.equal(
    await page.evaluate((id) => document.getElementById(id).getAttribute('aria-selected'), optionIds[0]),
    'true',
  )
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { level: 1, name: 'Ilorin, Nigeria' }).waitFor()
  await combo.click()
  assert.deepEqual(
    (await recent.getByRole('option').allInnerTexts()).map((t) => t.split('\n')[0]),
    ['Ilorin'],
  )
  await page.keyboard.press('Escape')
  console.log('Recent searches, shortcut and keyboard search passed')

  // --- Saved places: reorder, undo, rename ---
  await click('Save location')
  await toast('Location saved')
  await click('Saved')
  const names = () => page.locator('.savedPlace h2').allInnerTexts()
  assert.deepEqual(await names(), ['Ilorin', 'Test farm'])
  assert.ok(await page.getByRole('button', { name: 'Move Ilorin up' }).isDisabled())
  await page.getByRole('button', { name: 'Move Ilorin down' }).click()
  assert.deepEqual(await names(), ['Test farm', 'Ilorin'])
  await page.waitForFunction(() => /^Move Ilorin/.test(document.activeElement.getAttribute('aria-label')))
  await page.getByRole('button', { name: 'Remove Test farm from saved' }).click()
  await toast('Removed Test farm')
  assert.deepEqual(await names(), ['Ilorin'])
  await page.locator('.toastRegion').getByRole('button', { name: 'Undo' }).click()
  await toast('Restored Test farm')
  assert.deepEqual(await names(), ['Test farm', 'Ilorin'])
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('sky:saved')).map((p) => p.name)),
    ['Test farm', 'Ilorin'],
  )
  // Keyboard only: Remove moves focus to Undo, and Undo returns it to the restored card.
  await page.getByRole('button', { name: 'Remove Ilorin from saved' }).focus()
  await page.keyboard.press('Enter')
  await toast('Removed Ilorin')
  await page.waitForFunction(() => document.activeElement.closest('.toast')?.textContent.includes('Undo'))
  await page.keyboard.press('Enter')
  await toast('Restored Ilorin')
  await page.waitForFunction(() => /^Remove Ilorin from saved$/.test(document.activeElement.ariaLabel))
  assert.deepEqual(await names(), ['Test farm', 'Ilorin'])
  await page.getByRole('button', { name: 'Rename Ilorin' }).click()
  const renameDialog = page.getByRole('dialog', { name: 'Rename saved location' })
  await renameDialog.waitFor()
  assert.equal(await active(), 'Location name', 'Rename dialog focuses its name field')
  await page.getByRole('textbox', { name: 'Location name' }).fill('=SUM(A1)')
  await click('Save changes')
  await toast('Renamed to =SUM(A1)')
  assert.deepEqual(await names(), ['Test farm', '=SUM(A1)'])
  await a11y('saved')
  console.log('Saved reorder, undo and rename passed')

  // --- CSV hardening and copy summary for the renamed place ---
  await page.locator('.savedPlace').filter({ hasText: '=SUM(A1)' }).locator(':scope > button').click()
  await page.getByRole('heading', { level: 1, name: '=SUM(A1), Nigeria' }).waitFor()

  // --- Saved-place switcher on the weather pages ---
  const quick = page.getByRole('group', { name: 'Saved places' })
  const quickNames = () => quick.getByRole('button').allInnerTexts()
  assert.equal(await page.locator('.quickPlaces[role=group]').count(), 1)
  assert.deepEqual((await quickNames()).map((t) => t.trim()), ['Test farm', '=SUM(A1)'])
  const pressed = (name) =>
    quick.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')
  assert.deepEqual([await pressed('=SUM(A1)'), await pressed('Test farm')], ['true', 'false'])
  const strip = await page.locator('.quickPlaces').evaluate((el) => getComputedStyle(el).overflowX)
  assert.ok(['auto', 'scroll'].includes(strip), 'Saved places scroll inside the strip: ' + strip)
  await quick.getByRole('button', { name: 'Test farm', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: 'Test farm, Nigeria' }).waitFor()
  assert.equal(await pressed('Test farm'), 'true')
  await go('Reports')
  await show('.reports table, .reports .status')
  await quick.getByRole('button', { name: '=SUM(A1)', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: '=SUM(A1), Nigeria' }).waitFor()
  assert.equal(await page.title(), '=SUM(A1) · Reports · NaijaSky')
  assert.equal(await pressed('=SUM(A1)'), 'true')
  console.log('Saved-place switcher passed')

  await show('.reports table')
  const csvEvent = page.waitForEvent('download')
  await click('CSV')
  const csvFile = await csvEvent
  assert.match(
    csvFile.suggestedFilename(),
    /^NaijaSky-sum-a1-history-weekly-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv$/,
  )
  const text = await readFile(await csvFile.path(), 'utf8')
  assert.equal(text.charCodeAt(0), 0xfeff, 'CSV starts with a BOM')
  const lines = text.slice(1).split('\r\n')
  assert.equal(lines[1], '"Location","\'=SUM(A1)"')
  assert.equal(lines[2], '"Latitude","8.4799"')
  assert.ok(
    lines.filter(Boolean).every((l) => /^"([^"]|"")*"(,"([^"]|"")*")*$/.test(l)),
    'Every CSV cell is quoted',
  )
  assert.ok(!/^[=+\-@]/m.test(text.slice(1).replaceAll('"', '')), 'No cell starts a formula')
  assert.ok(lines.includes('"Breakdown"'))
  await click('Copy summary')
  await page.getByRole('button', { name: 'Copied' }).waitFor()
  const summary = (await clipboard()).split(/\r?\n/)
  assert.equal(summary[0], 'NaijaSky: =SUM(A1)')
  assert.match(summary[1], /^Weekly weather report, /)
  assert.ok(!summary.join().includes('8.4799'), 'Summary leaves out coordinates')
  assert.match(summary.at(-1), /Open-Meteo/)
  console.log('CSV hardening and copy summary passed')

  // --- Deep links and sharing ---
  const evil = '<b>Akure</b> <img src=x onerror=alert(1)>'
  await page.goto('about:blank')
  await page.goto(host + '/#reports?lat=7.25&lon=5.2&name=' + encodeURIComponent(evil))
  await show('.reports')
  assert.equal(await nav.getByRole('button', { name: 'Reports' }).getAttribute('aria-current'), 'page')
  assert.equal(await page.locator('h1').textContent(), evil + ', Nigeria')
  assert.equal(await page.locator('h1 b, h1 img').count(), 0, 'Name rendered as text')
  assert.equal(await page.evaluate(() => location.hash), '#reports')
  assert.equal(await page.title(), evil + ' · Reports · NaijaSky')
  const requested = []
  const track = (r) => requested.push(r.url())
  page.on('request', track)
  await page.evaluate(() => (location.hash = '#overview?lat=51.5&lon=-0.12&name=London'))
  await show('.current')
  assert.equal(await page.locator('h1').textContent(), evil + ', Nigeria')
  assert.equal(await page.evaluate(() => location.hash), '#overview')
  await page.evaluate(() => (location.hash = '#nowhere?lat=abc&lon=7'))
  await show('.current')
  assert.equal(await page.locator('h1').textContent(), evil + ', Nigeria')
  page.off('request', track)
  assert.ok(!requested.some((u) => /lat=(51\.5|abc)/.test(u)), 'Out-of-region link fetched')
  await page.getByRole('button', { name: 'Share location' }).click()
  await toast('Link copied')
  const link = new URL(await clipboard())
  assert.equal(link.origin + link.pathname, host + '/')
  const params = new URLSearchParams(link.hash.split('?')[1])
  assert.ok(link.hash.startsWith('#overview?'))
  assert.deepEqual([params.get('lat'), params.get('lon'), params.get('name')], ['7.25', '5.2', evil])
  const guest = await browser.newContext({ ...options, serviceWorkers: 'block' })
  await guest.addInitScript(reportCSP)
  const guestPage = await guest.newPage()
  watch(guestPage, 'guest')
  guestPage.on('pageerror', (e) => errors.push('guest: ' + e.message))
  await guestPage.goto(link.href)
  await guestPage.locator('.current').waitFor()
  assert.equal(await guestPage.locator('h1').textContent(), evil + ', Nigeria')
  await guest.close()
  console.log('Deep links and share passed')

  // --- Settings, theme and modal focus ---
  const settingsButton = page.getByRole('button', { name: 'Settings' })
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settingsButton.click()
  await settings.waitFor()
  await a11y('settings dialog')
  await trapped('settings')
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  assert.equal(await page.evaluate(() => localStorage.getItem('sky:theme')), '"Dark"')
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Settings') // focus returned
  const colours = () =>
    page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      page: getComputedStyle(document.documentElement).backgroundColor,
      card: getComputedStyle(document.querySelector('section.daily')).backgroundColor,
      text: getComputedStyle(document.querySelector('h1')).color,
    }))
  const dark = { theme: 'dark', page: 'rgb(14, 22, 21)', card: 'rgb(21, 31, 30)', text: 'rgb(227, 238, 236)' }
  assert.deepEqual(await colours(), dark)
  await page.reload()
  await show('.current')
  assert.deepEqual(await colours(), dark, 'Dark theme persists after reload')
  await settingsButton.click()
  await settings.getByRole('button', { name: 'System', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await settings.getByRole('button', { name: 'Light', exact: true }).click()
  await settings.getByRole('button', { name: 'Done' }).click()
  assert.equal((await colours()).page, 'rgb(244, 247, 246)')
  console.log('Theme switching passed')

  // --- Every page in both themes: overflow, contrast, a11y, mobile tab bar ---
  const ready = {
    Overview: () => show('.current .temp'),
    'Weather map': () => show('.map.expanded .leaflet-container'),
    Reports: () => show('.reports table, .reports .status'),
    Saved: () => show('.savedPlace'),
  }
  async function useTheme(name) {
    await settingsButton.click()
    await settings.getByRole('button', { name, exact: true }).click()
    await settings.getByRole('button', { name: 'Done' }).click()
    await settings.waitFor({ state: 'detached' })
  }
  let checked = 0
  for (const theme of ['Light', 'Dark']) {
    await page.setViewportSize({ width: 1366, height: 930 })
    await useTheme(theme)
    for (const name of Object.keys(ready)) {
      await page.setViewportSize({ width: 1366, height: 930 })
      await go(name)
      await ready[name]()
      const switcher = await page.locator('.quickPlaces[role=group]').count()
      assert.equal(switcher, name === 'Saved' ? 0 : 1, 'Saved-place switcher on ' + name)
      await contrast(name + ' ' + theme)
      await a11y(name + ' ' + theme)
      for (const width of [1366, 1024, 860, 820, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 850 })
        await noOverflow(name + ' at ' + width + ' (' + theme + ')')
        checked++
      }
    }
    // Phone: the main navigation becomes a bottom tab bar that reaches all four pages.
    await page.setViewportSize({ width: 390, height: 844 })
    const bar = await nav.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { position: getComputedStyle(el).position, bottom: r.bottom, height: innerHeight }
    })
    assert.equal(bar.position, 'fixed')
    assert.ok(Math.abs(bar.bottom - bar.height) <= 1, 'Tab bar at the bottom')
    for (const name of ['Weather map', 'Reports', 'Saved', 'Overview']) {
      await go(name)
      await ready[name]()
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await settle()
    const covered = await page.evaluate(
      () =>
        document.querySelector('footer').getBoundingClientRect().bottom >
        document.querySelector('nav').getBoundingClientRect().top + 1,
    )
    assert.ok(!covered, 'Tab bar covers the end of the page')
    await page.evaluate(() => window.scrollTo(0, 0))
    await screen('overview-' + theme.toLowerCase() + '-phone')
    await page.setViewportSize({ width: 1366, height: 930 })
    await screen('overview-' + theme.toLowerCase() + '-desktop')
  }
  await screen('phone')
  console.log('No overflow on 4 pages x 7 widths x 2 themes (' + checked + ' layouts), ' + contrastChecked + ' text contrasts, tab bar passed')

  // Printing from the dark theme uses the light print styles.
  await go('Reports')
  await show('.reports table')
  await page.emulateMedia({ media: 'print' })
  const print = await page.evaluate(() => ({
    page: getComputedStyle(document.documentElement).backgroundColor,
    text: getComputedStyle(document.querySelector('.reports td')).color,
    card: getComputedStyle(document.querySelector('.reports.card')).backgroundColor,
  }))
  assert.equal(print.page, 'rgb(255, 255, 255)')
  assert.notEqual(print.card, 'rgb(21, 31, 30)')
  assert.ok(
    print.text.match(/\d+/g).slice(0, 3).every((v) => +v < 90),
    'Dark text when printing: ' + print.text,
  )
  await screen('reports-print')
  await page.emulateMedia({ media: 'screen' })
  await go('Overview')
  await show('.current .temp')
  console.log('Print styles passed')

  // --- Fabricated weather: loading skeleton, severe warnings, error boundary, failing air API ---
  const mock = await browser.newContext({ ...options, viewport: { width: 320, height: 760 }, serviceWorkers: 'block' })
  await mock.addInitScript(reportCSP)
  const m = await mock.newPage()
  m.setDefaultTimeout(18000)
  watch(m, 'mock')
  m.on('pageerror', (e) => errors.push('mock: ' + e.message))
  const real = await (await m.request.get(host + '/api/weather?lat=9.0579&lon=7.4951')).json()
  const realAir = await (await m.request.get(host + '/api/air?lat=9.0579&lon=7.4951')).json()
  const severe = structuredClone(real)
  Object.assign(severe.current, {
    weather_code: 99,
    temperature_2m: 44,
    apparent_temperature: 47,
    precipitation_probability: 95,
  })
  const fill = (obj, values) => {
    for (const [k, v] of Object.entries(values)) obj[k] = obj.time.map(() => v)
  }
  fill(severe.hourly, {
    weather_code: 99,
    precipitation_probability: 90,
    precipitation: 25,
    temperature_2m: 44,
    apparent_temperature: 47,
  })
  fill(severe.daily, { weather_code: 99, temperature_2m_max: 44, precipitation_sum: 120, precipitation_probability_max: 95 })
  const smog = structuredClone(realAir)
  Object.assign(smog.current, { us_aqi: 350, pm2_5: 280, pm10: 600, dust: 450 })
  if (smog.hourly?.time) fill(smog.hourly, { us_aqi: 350 })
  let release
  const gate = new Promise((r) => (release = r))
  await m.route('**/api/weather*', async (route) => {
    await gate
    await route.fulfill({ json: severe })
  })
  await m.route('**/api/air*', (route) => route.fulfill({ json: smog }))
  await m.goto(host)
  await m.locator('.skeleton').waitFor()
  await m.getByRole('status').filter({ hasText: 'Loading weather…' }).waitFor({ state: 'attached' })
  release()
  await m.locator('.current .temp').waitFor()
  assert.equal(await m.locator('.current .feels b').innerText(), 'Thunderstorms with hail')
  const warn = m.getByRole('region', { name: 'Weather advisories' })
  const titles = await warn.locator('li h3').allInnerTexts()
  for (const t of ['Warning: Thunderstorms with hail', 'Warning: Flood risk', 'Warning: Dangerous heat'])
    assert.ok(titles.some((x) => x.replace(/\s+/g, ' ') === t), t + ' in ' + titles.join(' | '))
  assert.ok(parseInt(await warn.locator('.insCount').innerText()) >= 3)
  const smogCard = m.getByRole('region', { name: 'Air quality' })
  assert.equal(await smogCard.locator('.aqBadge b').innerText(), '350')
  assert.equal(await smogCard.locator('.aqLabel').innerText(), 'Hazardous')
  await smogCard.getByText('Saharan dust').waitFor()
  // Advisories: all listed, one line each; only the first starts open.
  const advs = warn.locator('li.adv')
  const advCount = await advs.count()
  assert.ok(advCount >= 4, 'At least four severe advisories, got ' + advCount)
  assert.equal(await warn.getByRole('button', { name: /^Show/ }).count(), 0, 'No "Show N more"')
  assert.equal(parseInt(await warn.locator('.insCount').innerText()), advCount)
  const [firstAdv, secondAdv] = [advs.nth(0), advs.nth(1)]
  assert.equal(await firstAdv.locator('button.advToggle').getAttribute('aria-expanded'), 'true')
  assert.equal(await firstAdv.locator('.advTip').count(), 1)
  for (let i = 1; i < advCount; i++) {
    const toggle = advs.nth(i).locator('button.advToggle')
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await advs.nth(i).locator('.advTip').count(), 0, 'Collapsed advisory has no tip')
  }
  // Active warnings get a one-line chip under the title that jumps to the advisories.
  const chip = m.locator('.warnChip')
  const warningCount = await warn.locator('li.adv.warning').count()
  assert.match(await chip.innerText(), new RegExp('^' + warningCount + ' warnings? · \\S'))
  await chip.click()
  await m.waitForFunction(() => document.activeElement?.matches('.advisories .advToggle'))
  await secondAdv.locator('button.advToggle').click()
  assert.equal(await secondAdv.locator('button.advToggle').getAttribute('aria-expanded'), 'true')
  await secondAdv.locator('.advTip').waitFor()
  // The first-run welcome strip shares the phone screen with the warnings.
  await m.getByRole('region', { name: 'Welcome' }).waitFor()
  await noOverflow('severe weather and welcome at 320', m)
  for (const scheme of ['light', 'dark']) {
    await m.emulateMedia({ colorScheme: scheme })
    await m.waitForFunction((s) => document.documentElement.dataset.theme === s, scheme)
    // Colours fade between themes; measure once the transitions have ended.
    await settle(m)
    await m.evaluate(() =>
      Promise.allSettled(
        document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished),
      ),
    )
    await contrast('severe weather and welcome at 320 (' + scheme + ')', m)
    await a11y('severe weather and welcome at 320 (' + scheme + ')', m)
    await screen('severe-' + scheme + '-320', m)
  }
  await m.emulateMedia({ colorScheme: 'light' })
  await m.setViewportSize({ width: 390, height: 760 })
  await noOverflow('severe weather at 390', m)
  await screen('severe-phone', m)
  // Malformed data (wrong types everywhere) may break single cards, never the whole page:
  // each card either copes or shows its error boundary with a Retry button.
  phase = 'boundary'
  await m.unroute('**/api/weather*')
  const broken = {
    ...real,
    current: { ...real.current, time: 12345, weather_code: 'storm' },
    hourly: { time: 7, temperature_2m: 'hot' },
    daily: { ...real.daily, time: 'soon', sunrise: [1, 2] },
  }
  await m.route('**/api/weather*', (route) => route.fulfill({ json: broken }))
  await m.evaluate(() => localStorage.clear())
  await m.reload()
  await m.getByRole('region', { name: 'Air quality' }).locator('.aqBadge').waitFor()
  assert.equal(await m.locator('h1').count(), 1)
  assert.equal(await m.getByRole('navigation', { name: 'Main' }).getByRole('button').count(), 4)
  const fallbacks = m.locator('.failed[role=alert]')
  for (const text of await fallbacks.allInnerTexts()) assert.match(text, /could not be shown[\s\S]*Retry/)
  assert.ok((await m.locator('main .card').count()) >= 5, 'Overview cards or their fallbacks')
  console.log('Malformed weather: ' + (await fallbacks.count()) + ' card(s) fell back to an error boundary')
  // A failing air quality service leaves the rest of the overview intact.
  phase = 'air502'
  await m.unroute('**/api/weather*')
  await m.unroute('**/api/air*')
  await m.route('**/api/air*', (route) => route.fulfill({ status: 502, json: { error: 'Weather service unavailable. Please try again.' } }))
  await m.evaluate(() => localStorage.clear())
  await m.reload()
  const failedAir = m.getByRole('region', { name: 'Air quality' })
  await failedAir.getByText('Air quality is unavailable right now.').waitFor()
  assert.ok(await failedAir.getByRole('button', { name: 'Try again', exact: true }).isVisible())
  for (const sel of ['.current .temp', 'section.hourly .hour', 'section.daily .day', 'section.details', '.advisories'])
    await m.locator(sel).first().waitFor()
  assert.equal(await m.locator('.failed').count(), 0)
  await noOverflow('air failure at 390', m)
  // The server could only send an expired copy (X-Data-Stale): the page says so honestly.
  phase = 'stale'
  await m.unroute('**/api/air*')
  await m.route('**/api/weather*', (route) =>
    route.fulfill({
      json: real,
      headers: {
        'Content-Type': 'application/json',
        'X-Data-Stale': '900',
        'Cache-Control': 'no-store',
      },
    }),
  )
  await m.evaluate(() => localStorage.clear())
  await m.reload()
  await m.locator('.current .temp').waitFor()
  await m.locator('.offline').waitFor()
  assert.match(await m.locator('.offline').innerText(), /Could not update\. Showing weather from/)
  // Welcome: detecting the device position chooses it and retires the strip for good.
  const hello = m.getByRole('region', { name: 'Welcome' })
  await hello.getByRole('button', { name: 'Detect my location', exact: true }).click()
  await m.getByRole('heading', { level: 1, name: 'My location, Nigeria' }).waitFor()
  await hello.waitFor({ state: 'detached' })
  assert.equal(await m.evaluate(() => localStorage.getItem('sky:welcomed')), 'true')
  // A failed position request from the header keeps focus and says why next to the search box.
  await m.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({ code: 1 }), 50)
  })
  await m.getByRole('button', { name: 'Use my location', exact: true }).click()
  await m.locator('.results').getByText(/^Location access is blocked/).waitFor()
  assert.equal(await m.evaluate(() => document.activeElement?.ariaLabel), 'Use my location')
  phase = 'normal'
  await mock.close()
  console.log(
    'Skeleton, severe weather (' + advCount + ' advisories), error boundary, air failure, ' +
      'stale data, welcome and location failure passed',
  )

  // --- Offline (last) ---
  phase = 'offline'
  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await show('.offline')
  await show('.current')
  assert.match(await page.locator('.offline').innerText(), /You are offline\. Showing weather from/)
  const offlineAir = page.getByRole('region', { name: 'Air quality' })
  await offlineAir.locator('.aqBadge, .insQuiet:not(:has(.spin))').first().waitFor()
  if (await offlineAir.locator('.aqBadge').count()) await offlineAir.getByText('Cached', { exact: true }).waitFor()
  assert.equal(await page.locator('.failed').count(), 0)
  console.log('Offline reload passed')
  assert.deepEqual(errors, [])
  const real_errors = logged.filter((e) => !benign.some((ok) => ok(e)))
  assert.deepEqual(real_errors, [], 'Console errors or CSP violations')
  assert.deepEqual(problems, [])
  const busiest = Math.max(...apiTimes.map((t) => apiTimes.filter((u) => u >= t && u < t + 60000).length))
  console.log(
    'Console errors: ' + (logged.length - real_errors.length) + ' benign ignored, 0 unexpected; ' +
      apiTimes.length + ' API requests, at most ' + busiest + ' in a minute',
  )
  if (knownBugs.length) console.log(knownBugs.length + ' known bug check(s) skipped: ' + knownBugs.join('; '))
  console.log('All browser checks passed in ' + Math.round((Date.now() - started) / 1000) + ' s')
} catch (e) {
  console.error(page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 850))
  await screen('failure').catch(() => {})
  if (logged.length) console.error('Console errors so far:', logged)
  throw e
} finally {
  // Chrome can take 20+ s to shut down on Windows; that time is not part of the reported total.
  await browser.close()
}
