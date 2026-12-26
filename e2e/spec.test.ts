// The rules of spec/search.md, each run in the search and in Edit view's filter; what the page shows, in the search alone.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { click, driver, home, is, js, open, openView, press, seed, switchTo, until, visible } from './seeded.ts'
import { KEYS, listed, parseStep, rowsOf, stepsIn } from './spec.ts'
import type { Row } from './spec.ts'

const rows = rowsOf('search.md')
const sparks = rows.flatMap(({ Spark, Labels }): [string, string, ...string[]][] =>
  Spark === undefined ? [] : [[Spark, Spark.toLowerCase().replaceAll(' ', '-'), ...listed(Labels)]]
)
const realClick = (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()

interface Place {
  name: string
  field: string
  chips: string
  offers: string
  lit: string
  empty: () => Promise<void>
}
const PLACES: Place[] = [
  {
    name: 'the search',
    field: '#search',
    chips: '#searchChips',
    offers: '#suggest .SuggestItem:is([data-text], [data-label])',
    lit: '.SuggestItem--active',
    empty: async () => {
      await home()
      await open('All')
    }
  },
  {
    name: 'Edit view',
    field: '#filterText',
    chips: '#filterBox',
    offers: '#filterList .PickRow',
    lit: '.PickRow--lit',
    empty: async () => {
      await home()
      await switchTo('Views') // there's a label called Mine too
      await open('Mine')
      await click('#viewFilter')
      await until('Edit view', () => visible('#viewModal'))
      await click('#filterMatch [data-value=on]')
      await click('#filterBox .Chip__remove') // its own label
    }
  }
]

// A chip by its icon and its name.
const chipsIn = ({ chips }: Place): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll(arguments[0] + ' .SearchChip')].map((chip) =>
      ({ '#i-search': '🔍', '#i-plus': '+', '#i-minus': '−' })[chip.querySelector('use').getAttribute('href')] + ' ' + (chip.dataset.text ?? chip.dataset.label))`,
    chips
  )
// A label offered says itself whether it's excluded. In the search nothing else may be lit either.
const offersIn = (rows: string): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll(arguments[0])].map(({ dataset }) =>
      dataset.text === undefined ? (dataset.exclude === undefined ? '+' : '−') + ' ' + dataset.label : '🔍 ' + dataset.text)`,
    rows
  )
const found = async (): Promise<string[]> =>
  js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent).sort()")
// As the page has them, one after the other.
const shown = (selector: string): Promise<string[]> =>
  js('return [...document.querySelectorAll(arguments[0])].map((title) => title.textContent)', `#sparks ${selector} .Title`)

async function run(step: string, { chips, field }: Place): Promise<void> {
  const known = parseStep(step)
  assert.ok(known, `unknown step: ${step}`)
  const { verb, name } = known
  const chip = `${chips} .SearchChip:is([data-label="${name}"], [data-text="${name}"])`
  if (verb === 'add' || verb === 'type') {
    await realClick(field)
    await press(name, ...(verb === 'add' ? [Key.ENTER] : []))
  } else if (verb === 'click') await realClick(chip)
  else if (verb === 'remove') await realClick(`${chips} [data-remove="${name}"]`)
  else await press(KEYS[name] ?? '')
}

const unquoted = (cell: string | undefined): string => (cell ?? '').replaceAll('`', '')
const stepsOf = ({ Typed, Steps }: Row): string[] => (Steps === undefined ? [`add ${Typed ?? ''}`] : stepsIn(Steps))

async function openLabel(name: string): Promise<void> {
  await switchTo('Labels')
  await open(name)
  await is('what is open', openView, name)
  const its = await found()
  await switchTo('Views') // the list Edit view's rules open theirs in
  await is('its sparks still shown', found, its)
}

let isSeeded = false

for (const place of PLACES)
  for (const row of rows.filter(({ Rule, Sparks }) => Rule !== undefined && (Sparks === undefined || place.field === '#search'))) {
    const { Rule = '', Typed, Steps, Offers, Field, Sparks, Open, Click } = row
    const also = row['Also a label']
    test(`${Rule} in ${place.name}: ${Typed ?? Steps ?? ''}`, async () => {
      // a label of its own would be offered in every other rule too
      if (!isSeeded || also !== undefined) await seed({ sparks, labels: ['a web page', ...(also ? [unquoted(also)] : [])], views: ['Mine'] })
      isSeeded = also === undefined
      await place.empty()
      if (Open !== undefined) await openLabel(unquoted(Open))
      for (const step of stepsOf(row)) await run(step, place)
      if (Click !== undefined) await realClick(`${place.offers.split(' ')[0] ?? ''} [data-label="${unquoted(Click)}"]`)
      if (Offers !== undefined) {
        await realClick(place.field)
        await press(unquoted(Typed))
        await is('offers', () => offersIn(place.offers), listed(Offers))
        await is('Enter takes', () => offersIn(place.lit), listed(row['Enter takes']))
        return
      }
      if (Field !== undefined) {
        await is('the field', () => js('return document.querySelector(arguments[0]).value', place.field), unquoted(Field))
        await is('the focus', () => js("return document.activeElement.matches(arguments[0]) ? 'stays' : 'moves on'", place.field), row['Focus'])
        return
      }
      if (Sparks !== undefined) {
        await is('the sparks', () => shown('.Spark[data-id]'), listed(Sparks))
        await is('the views and labels', () => shown('.ViewTile'), listed(row['Views and labels']))
        return
      }
      await is('chips', () => chipsIn(place), listed(row['Chips'] ?? row['Chip']))
      await is('finds', found, listed(row['Finds']))
    })
  }
