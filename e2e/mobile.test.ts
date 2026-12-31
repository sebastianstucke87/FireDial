// The phone page (firedial.org/mobile) in a real Chrome of a phone's size, with the clouds of clouds.ts:
// the rules of spec/mobile.md, that it only ever reads, the bar at the bottom, axe, and a large collection.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type chromium from 'selenium-webdriver/chromium.js'
import { cloud, release, resetCloud, save } from './clouds.ts'
import { Lists } from '../src/lists.ts'
import { LabelName, sparkSchema } from '../src/model.ts'
import { previewGroups } from '../src/small.ts'
import { encode, syncFileName } from '../src/sync/cloudfiles.ts'
import type { Entity, State, Value } from '../src/sync/state.ts'
import { until as waitFor } from './chromium.ts'
import { PHONE, site, startPhone, syncedIs } from './phone.ts'
import type { Given, Phone } from './phone.ts'
import { cellPhrases, rowsOf } from './spec.ts'

const picture = (color: string, width = 320): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width / 2}"><rect width="100%" height="100%" fill="${color}"/></svg>`)}`

const ROWS = rowsOf('mobile.md')
const SPARKS: Given[] = ROWS.flatMap(({ Spark, Labels, URL: address }) =>
  Spark === undefined ? [] : [{ title: Spark, labels: Labels ? [Labels] : [], preview: picture('#1d4ed8'), ...(address ? { url: address } : {}) }]
)
const VIEWS = ROWS.flatMap(({ View }) => (View === undefined ? [] : [View]))

let phone: Phone
let driver: chromium.ChromiumWebDriver
before(async () => {
  phone = await startPhone()
  driver = phone.driver
  await driver.sendDevToolsCommand('Browser.grantPermissions', {
    origin: new URL(PHONE).origin,
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']
  })
})
after(() => phone.quit())

const js = <T>(code: string, ...values: unknown[]): Promise<T> => driver.executeScript<T>(code, ...values)
const until = (what: string, check: () => Promise<boolean>): Promise<void> => waitFor(driver, what, check)
async function is(what: string, read: () => Promise<unknown>, expected: unknown): Promise<void> {
  let last: unknown
  try {
    await until(what, async () => JSON.stringify((last = await read())) === JSON.stringify(expected))
  } catch {
    assert.deepEqual(last, expected, what)
  }
}

beforeEach(async () => {
  await driver.get('about:blank')
  await driver.sendDevToolsCommand('Storage.clearDataForOrigin', { origin: new URL(PHONE).origin, storageTypes: 'all' })
  site.isDown = false
  resetCloud()
  syncedIs(SPARKS, {}, {}, VIEWS)
  cloud.log.length = 0
})

// Read-only is a promise of this page: neither cloud has a permission that says so.
afterEach(async () => {
  const written = cloud.requests.filter((request) => !/^(GET|OPTIONS) /.test(request))
  assert.deepEqual(written, [], 'the page sent something to a cloud')
  const logged = await driver.manage().logs().get('browser')
  const refused = logged.map((entry) => entry.message).filter((message) => /Content Security Policy|Uncaught/.test(message))
  assert.deepEqual(refused, [])
})

// ---- What's on the page ----

const shown = (selector: string): Promise<string[]> =>
  js('return [...document.querySelectorAll(arguments[0])].filter((node) => node.checkVisibility()).map((node) => node.textContent.trim())', selector)
const sparks = (): Promise<string[]> => shown('.Spark .Title')
// Also while the menu it is in is closed.
const status = (): Promise<string> =>
  js("return document.querySelector('#signedIn').checkVisibility() ? document.querySelector('#status').textContent.trim() : ''")
// Those with words: the two round ones have an icon.
const buttons = (): Promise<string[]> => shown('button:not(.Spark, .Clear, #account, #viewPick *)')
const said = (): Promise<string[]> =>
  js(`const toasts = [...(document.querySelector('#firedial-toasts')?.children ?? [])].map((each) => JSON.parse(each.firedialKey)[0])
    return [...document.querySelectorAll('#problem, #empty')].map((node) => node.textContent.trim()).concat(toasts).filter(Boolean)`)
const skeletons = (): Promise<number> => js("return [...document.querySelectorAll('.PhoneSkeleton')].filter((node) => node.checkVisibility()).length")
const hold = (): void => {
  Object.assign(cloud, { held: [], holdsAll: true })
}
const asksCloud = (): Promise<void> => until('the cloud is asked', () => Promise.resolve(cloud.held !== null && cloud.held.length > 0))
const settled = (): Promise<void> =>
  until(
    'nothing under way',
    async () => (await status()) !== 'Syncing…' && ([await status(), ...(await said())].some(Boolean) || (await shown('[data-cloud]')).length > 0)
  )

async function tap(name: string): Promise<void> {
  const [button] = await driver.findElements(By.xpath(`//button[normalize-space()='${name}' or @aria-label='${name}']`))
  assert.ok(button, `no button ${name}`)
  await button.click()
}
const open = async (hash = ''): Promise<void> => {
  await driver.get('about:blank')
  await driver.get(PHONE + hash)
  if (!cloud.held) await settled()
}
async function signIn(previews = false): Promise<void> {
  await open()
  if (previews) await pickPreviews()
  await tap('Sign in with Google Drive')
  await is('synced', status, 'Synced just now')
  await until('the page kept for offline', () => js('return navigator.serviceWorker.ready.then((it) => it.active?.state === "activated")'))
  if (previews) await until('previews', previewsShown)
  cloud.log.length = 0
}
// Picked on this phone before: the page hides them by itself.
const pickPreviews = (): Promise<void> => js("localStorage.setItem('showsPreviews', 'yes')")
const previewsShown = (): Promise<boolean> =>
  js('const all = [...document.querySelectorAll(".Spark .Thumb")]; return all.length > 0 && all.every((box) => box.querySelector("img")?.complete)')
const noToken = async (): Promise<void> => {
  assert.equal(await driver.getCurrentUrl(), PHONE)
}
const left = (): Promise<unknown> =>
  js(`return Promise.all([indexedDB.databases(), caches.keys(), navigator.serviceWorker.getRegistrations()])
    .then((all) => [...all.map((each) => each.length), localStorage.length, sessionStorage.length])`)

// ---- The view list and the account menu ----

const GROUPS = '[role=group][aria-label=Views], [role=group][aria-label=Labels]'
const isSeen = (selector: string): Promise<boolean> =>
  js('return [...document.querySelectorAll(arguments[0])].some((node) => node.checkVisibility({ visibilityProperty: true }))', selector)
const nameOf = (selector: string): Promise<string> => driver.findElement(By.css(selector)).getAccessibleName()
const expanded = (): Promise<string | null> => driver.findElement(By.css('#account')).getAttribute('aria-expanded')

async function openList(): Promise<void> {
  await driver.findElement(By.css('#viewPick button')).click()
  await until('the view list', () => isSeen(GROUPS))
}
async function pick(group: 'Views' | 'Labels', name: string): Promise<void> {
  await openList()
  const found = await driver.findElements(By.xpath(`//*[@role='group' and @aria-label='${group}']//*[normalize-space()='${name}']`))
  const entry = found.at(-1) // the innermost
  assert.ok(entry, `${group} has no ${name}`)
  await entry.click()
}
// The names in one of the list's two parts, as far as it's seen.
const entries = (group: string): Promise<string[]> =>
  js(
    `const group = document.querySelector('[role=group][aria-label=' + arguments[0] + ']')
    if (!group?.checkVisibility()) return []
    const names = [...group.querySelectorAll('*')].filter((node) => ![...node.children].some((child) => child.textContent.trim()))
    return names.map((node) => node.textContent.trim()).filter((name) => name && name !== arguments[0])`,
    group
  )
const picked = (): Promise<string[]> =>
  js(`return [...document.querySelectorAll('[role=group] :is([aria-selected=true], [aria-checked=true], [aria-current=true])')]
    .map((node) => node.textContent.trim())`)
const listClosed = (): Promise<void> => until('the view list closed', async () => !(await isSeen(GROUPS)))

async function openAccount(): Promise<void> {
  if (!(await isSeen('#accountMenu'))) await driver.findElement(By.css('#account')).click()
  await until('the account menu', () => isSeen('#accountMenu'))
  assert.equal(await expanded(), 'true')
}
const accountClosed = (): Promise<void> => until('the account menu closed', async () => !(await isSeen('#accountMenu')) && (await expanded()) === 'false')
async function signOut(): Promise<void> {
  await openAccount()
  await tap('Sign out')
}
// On the logo: nothing to press there.
async function tapOutside(): Promise<void> {
  const [x = 0, y = 0] = await js<number[]>(
    "const box = document.querySelector('#signedIn .Logo').getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]"
  )
  await driver
    .actions()
    .move({ x: Math.round(x), y: Math.round(y) })
    .click()
    .perform()
}

// ---- The rules ----

type Phrase = readonly [pattern: string, run: (...names: string[]) => Promise<unknown>]
const NAME = '`([^`]*)`'
const NAMES = '(nothing|`[^`]*`(?:, `[^`]*`)*)'
const namesIn = (names: string): string[] => [...names.matchAll(/`([^`]*)`/g)].map(([, name = '']) => name)
const now = (run: () => void): (() => Promise<void>) => {
  return () => {
    run()
    return Promise.resolve()
  }
}

const DO: readonly Phrase[] = [
  ['open the page', () => open()],
  ['open the page with a made-up token', () => open('#state=1&access_token=made-up&expires_in=3600')],
  [`tap ${NAME}`, (name = '') => tap(name)],
  [
    `tap the spark ${NAME}`,
    async (name = '') => {
      await driver.findElement(By.xpath(`//*[contains(@class, 'Title') and text()='${name}']`)).click()
    }
  ],
  [`type ${NAME}`, async (text = '') => driver.findElement(By.css('#search')).sendKeys(text)],
  ['open the view list', openList],
  [`pick the view ${NAME}`, (name = '') => pick('Views', name)],
  [`pick the label ${NAME}`, (name = '') => pick('Labels', name)],
  ['open the account menu', openAccount],
  ['tap outside', tapOutside],
  ['press `Escape`', () => driver.actions().sendKeys(Key.ESCAPE).perform()],
  ['the cloud answers', () => asksCloud().then(release)],
  [
    'the connection is lost',
    async () => {
      await asksCloud()
      connection(false)
      release()
    }
  ],
  [
    'the connection is back',
    async () => {
      connection(true)
      await js("window.dispatchEvent(new Event('online'))")
    }
  ]
]
const connection = (isThere: boolean): void => {
  cloud.isDown = !isThere
  site.isDown = !isThere
}
const GIVEN: readonly Phrase[] = [
  ...DO,
  ['the page is open', () => open()],
  ["the cloud doesn't answer yet", now(hold)],
  ['signed in', () => signIn()],
  ['signed in with previews', () => signIn(true)],
  [
    'FireDial shows icons for previews',
    now(() => {
      syncedIs(SPARKS, { showIcons: true }, {}, VIEWS)
    })
  ],
  [
    'nothing is synced',
    now(() => {
      cloud.files.clear()
    })
  ],
  [
    `${NAME} is all that is synced`,
    (name = '') => {
      syncedIs([{ title: name }])
      cloud.log.length = 0
      return Promise.resolve()
    }
  ],
  [
    'there is no connection',
    now(() => {
      connection(false)
    })
  ],
  [
    'the access ran out',
    now(() => {
      cloud.token = 'another'
    })
  ],
  [
    'the cloud asks for a sign-in',
    now(() => {
      cloud.signedIn = false
    })
  ],
  ["what is synced can't be read", now(() => void save('state.json', '{', { version: 'broken' }, 'sync'))]
]
const says = (text = ''): Promise<void> => until(`it says ${text}`, async () => (await said()).includes(text))
const THEN: readonly Phrase[] = [
  [`the sparks are ${NAMES}`, (names = '') => is('the sparks', sparks, namesIn(names))],
  [`the buttons are ${NAMES}`, (names = '') => is('the buttons', buttons, namesIn(names))],
  [`the status is ${NAME}`, (text) => is('the status', status, text)],
  ['the skeletons are there', () => until('the skeletons', async () => (await skeletons()) > 0)],
  ['the skeletons are gone', () => is('the skeletons', skeletons, 0)],
  [`the heading is ${NAMES}`, (names = '') => is('the heading', () => shown('#viewName'), namesIn(names))],
  [`the views listed are ${NAMES}`, (names = '') => is('the views', () => entries('Views'), namesIn(names))],
  [`the labels listed are ${NAMES}`, (names = '') => is('the labels', () => entries('Labels'), namesIn(names))],
  [`${NAME} is picked`, (name) => is('picked', picked, [name])],
  [`the view button is ${NAME}`, (name) => is('the view button', () => nameOf('#viewPick button'), name)],
  ['the view list is closed', listClosed],
  [`the account button is ${NAME}`, (name) => is('the account button', () => nameOf('#account'), name)],
  [`the account menu says ${NAME}`, (text) => is('in the menu', () => shown('#accountMenu #status'), [text])],
  [
    `the account menu offers ${NAMES}`,
    async (names = '') => {
      await openAccount()
      await is('in the menu', () => shown('#accountMenu button'), namesIn(names))
    }
  ],
  ['the account menu is closed', accountClosed],
  [`(?:the page|it) says ${NAME}`, says],
  [`the tab goes to ${NAME}`, (url) => is('the tab', () => driver.getCurrentUrl(), url)],
  ['the previews are there', () => until('the previews', previewsShown)],
  ['no preview is there', () => is('previews', () => js('return document.querySelectorAll(".Spark .Thumb:not(.Thumb--small) img").length'), 0)],
  ['the page is still there', noToken],
  [`copied is ${NAME}`, (text) => is('the clipboard', () => js('return navigator.clipboard.readText()'), text)],
  ["the page's URL holds no token", noToken],
  [
    'no cloud was asked',
    now(() => {
      assert.deepEqual(
        cloud.requests.filter((request) => !request.includes(' firedial.org/') && /google|microsoft|1drv/.test(request) && /oauth2|drive|graph/.test(request)),
        []
      )
    })
  ],
  [
    'nobody was asked to sign in',
    now(() => {
      assert.deepEqual(
        cloud.log.filter((line) => line.includes(' asking')),
        []
      )
    })
  ],
  ['nothing is left on the phone', () => is('what is left', left, [0, 0, 0, 0, 0])],
  [
    'the access was not taken back at Google',
    now(() => {
      assert.ok(!cloud.log.includes('revoked'))
    })
  ]
]

async function say(cell: string | undefined, phrases: readonly Phrase[]): Promise<void> {
  for (const phrase of cellPhrases(cell)) {
    const found = phrases.flatMap(([pattern, run]) => {
      const match = new RegExp(`^${pattern}$`).exec(phrase)
      return match ? [{ run, names: match.slice(1) }] : []
    })
    const [first] = found
    assert.ok(first, `nobody knows: ${phrase}`)
    await first.run(...first.names)
  }
}

for (const { Rule, Given, Do, Then } of ROWS)
  if (Rule !== undefined)
    test(`${Rule}: ${[Given, Do].filter(Boolean).join(' · ')}`, async () => {
      await say(Given, GIVEN)
      await say(Do, DO)
      await say(Then, THEN)
    })

// ---- Beyond the rules ----

test('a sign-in with another account leaves nothing of the one before', async () => {
  await signIn()
  cloud.token = 'another'
  syncedIs([{ title: 'Delta' }])
  await js("localStorage.setItem('account', JSON.stringify({ cloud: 'google-drive', email: 'another@example.com' }))")
  cloud.signedIn = false
  await open()
  await is('paused', status, 'Paused')
  await tap('Sign in again')
  await is('synced', status, 'Synced just now')
  assert.deepEqual(await sparks(), ['Delta'])
  assert.match(await js<string>("return localStorage.getItem('account')"), /someone@example\.com/)
})

// As kept on the phone.
const pickLabel = (name: string): Promise<void> =>
  js("localStorage.setItem('pick', JSON.stringify({ copy: JSON.parse(localStorage.getItem('account')).copy, id: arguments[0] }))", idOfLabel(name))
const idOfLabel = (name: string): number => new Lists().idOf(LabelName.parse(name))

test('the label picked stays open after an update, and a search looks beyond it', async () => {
  await signIn()
  await pickLabel('news')
  syncedIs([...SPARKS, { title: 'Delta', labels: ['news'] }])
  await open()
  await is('the label', sparks, ['Alpha', 'Delta'])
  await driver.findElement(By.css('#search')).sendKeys('bet')
  await is('the search', sparks, ['Beta'])
  await tap('Clear')
  await is('the label again', sparks, ['Alpha', 'Delta'])
  syncedIs([{ title: 'Beta', labels: ['web'] }])
  await open()
  await is('the label is gone', sparks, ['Beta'])
})

test('a spark that stays on the page keeps its preview', async () => {
  await signIn(true)
  await js("window.kept = document.querySelectorAll('.Spark img')[1]")
  await driver.findElement(By.css('#search')).sendKeys('bet')
  await is('the search', sparks, ['Beta'])
  await tap('Clear')
  await is('all', sparks, ['Alpha', 'Beta', 'Gamma', 'Notes'])
  await until('previews', previewsShown)
  assert.equal(await js("return document.querySelectorAll('.Spark img')[1] === window.kept"), true)
})

test('the synced settings: color, theme and icons for previews', async () => {
  syncedIs(
    [{ title: 'Alpha', preview: picture('#1d4ed8') }],
    { theme: 'dark', color: 'custom', customColor: '#00aa88', showIcons: true },
    {
      'https://alpha.example': picture('#be123c', 64)
    }
  )
  await signIn()
  const look = (): Promise<unknown> =>
    js(`const { theme, color } = document.documentElement.dataset
      return [theme, color, getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), document.querySelector('meta[name=theme-color]').content.trim()]`)
  assert.deepEqual(await look(), ['dark', 'custom', '#00aa88', '#17171a'])
  assert.ok((await js<string>("return document.querySelector('.Thumb--small img').src")).includes('be123c'))
  assert.ok(!cloud.requests.some((request) => request.includes('/files/file-') && request.includes('thumb')))
})

test('signing out in one tab signs the other out too', async () => {
  await signIn()
  const first = await driver.getWindowHandle()
  await driver.switchTo().newWindow('tab')
  await open()
  await signOut()
  await is('signed out', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  await is('what is left', left, [0, 0, 0, 0, 0])
  await driver.close()
  await driver.switchTo().window(first)
  await is('signed out here', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  await is('what is left', left, [0, 0, 0, 0, 0])
})

// A phone puts tabs in the background to sleep: they hear nothing, and keep the copy open.
test('signing out and in again works while another tab sleeps', async () => {
  await signIn()
  const asleep = await driver.getWindowHandle()
  await driver.sendDevToolsCommand('Page.setWebLifecycleState', { state: 'frozen' })
  await driver.switchTo().newWindow('tab')
  await open()
  await is('synced', status, 'Synced just now')
  await signOut()
  await is('signed out', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  const kept = `return indexedDB.databases().then((all) => Promise.all(all.map(({ name }) => new Promise((resolve) => {
    const request = indexedDB.open(name)
    request.onsuccess = () => { request.result.transaction('copy').objectStore('copy').count().onsuccess = (event) => resolve(event.target.result) }
    setTimeout(resolve, 500, 0) // being deleted
  })))).then((counts) => counts.reduce((sum, count) => sum + count, 0))`
  assert.equal(await js(kept), 0)
  await tap('Sign in with Google Drive')
  await is('synced again', status, 'Synced just now')
  assert.deepEqual(await sparks(), ['Alpha', 'Beta', 'Gamma', 'Notes'])
  await signOut()
  await is('signed out again', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  await driver.close()
  await driver.switchTo().window(asleep)
  await driver.sendDevToolsCommand('Page.setWebLifecycleState', { state: 'active' })
  await is('awake, signed out too', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  await is('what is left', left, [0, 0, 0, 0, 0])
})

// ---- The access ran out, and the hidden frame can't renew it: a trip ----

const trips = (): string[] => cloud.log.filter((line) => line.includes(' silent ') && !line.includes('in a frame'))
const asked = (): string[] => cloud.log.filter((line) => line.includes(' asking'))
const back = async (): Promise<void> => {
  await driver.get('about:blank')
  await driver.get(PHONE)
}

const lookAgain = (): Promise<void> => js("const now = Date.now; Date.now = () => now() + 3_600_000; document.dispatchEvent(new Event('visibilitychange'))")

for (const name of ['Google Drive', 'OneDrive'])
  test(`opened with the access run out, the page updates by itself, ${name}`, async () => {
    await open()
    await tap(`Sign in with ${name}`)
    await is('synced', status, 'Synced just now')
    Object.assign(cloud, { token: 'another', noFrames: true })
    cloud.log.length = 0
    syncedIs([{ title: 'Delta' }])
    await back()
    await is('updated', sparks, ['Delta'])
    await is('synced', status, 'Synced just now')
    assert.equal(trips().length, 1)
    assert.match(trips().join(), /someone@example\.com$/)
    assert.deepEqual(asked(), [])
    await noToken()
    assert.equal(await js('return navigation.entries().length'), 1) // the trip adds none for Back
  })

test('looked at again an hour later, the page updates by itself; scrolled, it stays', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true })
  syncedIs([{ title: 'Delta' }])
  await lookAgain()
  await is('updated', sparks, ['Delta'])
  assert.equal(trips().length, 1)
  syncedIs(Array.from({ length: 60 }, (_, at) => ({ title: `Spark ${at}` })))
  await open()
  await is('synced', status, 'Synced just now')
  await js('scrollTo(0, 300)')
  cloud.token = 'yet another'
  await lookAgain()
  await is('paused', status, 'Paused')
  assert.equal(trips().length, 1)
})

test('refused, the page is paused after one trip, also when it is looked at again', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true, signedIn: false })
  await back()
  await is('paused', status, 'Paused')
  await until('back from the trip', () => Promise.resolve(trips().length === 1))
  await is('paused', status, 'Paused')
  assert.deepEqual(await sparks(), ['Alpha', 'Beta', 'Gamma', 'Notes'])
  await lookAgain()
  await driver.sleep(1500)
  await is('still paused', status, 'Paused')
  assert.equal(trips().length, 1)
  assert.deepEqual(asked(), [])
})

test('a token that never works brings no second trip', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true, neverWorks: true })
  await back()
  await until('back from the trip', () => Promise.resolve(trips().length === 1))
  await is('paused', status, 'Paused')
  await driver.sleep(1500)
  assert.equal(trips().length, 1)
})

test('without a connection, no trip', async () => {
  await signIn()
  cloud.noFrames = true
  await js("localStorage.removeItem('token')")
  connection(false)
  await back()
  await is('offline', status, 'Offline')
  assert.deepEqual(await sparks(), ['Alpha', 'Beta', 'Gamma', 'Notes'])
  assert.deepEqual(trips(), [])
  await noToken()
})

test('no trip while the user searches', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true, slowFrames: 1500 })
  await back()
  await driver.findElement(By.css('#search')).sendKeys('bet')
  await is('paused', status, 'Paused')
  await driver.sleep(500)
  assert.deepEqual(await sparks(), ['Beta'])
  assert.deepEqual(trips(), [])
})

test('a trip that is slow to leave stops as the user scrolls', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true, slowFrames: 700, slowTrips: 3000 })
  await back()
  // By a timer: the driver itself waits for a page under way.
  await js("window.isSame = true; setTimeout(() => document.dispatchEvent(new Event('scroll')), 1700)")
  await until('on its way', () => Promise.resolve(trips().length === 1))
  await is('paused', status, 'Paused')
  await driver.sleep(3000)
  assert.equal(await js('return window.isSame'), true)
})

test('Sync now asks once however often it is tapped, keeps the focus, and never leaves the page', async () => {
  await signIn()
  Object.assign(cloud, { token: 'another', noFrames: true, slowFrames: 1000 })
  await openAccount()
  // As a screen reader does: no pointer, only the click.
  await js("window.isSame = true; const button = document.querySelector('#syncNow'); button.focus(); button.click(); button.click()")
  assert.equal(await status(), 'Syncing…')
  await tap('Sync now')
  await is('paused', status, 'Paused')
  await driver.sleep(1500)
  assert.equal(await status(), 'Paused')
  assert.equal(cloud.log.filter((line) => line.includes('in a frame')).length, 1)
  assert.deepEqual(trips(), [])
  assert.deepEqual(await js("return [window.isSame, document.activeElement.id, document.querySelector('#accountMenu').hidden]"), [true, 'syncNow', false])
})

// The first version of the page left phones with a database that never opens.
test('a sign-in from before copies had names goes on, and the old copy goes', async () => {
  await signIn()
  await js(`const { cloud, email } = JSON.parse(localStorage.getItem('account'))
    localStorage.setItem('account', JSON.stringify({ cloud, email }))
    return new Promise((resolve) => { indexedDB.open('firedial', 1).onsuccess = ({ target }) => { target.result.close(); resolve() } })`)
  await open()
  await is('synced', status, 'Synced just now')
  await is('the copies', () => js('return indexedDB.databases().then((all) => all.map(({ name }) => name))'), ['copy'])
})

test('the status is always one line, and nothing moves as it changes', async (t) => {
  t.after(() => resize(360, 740))
  await signIn()
  for (const width of [320, 360, 412]) {
    await resize(width, 740)
    await openAccount()
    const seen = await js<string[]>(`const status = document.querySelector('#status')
      const lines = () => {
        const range = document.createRange()
        range.selectNodeContents(status)
        return range.getClientRects().length
      }
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      return ['Synced just now', 'Synced 48 min ago', 'Synced 23 h ago', 'Offline'].map((text) => {
        status.textContent = text
        const menu = box('#accountMenu')
        if (lines() !== 1 || status.scrollWidth > status.offsetWidth) return text + ': not one line'
        if (menu.left < 0 || menu.right > innerWidth) return text + ': off the screen'
        const logo = box('#signedIn .Logo')
        return JSON.stringify([box('#syncNow').top, box('#signOut').top, box('#account').left, box('#account').top, logo.width > 55, logo.width])
      })`)
    const [first = ''] = seen
    assert.ok(first.startsWith('['), `${width}: ${first}`)
    assert.deepEqual(seen, [first, first, first, first], String(width))
    assert.match(first, /true/, `${width}: the logo is squeezed`)
  }
})

// ---- Until the first sparks are there ----

const SIZES = [
  [390, 844],
  [320, 568],
  [844, 390],
  [820, 1180]
] as const

test('the skeletons fill the screen, and the first sparks take their place exactly', async (t) => {
  t.after(() => resize(360, 740))
  for (const [width, height] of SIZES) {
    await resize(width, height)
    await driver.sendDevToolsCommand('Storage.clearDataForOrigin', { origin: new URL(PHONE).origin, storageTypes: 'all' })
    syncedIs(sparksOf(60, false))
    hold()
    await open()
    await tap('Sign in with Google Drive')
    await asksCloud() // who signed in: the page has no account yet
    await until('the skeletons', async () => (await skeletons()) > 0)
    // Which tiles are in sight, and so laid out, the browser finds out while it draws the frame: until then they are as high as mobile.css guesses.
    await driver.executeAsyncScript('const done = arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done()))')
    const boxes = (tile: string): Promise<number[][]> =>
      js(
        `return [...document.querySelectorAll(arguments[0])].filter((node) => node.getBoundingClientRect().top < innerHeight)
          .flatMap((node) => [node, node.firstChild, node.lastChild]).map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect()
            return [x, y, width, height].map((each) => Math.round(each * 10) / 10)
          })`,
        tile
      )
    const before = await boxes('.PhoneSkeleton')
    assert.ok(
      await js("return document.querySelector('.PhoneSkeleton:last-child').getBoundingClientRect().bottom >= innerHeight"),
      `${width}: the screen isn't full`
    )
    assert.equal(await js("return document.querySelector('#account').closest('[inert]') !== null"), true, "its menu isn't there yet")

    await js("window.first = document.querySelector('.PhoneSkeleton')")
    for (const go of cloud.held?.splice(0) ?? []) go() // now what is synced
    await is('syncing', status, 'Syncing…')
    await asksCloud()
    assert.equal(await js("return window.first === document.querySelector('.PhoneSkeleton')"), true, 'they pulse on')
    assert.deepEqual(await boxes('.PhoneSkeleton'), before)
    assert.equal(await js("return document.querySelector('#account').closest('[inert]')"), null)
    release()
    await is('synced', status, 'Synced just now')
    assert.equal(await skeletons(), 0)
    assert.deepEqual(await boxes('.Spark'), before, String(width))
  }
})

test('the skeletons go when the page is paused, and stand still with reduced motion', async (t) => {
  t.after(() => driver.sendDevToolsCommand('Emulation.setEmulatedMedia', { features: [] }))
  const animated = (): Promise<string[]> =>
    js(
      "const tile = document.querySelector('.PhoneSkeleton'); return [getComputedStyle(tile.firstChild), getComputedStyle(tile.lastChild, '::before')].map((each) => each.animationName)"
    )
  hold()
  await open()
  await tap('Sign in with Google Drive')
  await asksCloud()
  await until('the skeletons', async () => (await skeletons()) > 0)
  assert.deepEqual(await animated(), ['pulse', 'pulse'])
  await driver.sendDevToolsCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  assert.deepEqual(await animated(), ['none', 'none'])
  Object.assign(cloud, { token: 'another', signedIn: false })
  release()
  await is('paused', status, 'Paused')
  assert.equal(await skeletons(), 0)
})

test('with a copy on the phone, no skeleton shows up, also after a sign-in', async () => {
  await signIn()
  await driver.sendDevToolsCommand('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.seen = false
      new MutationObserver(() => { window.seen ||= document.querySelector('.PhoneSkeleton') !== null }).observe(document, { childList: true, subtree: true })`
  })
  const seen = (): Promise<boolean> => js('return window.seen')
  await open()
  assert.equal(await seen(), false)
  Object.assign(cloud, { token: 'another', signedIn: false })
  await open()
  await tap('Sign in again')
  await is('synced', status, 'Synced just now')
  assert.equal(await seen(), false)
  await signOut()
  await is('signed out', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
  await tap('Sign in with Google Drive')
  await is('synced', status, 'Synced just now')
  assert.equal(await seen(), true) // the first time again
})

// The new sync's file of one browser; state.json is what an older FireDial left before it.
test('the sync files count, not the outdated state.json next to them', async () => {
  const client = '11111111-1111-4111-8111-111111111111'
  const at = { time: Date.now(), by: client }
  const sparkOf = (title: string, pos: string): Entity =>
    new Map(Object.entries<Value>({ title, url: `https://${title.toLowerCase()}.example/`, pos, thumb: 't0' }).map(([prop, value]) => [prop, { value, at }]))
  const state: State = new Map([
    ['s0', sparkOf('Delta', 'aaaaaaaa')],
    ['s1', sparkOf('Zeta', 'bbbbbbbb')]
  ])
  save(syncFileName(client, 'all'), await encode(state, client), { version: 'v1' }, 'sync')
  await signIn()
  assert.deepEqual(await sparks(), ['Delta', 'Zeta'])
  assert.deepEqual(readsOf('state.json'), [])
  assert.deepEqual(readsOf('sync-'), [syncFileName(client, 'all')])
})

// ---- The open view's name ----

test("a view's name is plain text on one line, on the tiles' left edge, and moves nothing", async () => {
  const long = '<b>A label</b> with a name that is much too long for a phone'
  syncedIs([...SPARKS, { title: 'Delta', labels: [long], preview: picture('#0f766e') }])
  await signIn()
  const places = (): Promise<number[]> =>
    js(`const [name, tile] = ['#viewName', '.Spark'].map((each) => document.querySelector(each).getBoundingClientRect())
      return [name.left - tile.left, name.height, tile.top]`)
  const before = await places()
  assert.deepEqual(before.slice(0, 2), [0, 32])
  await pick('Labels', long)
  await is('its sparks', sparks, ['Delta'])
  assert.deepEqual(await shown('#viewName'), [long])
  assert.deepEqual(await places(), before)
  assert.equal(await js("const name = document.querySelector('#viewName'); return name.scrollWidth > name.clientWidth"), true)
})

// ---- The bar at the bottom ----

// As the keyboard does, a lower screen.
const resize = (width: number, height: number): Promise<void> =>
  driver.sendDevToolsCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })

const ROUND = '#viewPick button'
const FIELD = ':has(> #search)'
interface Box {
  top: number
  bottom: number
  width: number
  height: number
}
const boxOf = (selector: string): Promise<Box> => js('return document.querySelector(arguments[0]).getBoundingClientRect().toJSON()', selector)
async function isBigEnough(...selectors: string[]): Promise<void> {
  for (const selector of selectors) {
    const { width, height } = await boxOf(selector)
    assert.ok(width >= 44 && height >= 44, `${selector} is ${width} x ${height}`)
  }
}
// Its lower edge at the lower edge of what's seen, with a little room at most.
const atBottom = (selector: string): Promise<void> =>
  until(`${selector} at the bottom`, async () => {
    const gap = (await js<number>('return visualViewport.height')) - (await boxOf(selector)).bottom
    return gap > -1 && gap <= 16
  })
const lastSparkAbove = (selector: string): Promise<void> =>
  until(`the last spark above ${selector}`, async () => {
    await js('scrollTo(0, document.documentElement.scrollHeight)')
    return (await boxOf('.Spark:last-child')).bottom <= (await boxOf(selector)).top
  })

// All names of the open list, each as what's tapped.
const ENTRIES = `[...document.querySelectorAll('${GROUPS} *')]
  .filter((node) => !node.closest('[aria-hidden=true]') && node.textContent.trim() && ![...node.children].some((child) => child.textContent.trim()))
  .map((node) => node.closest('button, a, label, [tabindex], [role=option], [role=menuitemradio], [role=radio]') ?? node)`

const sparksOf = (count: number, labelled: boolean): Given[] =>
  Array.from({ length: count }, (_, at) => ({ title: `Spark ${at}`, labels: labelled ? [`label ${at}`] : [] }))
async function signInToSparks(count: number): Promise<void> {
  syncedIs(sparksOf(count, false))
  await open()
  await tap('Sign in with Google Drive')
  await is('synced', status, 'Synced just now')
}

for (const height of [844, 480])
  test(`390 x ${height}: the bar is at the bottom, and a search has its whole width`, async (t) => {
    t.after(() => resize(360, 740))
    await resize(390, height)
    await signInToSparks(40)
    await atBottom(ROUND)
    await atBottom(FIELD)
    const [round, field] = [await boxOf(ROUND), await boxOf(FIELD)]
    assert.ok(Math.abs(round.top + round.height / 2 - field.top - field.height / 2) <= 2, 'the button and the field share a line')
    await isBigEnough('#account', ROUND, FIELD)
    await lastSparkAbove(ROUND)
    await lastSparkAbove(FIELD)
    await atBottom(ROUND)

    await driver.findElement(By.css('#search')).click()
    await until('the whole width', async () => !(await isSeen(ROUND)) && (await boxOf(FIELD)).width >= 0.85 * 390)
    await driver.findElement(By.css('#search')).sendKeys('abcdefghij klmnopqrst uvwxyzab')
    await atBottom(FIELD)
    await isBigEnough(FIELD, '#searchBox .Clear')
    const cut = await js<string[]>(`const input = document.querySelector('#search')
      const { left, right, top, height } = input.getBoundingClientRect()
      const { paddingLeft, paddingRight } = getComputedStyle(input)
      const from = left + parseFloat(paddingLeft) + 1
      const to = right - parseFloat(paddingRight) - 1
      const covered = Array.from({ length: 21 }, (_, at) => from + ((to - from) * at) / 20)
        .filter((x) => document.elementFromPoint(x, top + height / 2) !== input)
        .map((x) => 'covered at ' + Math.round(x))
      return input.scrollWidth > input.clientWidth ? [...covered, 'the text is cut'] : covered`)
    assert.deepEqual(cut, [])

    await driver.findElement(By.css('#search')).sendKeys(Key.ENTER) // the keyboard goes
    assert.equal(await isSeen(ROUND), false, 'a search left with text keeps the width')
    await tap('Clear')
    await js("document.querySelector('#search').blur()")
    await until('the button back', () => isSeen(ROUND))

    Object.assign(cloud, { token: 'another', signedIn: false })
    await open()
    await is('paused', status, 'Paused')
    await until('Sign in again just above the bar', async () => {
      const gap = (await boxOf(ROUND)).top - (await boxOf('#signInAgain')).bottom
      return gap >= 0 && gap <= 24
    })
    await isBigEnough('#signInAgain')
    await lastSparkAbove('#signInAgain')
  })

for (const height of [844, 480])
  test(`390 x ${height}: the view list opens upward, inside the screen, and scrolls`, async (t) => {
    t.after(() => resize(360, 740))
    await resize(390, height)
    const faults = (): Promise<string[]> =>
      js(`const button = document.querySelector('${ROUND}').getBoundingClientRect()
        return ${ENTRIES}.flatMap((node) => {
          const { top, bottom, left, right, width, height } = node.getBoundingClientRect()
          // on the lower screen it may have to scroll: see the long list
          const isIn = ${height} < 844 || top >= 0 && left >= 0 && right <= innerWidth && bottom <= button.top + 1
          return [...(isIn ? [] : [node.textContent + ': outside']), ...(width >= 44 && height >= 44 ? [] : [node.textContent + ': small'])]
        })`)
    await signIn()
    await openList()
    await is('a short list', faults, [])
    await tapOutside()
    await listClosed()
    await openAccount()
    await isBigEnough('#syncNow', '#previews', '#signOut')

    syncedIs(sparksOf(40, true))
    await open()
    await is('synced', status, 'Synced just now')
    await openList()
    await is(
      'a long list',
      () =>
        js(`const button = document.querySelector('${ROUND}').getBoundingClientRect()
        let list = document.querySelector('[role=group][aria-label=Labels]')
        while (list && !(list.scrollHeight > list.clientHeight && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement
        if (!list) return 'does not scroll'
        const { top, bottom, left, right } = list.getBoundingClientRect()
        if (top < 0 || left < 0 || right > innerWidth || bottom > button.top + 1) return 'outside: ' + [top, bottom, left, right].join()
        const entries = ${ENTRIES}
        const isHit = (node) => {
          const box = node.getBoundingClientRect()
          return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        }
        if (entries.some((node) => node.getBoundingClientRect().height < 44)) return 'an entry is small'
        list.scrollTop = 0
        if (!isHit(entries[0])) return 'the first is out of reach'
        list.scrollTop = list.scrollHeight
        return isHit(entries.at(-1)) ? 'fits' : 'the last is out of reach'`),
      'fits'
    )
  })

// A finger.
const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0): Promise<void> =>
  driver.sendDevToolsCommand('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })

for (const [width, height] of [
  [390, 844],
  [390, 480],
  [844, 390]
] as const)
  test(`${width} x ${height}: the bar grows into the view list, and the page behind waits`, async (t) => {
    t.after(() => resize(360, 740))
    await resize(width, height)
    syncedIs(sparksOf(40, true))
    await open()
    await tap('Sign in with Google Drive')
    await is('synced', status, 'Synced just now')
    await js('scrollTo(0, 100)')
    await driver.sleep(100) // its scroll event comes later, and closes a list
    const controls = async (): Promise<Box[]> => [await boxOf(ROUND), await boxOf(FIELD)]
    const closed = await controls()
    await openList()
    assert.deepEqual(await controls(), closed, 'the button and the search stay where they are')
    const LIST = '#viewPick [role=listbox]'
    const list = await boxOf(LIST)
    assert.equal(list.width, width)
    assert.ok(height - list.top <= 0.7 * height + 1, 'at most 70% of the screen')
    const sizes = (part: string): Promise<number[]> =>
      js('return [...new Set([...document.querySelectorAll(arguments[0])].map((node) => parseFloat(getComputedStyle(node).fontSize)))]', `${LIST} ${part}`)
    const [heading = 0, ...otherHeadings] = await sizes('.Dropdown__head')
    const [entry = 0, ...otherEntries] = await sizes('.Dropdown__option')
    assert.deepEqual([...otherHeadings, ...otherEntries], [], 'headings are of one size, and so are entries')
    assert.ok(entry > 0 && heading > entry, `headings are larger: ${heading} and ${entry}`)
    assert.equal(await isSeen('#viewPick .Scrollbar'), false)

    const x = Math.round(width / 4)
    const swipe = async (): Promise<void> => {
      const from = Math.round(list.bottom) - 20
      await touch('touchStart', x, from)
      for (let at = 1; at <= 8; at += 1) await touch('touchMove', x, from - at * 15)
      await touch('touchEnd')
    }
    const scrolled = (): Promise<number> => js('return document.querySelector(arguments[0]).scrollTop', LIST)
    await driver.sleep(300) // it has opened
    await swipe()
    await until('the list scrolls', async () => (await scrolled()) > 0)
    await js('const list = document.querySelector(arguments[0]); list.scrollTop = list.scrollHeight', LIST)
    await swipe() // beyond its end
    assert.equal(await js('return scrollY'), 100, 'the page scrolled with the list')
    assert.ok(await isSeen(GROUPS))

    const y = await js<number>(
      `const [x, end] = arguments
      return Array.from({ length: end }, (_, at) => end - at).find((y) => document.elementsFromPoint(x, y).some((node) => node.closest('.Spark')))`,
      x,
      Math.floor(list.top) - 5
    )
    const tapPage = (): Promise<void> => touch('touchStart', x, y).then(() => touch('touchEnd'))
    await tapPage()
    await listClosed()
    await driver.sleep(300)
    await noToken() // the spark's page would be another URL

    await openList()
    await driver.findElement(By.css('#search')).click()
    await listClosed()
    assert.equal(await js('return document.activeElement.id'), 'search')
    await js('document.activeElement.blur()')
    await until('the button back', () => isSeen(ROUND))
    await tapPage()
    await until('the spark opens', async () => (await driver.getCurrentUrl()) !== PHONE)
  })

test('another view or label brings no preview from the cloud a second time', async () => {
  await signIn(true)
  for (const [group, name, expected] of [
    ['Labels', 'news', ['Alpha']],
    ['Views', 'All', ['Alpha', 'Beta', 'Gamma', 'Notes']],
    ['Views', 'web', ['Beta']],
    ['Views', 'All', ['Alpha', 'Beta', 'Gamma', 'Notes']]
  ] as const) {
    await pick(group, name)
    await is(name, sparks, expected)
    await until('previews', previewsShown)
  }
  const previews = [...cloud.files.values()].filter((file) => file.name.startsWith('thumb-'))
  const reads = previews.map(({ id }) => cloud.requests.filter((request) => request === `GET www.googleapis.com/drive/v3/files/${id}`).length)
  assert.deepEqual(reads, [1, 1, 1, 1])
})

test('with the previews hidden, the page reads none', async () => {
  await signIn(true)
  await openAccount()
  await tap('Hide previews')
  syncedIs([...SPARKS, { title: 'Delta', preview: picture('#be123c') }]) // one the phone doesn't have yet
  cloud.requests.length = 0
  const previews = [...cloud.files.values()].filter(({ name }) => /^(thumb|small|previews)-/.test(name))
  assert.ok(previews.length > 0)
  const read = (): string[] => cloud.requests.filter((request) => previews.some(({ id }) => request.endsWith(`/${id}`)))
  await open()
  await is('the sparks', sparks, ['Alpha', 'Beta', 'Delta', 'Gamma', 'Notes'])
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.deepEqual(read(), [])
  await openAccount()
  await tap('Show previews')
  await until('the preview', previewsShown)
  assert.ok(read().length > 0)
})

test('beside a preview of another shape, its edges carry on', async () => {
  const square = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><linearGradient id="g" x2="0" y2="1"><stop stop-color="#c02020"/><stop offset="1" stop-color="#2020c0"/></linearGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>')}`
  syncedIs([{ title: 'Alpha', preview: square }])
  await signIn(true)
  await until('the fill', () => js("return getComputedStyle(document.querySelector('.Spark .Thumb')).backgroundImage.includes('linear-gradient')"))
})

// axe-core's defaults, in each state, light and dark.
const AXE = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
async function axeFindsNothing(state: string): Promise<void> {
  await driver.executeScript(`${AXE}\nwindow.axe = axe`)
  const found = await driver.executeAsyncScript<string[]>(`const done = arguments[arguments.length - 1]
    window.axe.run(document, { resultTypes: ['violations'] }).then((result) =>
      done(result.violations.map((each) => each.id + ': ' + each.nodes.map((node) => node.html.slice(0, 120)).join(' | '))))`)
  assert.deepEqual(found, [], state)
  assert.ok(await js('return document.scrollingElement.scrollWidth <= innerWidth'), `${state}: wider than the screen`)
}
const prefer = (theme: string): Promise<void> =>
  driver.sendDevToolsCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })

for (const theme of ['light', 'dark']) {
  test(`axe finds nothing to complain about, ${theme}`, async () => {
    await prefer(theme)
    await open()
    assert.equal(await js('return document.documentElement.dataset.theme'), theme)
    await axeFindsNothing('signed out')
    hold()
    await tap('Sign in with Google Drive')
    await asksCloud()
    await until('the skeletons', async () => (await skeletons()) > 0)
    await axeFindsNothing('the skeletons')
    release()
    await is('synced', status, 'Synced just now')
    await signOut()
    await is('signed out', buttons, ['Sign in with Google Drive', 'Sign in with OneDrive'])
    await signIn()
    await axeFindsNothing('the sparks')
    await driver.findElement(By.css('#search')).sendKeys('zzz')
    await axeFindsNothing('no matches')
    Object.assign(cloud, { token: 'another', signedIn: false })
    await open()
    await is('paused', status, 'Paused')
    await axeFindsNothing('paused')
  })

  for (const subtleAccent of [false, true])
    test(`axe finds nothing in the view list and the account menu, ${theme}, ${subtleAccent ? 'subtle' : 'bold'}`, async () => {
      await prefer(theme)
      syncedIs(SPARKS, { subtleAccent }, {}, VIEWS)
      await signIn()
      assert.equal(await js('return document.documentElement.dataset.accent'), subtleAccent ? 'subtle' : 'bold')
      await axeFindsNothing('the sparks')
      await openList()
      await axeFindsNothing('the view list')
      await tapOutside()
      await listClosed()
      await openAccount()
      await axeFindsNothing('the account menu')
      await tap('Show previews')
      await until('previews', previewsShown)
      await axeFindsNothing('the previews')
    })
}

for (const name of ['Google Drive', 'OneDrive'])
  test(`too many requests leave no preview empty, ${name}`, async () => {
    cloud.busy = 6
    await open()
    await pickPreviews()
    await tap(`Sign in with ${name}`)
    await is('synced', status, 'Synced just now')
    await until('previews', previewsShown)
    assert.equal(cloud.busy, 0)
  })

test('5,000 sparks: shown at once, and only the previews near the screen are read', async () => {
  const many = Array.from({ length: 5000 }, (_, at) => ({
    title: `Spark ${String(at).padStart(4, '0')}`,
    url: `https://s${at}.example/`,
    preview: picture('#0f766e')
  }))
  syncedIs(many)
  await signInToMany()
  const read = (): number => cloud.requests.filter((request) => /^GET www\.googleapis\.com\/drive\/v3\/files\/./.test(request)).length
  assert.ok(read() < 80, `${read()} files read`)
  const took = await js<number>(`const start = performance.now()
    const input = document.querySelector('#search')
    input.value = '499'
    input.dispatchEvent(new Event('input'))
    document.body.offsetHeight
    return performance.now() - start`)
  assert.ok(took < 1000, `a search takes ${took} ms`)
  assert.equal((await sparks()).length, 15)
  await js(
    "const input = document.querySelector('#search'); input.value = ''; input.dispatchEvent(new Event('input')); scrollTo(0, document.documentElement.scrollHeight)"
  )
  await until('the last preview', () => js("return document.querySelector('.Spark:last-child img')?.complete === true"))
  assert.equal(await js("return document.querySelector('.Spark img') === document.querySelector('.Spark:first-child img')"), false) // given back
  assert.ok(read() < 200, `${read()} files read`)
})
// Files of small previews as FireDial on a computer writes them.
function smallPreviewsOf(count: number): void {
  for (let start = 0; start < count; start += 25) {
    const ids = Array.from({ length: Math.min(25, count - start) }, (_, at) => `t${start + at}`)
    save(`small-${start / 25}.json`, JSON.stringify(Object.fromEntries(ids.map((id) => [id, picture('#be123c')]))), {}, 'sync')
  }
}
const readsOf = (prefix: string): string[] =>
  cloud.requests.flatMap((request) => {
    const name = cloud.files.get(/^GET .*\/(?:files|items)\/([^/]+)/.exec(request)?.[1] ?? '')?.name ?? ''
    return name.startsWith(prefix) ? name : []
  })
const allFilled = (): Promise<boolean> =>
  js(`const seen = [...document.querySelectorAll('.Spark')].filter((node) => { const { top, bottom } = node.getBoundingClientRect(); return bottom > 0 && top < innerHeight })
    return seen.length > 0 && seen.every((node) => node.querySelector('img')?.complete)`)
const toEnd = async (): Promise<void> => {
  const end = await js<number>('return document.documentElement.scrollHeight')
  for (let at = 0; at <= end; at += 600) {
    await js('scrollTo(0, arguments[0])', at)
    await until(`previews at ${at}`, allFilled)
  }
}
const manySynced = (count: number): void => {
  syncedIs(Array.from({ length: count }, (_, at) => ({ title: `Spark ${at}`, preview: picture('#0f766e') })))
}

for (const name of ['Google Drive', 'OneDrive'])
  test(`previews further down come 25 at once, and are there offline, ${name}`, async () => {
    manySynced(100)
    smallPreviewsOf(100)
    cloud.wait = 100 // else the first screen's come one after another
    await open()
    await pickPreviews()
    await tap(`Sign in with ${name}`)
    await is('synced', status, 'Synced just now')
    await until('the first screen', allFilled)
    await toEnd()
    assert.deepEqual(readsOf('small-').toSorted(), ['small-0.json', 'small-1.json', 'small-2.json', 'small-3.json'])
    const singles = readsOf('thumb-')
    assert.ok(singles.length > 0 && singles.length <= 14, `${singles.length} read by themselves`)
    connection(false)
    await open()
    await is('offline', status, 'Offline')
    await toEnd()
  })

// As FireDial names them now: by the oldest spark in each.
test("the new files of small previews fill the previews, and an older FireDial's are not asked for", async () => {
  manySynced(100)
  smallPreviewsOf(100)
  const groups = previewGroups(
    Array.from({ length: 100 }, (_, id) => sparkSchema().parse({ id, title: 'Spark', url: 'https://spark.example/', labels: [], thumb: null }))
  )
  for (const { name, sparks } of groups) save(name, JSON.stringify(Object.fromEntries(sparks.map(({ id }) => [`t${id}`, picture('#be123c')]))), {}, 'sync')
  cloud.wait = 100 // else the first screen's come one after another
  await open()
  await pickPreviews()
  await tap('Sign in with OneDrive')
  await is('synced', status, 'Synced just now')
  await until('the first screen', allFilled)
  await toEnd()
  // Not previews-99.json: a file isn't worth reading for its one spark.
  assert.deepEqual(
    readsOf('previews-').toSorted(),
    [0, 14, 23, 33, 49, 68, 78, 89].map((first) => `previews-${first}.json`)
  )
  assert.deepEqual(readsOf('small-'), [])
  assert.ok(readsOf('thumb-').length <= 14, `${readsOf('thumb-').length} read by themselves`)
  await until('the last one from its file', () => js("return document.querySelector('.Spark:nth-last-child(2) img')?.src.includes('be123c') === true"))
})

test('files of small previews that are missing, broken or incomplete, or too many requests, leave no preview empty', async () => {
  manySynced(100)
  smallPreviewsOf(100)
  save('small-1.json', '{', {}, 'sync')
  save('small-2.json', JSON.stringify({ t50: picture('#be123c'), t51: 'data:text/html,x' }), {}, 'sync')
  for (const { id, name } of cloud.files.values()) if (name === 'small-3.json') cloud.files.delete(id)
  cloud.busy = 14
  await open()
  await pickPreviews()
  await tap('Sign in with Google Drive')
  await is('synced', status, 'Synced just now')
  await toEnd()
  assert.equal(new Set(readsOf('small-')).size, 3)
  assert.equal(cloud.busy, 0)
})

async function signInToMany(): Promise<void> {
  await open()
  await pickPreviews()
  await tap('Sign in with Google Drive')
  await is('synced', status, 'Synced just now')
  await until('the first preview', () => js("return document.querySelector('.Spark img')?.complete === true"))
}
