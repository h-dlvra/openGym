// @vitest-environment happy-dom
/* Nutrition and sleep (views/Fuel.jsx), used the way a person uses it: set up the body facts,
 * see the target, log food from the quick picks, plan a batch and read its shopping list, log a
 * night. The rules themselves are tested in lib/fuel.test.js.
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', async importOriginal => ({ ...(await importOriginal()), api: vi.fn(() => Promise.reject(new Error('offline'))), beacon: vi.fn() }))

import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { foodOn, planOf, readNight } from '../lib/fuel.js'
import Fuel from './Fuel.jsx'

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
function render(el, path = '/fuel') {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>))
  return host
}
const topSheet = () => { const s = useUI.getState().sheets.at(-1); return s ? render(s.render(() => useUI.getState().closeSheet(s.id))) : null }
const click = (host, text) => act(() => { [...host.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text)).click() })
const S = () => useStore.getState().S

function seed(extra = {}) {
  useStore.setState({ S: Object.assign(clone(DEF), { unit: 'kg' }, extra), user: null })
}
const body = { sex: 'male', heightCm: 180, birthYear: 2004, bodyweight: [{ d: todayISO(), w: 65 }] }

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  useUI.setState({ sheets: [] })
})
afterEach(() => {
  for (const r of mounted.splice(0)) act(() => r.unmount())
  document.body.innerHTML = ''
})

describe('Nutrition and sleep', () => {
  it('opens on Setup while the body facts are missing', () => {
    seed()
    const host = render(<Fuel />)
    expect(host.textContent).toContain('Year of birth')
  })

  it('shows the target and logs a quick pick into the meal', () => {
    seed(body)
    const host = render(<Fuel />, '/fuel?tab=today')
    expect(host.textContent).toMatch(/0 \/ \d{4} kcal/)
    act(() => { host.querySelector('.fuel-meal button').click() })
    const sheet = topSheet()
    click(sheet, 'Whey, 30 g')
    const eaten = foodOn(S(), todayISO())
    expect(eaten).toHaveLength(1)
    expect(eaten[0]).toMatchObject({ k: 120, p: 24, meal: 'breakfast' })
  })

  it('plans a batch and lists what to buy', () => {
    seed(body)
    const host = render(<Fuel />, '/fuel?tab=prep')
    const plus = host.querySelector('.fuel-recipe .stp button:last-child')
    act(() => { plus.click() })
    expect(Object.keys(planOf(S()))).toHaveLength(1)
    expect(host.textContent).toContain('Shopping list')
  })

  it('plans the whole day in one tap, then logs a meal when it is ticked', () => {
    seed(body)
    const host = render(<Fuel />, '/fuel?tab=prep')
    click(host, 'Suggest my day')
    expect(host.querySelectorAll('.fuel-day img')).toHaveLength(5)
    act(() => { host.querySelector('.fuel-day .fuel-eat').click() })
    expect(foodOn(S(), todayISO())).toMatchObject([{ meal: 'breakfast' }])
    act(() => { host.querySelector('.fuel-day .fuel-eat').click() })
    expect(foodOn(S(), todayISO())).toEqual([])
  })

  it('swaps a dish and shows the plan under Today', () => {
    seed(body)
    const host = render(<Fuel />, '/fuel?tab=prep')
    act(() => { host.querySelector('.fuel-day .fuel-open').click() })
    click(topSheet(), 'Banana oat pancakes')
    expect(render(<Fuel />, '/fuel?tab=today').querySelector('.fuel-meal').textContent).toContain('Banana oat pancakes')
  })

  it('saves last night', () => {
    seed(body)
    const host = render(<Fuel />, '/fuel?tab=sleep')
    click(host, 'Save')
    expect(readNight(S().sleepLog[todayISO()])).toMatchObject({ bed: '23:00', wake: '07:00', h: 8 })
  })
})
