import { describe, it, expect } from 'vitest'
import {
  fuelOf, targetsOf, missingFacts, bmr, rateAdvice, foodOn, totalsOf, withFood, foodDays,
  recipesOf, withRecipe, planOf, withPlan, shoppingList, planTotals,
  sleptHours, readNight, withNight, sleepDays, sleepAverage, sleepDebt, wakeFor, bedFor,
  buildFuelNotifications, FUEL_ID_BASE, FUEL_PER_DAY,
} from './fuel.js'

const now = new Date(2026, 11, 13, 9, 0)
const body = { unit: 'kg', heightCm: 180, birthYear: 2004, sex: 'male', bodyweight: [{ d: '2026-12-01', w: 64 }, { d: '2026-12-12', w: 65 }] }

describe('targets', () => {
  it('reads settings over the defaults and drops junk', () => {
    const f = fuelOf({ fuel: { goal: 'nope', activity: 9, sleepH: 7, bed: '25:00' } })
    expect(f.goal).toBe('gain'); expect(f.activity).toBe(1.55); expect(f.sleepH).toBe(7); expect(f.bed).toBe('23:00')
  })
  it('uses Mifflin-St Jeor', () => {
    expect(bmr({ kg: 65, cm: 180, age: 22, sex: 'male' })).toBe(650 + 1125 - 110 + 5)
    expect(bmr({ kg: 65, cm: 180, age: 22, sex: 'female' })).toBe(650 + 1125 - 110 - 161)
  })
  it('builds a gaining target from the latest weigh-in', () => {
    const tg = targetsOf(body, now)
    expect(tg.bmr).toBe(1670)
    expect(tg.tdee).toBe(Math.round(1670 * 1.55))
    expect(tg.kcal).toBe(Math.round((1670 * 1.55 + 400) / 10) * 10)
    expect(tg.p).toBe(Math.round(65 * 1.8))
    expect(tg.p * 4 + tg.f * 9 + tg.c * 4).toBeGreaterThan(tg.kcal - 10)
  })
  it('converts a pound profile', () => {
    const tg = targetsOf({ ...body, unit: 'lb', bodyweight: [{ d: '2026-12-12', w: 143.3 }] }, now)
    expect(tg.p).toBe(Math.round(65 * 1.8))
  })
  it('says what is missing, and a kcal of your own works without it', () => {
    expect(missingFacts({}, now)).toEqual(['weight', 'height', 'age', 'sex'])
    expect(targetsOf({}, now)).toBeNull()
    expect(targetsOf({ fuel: { kcal: 3000 } }, now).kcal).toBe(3000)
  })
  it('advises from the weekly rate', () => {
    expect(rateAdvice('gain', 0.1)).toEqual({ status: 'slow', change: 150 })
    expect(rateAdvice('gain', 0.4).status).toBe('ok')
    expect(rateAdvice('gain', 0.8)).toEqual({ status: 'fast', change: -150 })
    expect(rateAdvice('gain', NaN)).toBeNull()
  })
})

describe('food log', () => {
  it('adds, totals and removes per entry', () => {
    let m = withFood({}, 'a', { d: '2026-12-13', n: 'Oats', k: 370, p: 13 }, 1)
    m = withFood(m, 'b', { d: '2026-12-13', n: 'Shake', k: 830, p: 51, meal: 'snack2' }, 2)
    m = withFood(m, 'c', { d: '2026-12-12', n: 'Rice', k: 260, p: 5 }, 3)
    const S = { foodLog: m }
    expect(foodOn(S, '2026-12-13').map(x => x.id)).toEqual(['a', 'b'])
    expect(totalsOf(foodOn(S, '2026-12-13'))).toEqual({ k: 1200, p: 64, c: 0, f: 0 })
    const gone = withFood(m, 'a', null, 4)
    expect(gone.a).toEqual({ _ts: 4 })
    expect(foodOn({ foodLog: gone }, '2026-12-13').map(x => x.id)).toEqual(['b'])
    expect(foodDays(S, '2026-12-13', 2)).toEqual([{ d: '2026-12-12', k: 260, p: 5 }, { d: '2026-12-13', k: 1200, p: 64 }])
  })
  it('ignores broken entries', () => {
    expect(foodOn({ foodLog: { x: { d: 'nope', n: 'A', k: 1 }, y: { d: '2026-12-13', n: '', k: 1 }, z: 5 } }, '2026-12-13')).toEqual([])
  })
})

describe('meal prep', () => {
  it('lists built-in recipes and your own, and removes yours', () => {
    let m = withRecipe({}, 'mine', { n: 'Tuna pasta', portions: 3, k: 650, p: 40, ing: [{ n: 'Tuna', q: 300, u: 'g' }] }, 1)
    expect(recipesOf({ recipes: m }).at(-1)).toMatchObject({ id: 'mine', n: 'Tuna pasta', own: true })
    m = withRecipe(m, 'mine', null, 2)
    expect(recipesOf({ recipes: m }).some(r => r.id === 'mine')).toBe(false)
  })
  it('sums the shopping list across batches', () => {
    let plan = withPlan({}, 'chicken-rice', 1, 1)
    plan = withPlan(plan, 'chili', 2, 1)
    const S = { mealPlan: plan }
    expect(planOf(S)).toEqual({ 'chicken-rice': 1, chili: 2 })
    const list = shoppingList(S)
    expect(list.find(i => i.n === 'Basmati rice (dry)').q).toBe(400 + 800)
    expect(list.find(i => i.n === 'Lean minced beef').q).toBe(1200)
    const tot = planTotals(S)
    expect(tot.portions).toBe(4 + 10)
    expect(tot.k).toBe(740 * 4 + 620 * 10)
    expect(planOf({ mealPlan: withPlan(plan, 'chili', 0, 2) })).toEqual({ 'chicken-rice': 1 })
  })
})

describe('sleep', () => {
  it('counts across midnight', () => {
    expect(sleptHours('23:30', '07:15')).toBe(7.75)
    expect(sleptHours('01:00', '09:00')).toBe(8)
    expect(sleptHours('x', '09:00')).toBeNull()
  })
  it('logs nights and averages them', () => {
    let m = withNight({}, '2026-12-12', { bed: '23:00', wake: '07:00', q: 4 }, 1)
    m = withNight(m, '2026-12-13', { bed: '00:30', wake: '07:00' }, 2)
    const days = sleepDays({ sleepLog: m }, '2026-12-13', 3)
    expect(days).toEqual([{ d: '2026-12-11', h: null, q: null }, { d: '2026-12-12', h: 8, q: 4 }, { d: '2026-12-13', h: 6.5, q: null }])
    expect(sleepAverage(days)).toEqual({ avg: 7.3, n: 2 })
    expect(sleepDebt(days, 8)).toBe(1.5)
    expect(readNight(withNight(m, '2026-12-13', null, 3)['2026-12-13'])).toBeNull()
  })
  it('works out bed and wake times', () => {
    expect(wakeFor('23:00', 8)).toBe('07:00')
    expect(bedFor('06:30', 8.5)).toBe('22:00')
  })
})

describe('reminders', () => {
  it('is off until asked', () => {
    expect(buildFuelNotifications({}, now)).toEqual([])
  })
  it('schedules meals and bedtime, skipping what has passed today', () => {
    const S = { fuel: { remindMeals: true, remindBed: true, bed: '23:00', meals: [{ id: 'b', label: 'Breakfast', time: '07:30' }, { id: 'l', label: 'Lunch', time: '12:30' }] } }
    const list = buildFuelNotifications(S, now)
    expect(list[0]).toMatchObject({ id: FUEL_ID_BASE + 1, title: 'Lunch' })
    expect(list[1]).toMatchObject({ id: FUEL_ID_BASE + 2, title: 'Bedtime in 30 minutes' })
    expect(list[1].schedule.at.getHours()).toBe(22)
    expect(list[1].schedule.at.getMinutes()).toBe(30)
    expect(list.length).toBe(2 + 3 * 6)
    expect(new Set(list.map(n => n.id)).size).toBe(list.length)
    expect(Math.max(...list.map(n => n.id))).toBeLessThan(FUEL_ID_BASE + 7 * FUEL_PER_DAY)
  })
})
