// Nutrition, meal prep and sleep (fork addition, Settings → Modules → Nutrition and sleep): what you
// eat against a daily target built for your goal, a week of batch cooking with its shopping list,
// and how long you slept against the hours you aim for.
//
// What is stored, with the rest of the profile:
//
//   S.fuel     = { goal: 'gain' | 'hold' | 'lose', activity: 1.2..1.9, surplus, proteinPerKg, kcal,
//                  sleepH, bed, meals: [{ id, label, time }], remindMeals, remindBed }
//                a plain setting (stamped whole), null until the page is first set up
//   S.foodLog  = { [id]: { d, n, k, p, c, f, q, _ts } }   one entry per thing eaten
//   S.sleepLog = { [iso]: { bed: 'HH:MM', wake: 'HH:MM', q: 1..5, _ts } }   the night that ends on iso
//   S.mealPlan = { [recipeId]: { b: batches, _ts } }   this week's batch cooking
//   S.recipes  = { [id]: { n, portions, k, p, c, f, ing: [{ n, q, u }], kind, _ts } }   your own recipes
//   S.dayMeals = { ['<iso>|<mealId>']: { r: recipeId, q: portions, _ts } }   the dishes picked for a day
//
// Every map is stamped per entry (lib/sync-merge.js STAMPED_MAPS), so the phone and the laptop
// each keep what they logged. Removing is a stamped empty entry ({ _ts }), never a deleted key:
// a delete would come straight back from the other device's copy.
//
// Pure: no store, no React. Energy in kcal, macros in grams, body weight in kg here.
import { isoOf } from './format.js'

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v, lo = 0, hi = Infinity) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null }
const r0 = n => Math.round(n)
const r1 = n => Math.round(n * 10) / 10
const ISO = /^\d{4}-\d{2}-\d{2}$/
const HM = /^([01]\d|2[0-3]):[0-5]\d$/
const LB_KG = 0.45359237

/* ---------------- settings ---------------- */

export const ACTIVITY = [
  { v: 1.375, label: 'Lightly active', sub: 'Desk job, 2 to 3 workouts a week' },
  { v: 1.55, label: 'Active', sub: 'On your feet often, 3 to 5 workouts a week' },
  { v: 1.725, label: 'Very active', sub: 'Physical job or training most days' },
]
export const GOALS = ['gain', 'hold', 'lose']
// A lean bulk: enough surplus to build, not so much that most of it is fat (about +0.25 to 0.5 %
// of body weight a week for a beginner).
export const GOAL_SURPLUS = { gain: 400, hold: 0, lose: -450 }
export const DEFAULT_MEALS = [
  { id: 'breakfast', label: 'Breakfast', time: '07:30' },
  { id: 'snack1', label: 'Morning snack', time: '10:30' },
  { id: 'lunch', label: 'Lunch', time: '12:30' },
  { id: 'snack2', label: 'Afternoon snack', time: '16:30' },
  { id: 'dinner', label: 'Dinner', time: '20:00' },
]
export const FUEL_DEFAULT = {
  goal: 'gain', activity: 1.55, surplus: GOAL_SURPLUS.gain, proteinPerKg: 1.8, kcal: null,
  sleepH: 8, bed: '23:00', meals: DEFAULT_MEALS, remindMeals: false, remindBed: false,
}

/** S.fuel read back over the defaults, with anything out of range dropped. */
export function fuelOf(S) {
  const f = isMap(S?.fuel) ? S.fuel : {}
  const meals = Array.isArray(f.meals) ? f.meals.filter(m => isMap(m) && typeof m.id === 'string' && HM.test(m.time || '')) : null
  return {
    goal: GOALS.includes(f.goal) ? f.goal : FUEL_DEFAULT.goal,
    activity: num(f.activity, 1.1, 2.2) ?? FUEL_DEFAULT.activity,
    surplus: num(f.surplus, -1500, 1500) ?? GOAL_SURPLUS[GOALS.includes(f.goal) ? f.goal : 'gain'],
    proteinPerKg: num(f.proteinPerKg, 0.8, 3) ?? FUEL_DEFAULT.proteinPerKg,
    kcal: num(f.kcal, 800, 8000),
    sleepH: num(f.sleepH, 5, 11) ?? FUEL_DEFAULT.sleepH,
    bed: HM.test(f.bed || '') ? f.bed : FUEL_DEFAULT.bed,
    meals: meals && meals.length ? meals : DEFAULT_MEALS,
    remindMeals: f.remindMeals === true,
    remindBed: f.remindBed === true,
  }
}

/* ---------------- body and targets ---------------- */

/** The latest weigh-in in kg, or null. */
export function latestKg(S) {
  const log = Array.isArray(S?.bodyweight) ? S.bodyweight.filter(b => b?.d && Number(b.w) > 0) : []
  if (!log.length) return null
  const last = log.reduce((a, b) => (b.d > a.d ? b : a))
  return S.unit === 'lb' ? r1(Number(last.w) * LB_KG) : Number(last.w)
}

/** Age in whole years from S.birthYear, or null. */
export const ageOf = (S, now = new Date()) => {
  const y = num(S?.birthYear, 1900, now.getFullYear())
  return y ? now.getFullYear() - y : null
}

/** What a target needs and does not have yet: 'weight', 'height', 'age' or 'sex'. */
export function missingFacts(S, now = new Date()) {
  const out = []
  if (!latestKg(S)) out.push('weight')
  if (!num(S?.heightCm, 100, 250)) out.push('height')
  if (!ageOf(S, now)) out.push('age')
  if (S?.sex !== 'male' && S?.sex !== 'female') out.push('sex')
  return out
}

/** Resting energy, Mifflin-St Jeor, in kcal. */
export function bmr({ kg, cm, age, sex }) {
  return 10 * kg + 6.25 * cm - 5 * age + (sex === 'female' ? -161 : 5)
}

/**
 * The day's targets: { kcal, p, f, c, tdee, bmr } or null when a body fact is missing and no
 * kcal of your own is set. Protein from body weight, fat at 0.9 g/kg (at least 20 % of energy),
 * carbohydrate the rest.
 */
export function targetsOf(S, now = new Date()) {
  const fu = fuelOf(S)
  const kg = latestKg(S)
  const cm = num(S?.heightCm, 100, 250), age = ageOf(S, now), sex = S?.sex
  let rest = null, tdee = null
  if (kg && cm && age && (sex === 'male' || sex === 'female')) {
    rest = bmr({ kg, cm, age, sex })
    tdee = rest * fu.activity
  }
  const kcal = fu.kcal ?? (tdee ? tdee + fu.surplus : null)
  if (!kcal) return null
  const w = kg || 70
  const p = r0(w * fu.proteinPerKg)
  const f = r0(Math.max(w * 0.9, kcal * 0.2 / 9))
  const c = Math.max(0, r0((kcal - p * 4 - f * 9) / 4))
  return { kcal: Math.round(kcal / 10) * 10, p, f, c, tdee: tdee ? r0(tdee) : null, bmr: rest ? r0(rest) : null }
}

/**
 * Whether the scale agrees with the plan: from the weekly rate (lib/bodyweight.js weightRate, in %
 * of body weight a week) says { status: 'slow' | 'ok' | 'fast', change } with `change` the kcal a
 * day to add (or take off). Gain aims at +0.25 to +0.5 %, lose at -0.5 to -1 %, hold at ±0.25 %.
 */
export const RATE_AIM = { gain: [0.25, 0.5], hold: [-0.25, 0.25], lose: [-1, -0.5] }
export function rateAdvice(goal, pct) {
  if (!Number.isFinite(pct)) return null
  const [lo, hi] = RATE_AIM[goal] || RATE_AIM.gain
  if (pct < lo) return { status: 'slow', change: 150 }
  if (pct > hi) return { status: 'fast', change: -150 }
  return { status: 'ok', change: 0 }
}

/* ---------------- food log ---------------- */

/** One stored entry read back, or null for a removed or broken one. */
export function readFood(e) {
  if (!isMap(e) || !ISO.test(e.d || '') || typeof e.n !== 'string' || !e.n.trim()) return null
  const k = num(e.k, 0, 10000)
  if (k == null) return null
  return { d: e.d, n: e.n.trim().slice(0, 80), k: r0(k), p: r1(num(e.p, 0, 1000) ?? 0), c: r1(num(e.c, 0, 2000) ?? 0), f: r1(num(e.f, 0, 1000) ?? 0), meal: typeof e.meal === 'string' ? e.meal : null, _ts: Number(e._ts) || 0 }
}

/** What was eaten on `iso`, in the order it was logged: [{ id, n, k, p, c, f, meal }]. */
export function foodOn(S, iso) {
  const log = isMap(S?.foodLog) ? S.foodLog : {}
  return Object.entries(log).map(([id, e]) => { const x = readFood(e); return x && x.d === iso ? { id, ...x } : null })
    .filter(Boolean).sort((a, b) => a._ts - b._ts)
}

/** The sum of a list of foods: { k, p, c, f }. */
export const totalsOf = list => list.reduce((s, x) => ({ k: s.k + x.k, p: r1(s.p + x.p), c: r1(s.c + x.c), f: r1(s.f + x.f) }), { k: 0, p: 0, c: 0, f: 0 })

/** S.foodLog with `entry` written under `id` (a new or an edited food), stamped `now`. */
export function withFood(map, id, entry, now = Date.now()) {
  const clean = entry ? readFood({ ...entry, _ts: now }) : null
  const out = { ...(isMap(map) ? map : {}) }
  if (!clean) { out[id] = { _ts: now }; return out }
  const { _ts, ...rest } = clean
  out[id] = { ...rest, _ts: now }
  if (!rest.meal) delete out[id].meal
  return out
}

/** Daily totals for the `days` up to `today`, oldest first: [{ d, k, p }]. */
export function foodDays(S, today = isoOf(new Date()), days = 7) {
  const out = []
  const base = new Date(today + 'T12:00:00')
  for (let i = days - 1; i >= 0; i--) {
    const d = isoOf(new Date(base.getTime() - i * 86400000))
    const tot = totalsOf(foodOn(S, d))
    out.push({ d, k: tot.k, p: tot.p })
  }
  return out
}

// Quick picks for a gaining diet: dense, cheap, easy. Values are typical, per the portion named.
export const QUICK_FOODS = [
  { id: 'oats', n: 'Oats, 100 g', k: 370, p: 13, c: 60, f: 7 },
  { id: 'milk', n: 'Whole milk, 250 ml', k: 160, p: 8, c: 12, f: 9 },
  { id: 'eggs', n: 'Eggs, 3', k: 215, p: 19, c: 1, f: 15 },
  { id: 'banana', n: 'Banana', k: 105, p: 1, c: 27, f: 0 },
  { id: 'pb', n: 'Peanut butter, 30 g', k: 180, p: 8, c: 4, f: 15 },
  { id: 'whey', n: 'Whey, 30 g', k: 120, p: 24, c: 3, f: 2 },
  { id: 'rice', n: 'Cooked rice, 200 g', k: 260, p: 5, c: 57, f: 1 },
  { id: 'pasta', n: 'Cooked pasta, 250 g', k: 390, p: 14, c: 77, f: 2 },
  { id: 'chicken', n: 'Chicken breast, 150 g', k: 250, p: 46, c: 0, f: 6 },
  { id: 'beef', n: 'Lean minced beef, 150 g', k: 220, p: 32, c: 0, f: 10 },
  { id: 'skyr', n: 'Skyr or fromage blanc, 200 g', k: 130, p: 20, c: 8, f: 0 },
  { id: 'bread', n: 'Wholemeal bread, 2 slices', k: 160, p: 7, c: 28, f: 2 },
  { id: 'nuts', n: 'Almonds, 30 g', k: 175, p: 6, c: 6, f: 15 },
  { id: 'oil', n: 'Olive oil, 1 tbsp', k: 90, p: 0, c: 0, f: 10 },
  { id: 'cheese', n: 'Emmental, 30 g', k: 115, p: 8, c: 0, f: 9 },
]

/* ---------------- meal prep ---------------- */

// What a dish is for. A recipe may fit more than one; without any it is a main meal.
export const KINDS = ['breakfast', 'snack', 'main']
const kindsOf = v => { const k = KINDS.filter(x => (Array.isArray(v) ? v : [v]).includes(x)); return k.length ? k : ['main'] }

// Batch recipes for a gaining week. Macros per portion, typical values; quantities for the batch.
// Each has its photo in public/meals/<id>.webp (credits in NOTICE.md).
export const RECIPES = [
  { id: 'chicken-rice', kind: ['main'], n: 'Chicken, rice and broccoli', portions: 4, k: 740, p: 57, c: 88, f: 15,
    ing: [{ n: 'Chicken breast', q: 600, u: 'g' }, { n: 'Basmati rice (dry)', q: 400, u: 'g' }, { n: 'Broccoli', q: 600, u: 'g' }, { n: 'Olive oil', q: 40, u: 'ml' }, { n: 'Soy sauce', q: 40, u: 'ml' }] },
  { id: 'bolognese', kind: ['main'], n: 'Lean beef bolognese', portions: 4, k: 750, p: 49, c: 100, f: 16,
    ing: [{ n: 'Lean minced beef', q: 500, u: 'g' }, { n: 'Pasta (dry)', q: 500, u: 'g' }, { n: 'Tomato passata', q: 700, u: 'g' }, { n: 'Onion', q: 2, u: '' }, { n: 'Parmesan', q: 60, u: 'g' }] },
  { id: 'chili', kind: ['main'], n: 'Chili con carne with rice', portions: 5, k: 620, p: 41, c: 80, f: 12,
    ing: [{ n: 'Lean minced beef', q: 600, u: 'g' }, { n: 'Kidney beans (drained)', q: 500, u: 'g' }, { n: 'Basmati rice (dry)', q: 400, u: 'g' }, { n: 'Chopped tomatoes', q: 800, u: 'g' }, { n: 'Onion', q: 2, u: '' }] },
  { id: 'salmon', kind: ['main'], n: 'Salmon, sweet potato and green beans', portions: 3, k: 590, p: 36, c: 45, f: 28,
    ing: [{ n: 'Salmon fillet', q: 450, u: 'g' }, { n: 'Sweet potato', q: 600, u: 'g' }, { n: 'Green beans', q: 450, u: 'g' }, { n: 'Olive oil', q: 20, u: 'ml' }] },
  { id: 'omelette', kind: ['main'], n: 'Potato and cheese omelette', portions: 2, k: 610, p: 33, c: 45, f: 33,
    ing: [{ n: 'Eggs', q: 6, u: '' }, { n: 'Potatoes', q: 500, u: 'g' }, { n: 'Grated emmental', q: 60, u: 'g' }, { n: 'Olive oil', q: 20, u: 'ml' }] },
  { id: 'oats', kind: ['breakfast'], n: 'Peanut butter overnight oats', portions: 1, k: 895, p: 32, c: 120, f: 32,
    ing: [{ n: 'Oats', q: 100, u: 'g' }, { n: 'Whole milk', q: 300, u: 'ml' }, { n: 'Peanut butter', q: 30, u: 'g' }, { n: 'Banana', q: 1, u: '' }, { n: 'Honey', q: 15, u: 'g' }] },
  { id: 'shake', kind: ['snack', 'breakfast'], n: 'Mass gainer shake', portions: 1, k: 830, p: 51, c: 95, f: 26,
    ing: [{ n: 'Whole milk', q: 400, u: 'ml' }, { n: 'Oats', q: 60, u: 'g' }, { n: 'Banana', q: 1, u: '' }, { n: 'Whey', q: 30, u: 'g' }, { n: 'Peanut butter', q: 20, u: 'g' }] },
  { id: 'eggs-toast', kind: ['breakfast'], n: 'Scrambled eggs on toast', portions: 1, k: 530, p: 29, c: 43, f: 26,
    ing: [{ n: 'Eggs', q: 3, u: '' }, { n: 'Wholemeal bread', q: 100, u: 'g' }, { n: 'Butter', q: 10, u: 'g' }] },
  { id: 'pancakes', kind: ['breakfast'], n: 'Banana oat pancakes', portions: 2, k: 530, p: 21, c: 79, f: 15,
    ing: [{ n: 'Oats', q: 120, u: 'g' }, { n: 'Eggs', q: 3, u: '' }, { n: 'Banana', q: 2, u: '' }, { n: 'Whole milk', q: 150, u: 'ml' }, { n: 'Honey', q: 30, u: 'g' }] },
  { id: 'skyr-bowl', kind: ['breakfast', 'snack'], n: 'Skyr, granola and red berries', portions: 1, k: 520, p: 32, c: 68, f: 10,
    ing: [{ n: 'Skyr', q: 250, u: 'g' }, { n: 'Granola', q: 60, u: 'g' }, { n: 'Red berries', q: 100, u: 'g' }, { n: 'Honey', q: 15, u: 'g' }] },
  { id: 'burritos', kind: ['breakfast'], n: 'Egg and cheese burritos', portions: 4, k: 505, p: 29, c: 43, f: 23,
    ing: [{ n: 'Wheat tortillas', q: 4, u: '' }, { n: 'Eggs', q: 8, u: '' }, { n: 'Grated emmental', q: 100, u: 'g' }, { n: 'Kidney beans (drained)', q: 200, u: 'g' }, { n: 'Red pepper', q: 2, u: '' }] },
  { id: 'energy-balls', kind: ['snack'], n: 'Oat and peanut energy balls', portions: 6, k: 410, p: 20, c: 40, f: 20,
    ing: [{ n: 'Oats', q: 200, u: 'g' }, { n: 'Peanut butter', q: 150, u: 'g' }, { n: 'Honey', q: 80, u: 'g' }, { n: 'Dark chocolate', q: 60, u: 'g' }, { n: 'Whey', q: 60, u: 'g' }] },
  { id: 'rice-pudding', kind: ['snack'], n: 'Protein rice pudding', portions: 4, k: 425, p: 23, c: 61, f: 10,
    ing: [{ n: 'Pudding rice (dry)', q: 200, u: 'g' }, { n: 'Whole milk', q: 1000, u: 'ml' }, { n: 'Whey', q: 60, u: 'g' }, { n: 'Honey', q: 40, u: 'g' }] },
  { id: 'tuna-sandwich', kind: ['snack'], n: 'Tuna sandwich', portions: 1, k: 490, p: 42, c: 51, f: 12,
    ing: [{ n: 'Wholemeal bread', q: 120, u: 'g' }, { n: 'Tuna (drained)', q: 110, u: 'g' }, { n: 'Cream cheese', q: 30, u: 'g' }] },
  { id: 'banana-bread', kind: ['snack', 'breakfast'], n: 'Banana bread', portions: 8, k: 280, p: 6, c: 41, f: 10,
    ing: [{ n: 'Banana', q: 3, u: '' }, { n: 'Flour', q: 200, u: 'g' }, { n: 'Oats', q: 60, u: 'g' }, { n: 'Eggs', q: 2, u: '' }, { n: 'Butter', q: 80, u: 'g' }, { n: 'Honey', q: 80, u: 'g' }] },
  { id: 'almonds-chocolate', kind: ['snack'], n: 'Almonds and dark chocolate', portions: 1, k: 405, p: 10, c: 21, f: 32,
    ing: [{ n: 'Almonds', q: 40, u: 'g' }, { n: 'Dark chocolate', q: 30, u: 'g' }] },
  // Mostly carbohydrate, light on protein: what a day needs beside the meat and the shakes.
  { id: 'porridge', kind: ['breakfast'], n: 'Banana and raisin porridge', portions: 1, k: 665, p: 21, c: 114, f: 15,
    ing: [{ n: 'Oats', q: 80, u: 'g' }, { n: 'Whole milk', q: 250, u: 'ml' }, { n: 'Banana', q: 1, u: '' }, { n: 'Raisins', q: 25, u: 'g' }, { n: 'Honey', q: 10, u: 'g' }] },
  { id: 'crepes', kind: ['breakfast', 'snack'], n: 'Crêpes with jam and red berries', portions: 4, k: 545, p: 16, c: 82, f: 16,
    ing: [{ n: 'Flour', q: 250, u: 'g' }, { n: 'Whole milk', q: 500, u: 'ml' }, { n: 'Eggs', q: 3, u: '' }, { n: 'Butter', q: 30, u: 'g' }, { n: 'Jam', q: 160, u: 'g' }, { n: 'Red berries', q: 300, u: 'g' }] },
  { id: 'jam-toast', kind: ['breakfast', 'snack'], n: 'Peanut butter and jam sandwich', portions: 1, k: 460, p: 15, c: 70, f: 13,
    ing: [{ n: 'Wholemeal bread', q: 100, u: 'g' }, { n: 'Peanut butter', q: 20, u: 'g' }, { n: 'Jam', q: 40, u: 'g' }] },
  { id: 'fruit-salad', kind: ['snack'], n: 'Fruit salad with honey', portions: 1, k: 225, p: 2, c: 54, f: 1,
    ing: [{ n: 'Mixed fruit', q: 300, u: 'g' }, { n: 'Honey', q: 20, u: 'g' }] },
  { id: 'mango-smoothie', kind: ['snack', 'breakfast'], n: 'Mango and banana smoothie', portions: 1, k: 325, p: 3, c: 77, f: 1,
    ing: [{ n: 'Mango', q: 200, u: 'g' }, { n: 'Banana', q: 1, u: '' }, { n: 'Orange juice', q: 200, u: 'ml' }] },
  { id: 'almonds-raisins', kind: ['snack'], n: 'Almonds and raisins', portions: 1, k: 330, p: 7, c: 51, f: 12,
    ing: [{ n: 'Almonds', q: 25, u: 'g' }, { n: 'Raisins', q: 60, u: 'g' }] },
  { id: 'oat-bars', kind: ['snack'], n: 'Oat and raisin bars', portions: 8, k: 325, p: 5, c: 47, f: 13,
    ing: [{ n: 'Oats', q: 300, u: 'g' }, { n: 'Butter', q: 100, u: 'g' }, { n: 'Honey', q: 150, u: 'g' }, { n: 'Raisins', q: 100, u: 'g' }] },
  { id: 'tomato-pasta', kind: ['main'], n: 'Pasta with tomato sauce', portions: 4, k: 640, p: 22, c: 101, f: 15,
    ing: [{ n: 'Pasta (dry)', q: 500, u: 'g' }, { n: 'Tomato passata', q: 700, u: 'g' }, { n: 'Olive oil', q: 40, u: 'ml' }, { n: 'Parmesan', q: 40, u: 'g' }, { n: 'Onion', q: 1, u: '' }] },
  { id: 'chickpea-curry', kind: ['main'], n: 'Chickpea curry with rice', portions: 4, k: 685, p: 19, c: 111, f: 17,
    ing: [{ n: 'Chickpeas (drained)', q: 480, u: 'g' }, { n: 'Basmati rice (dry)', q: 400, u: 'g' }, { n: 'Coconut milk', q: 300, u: 'ml' }, { n: 'Chopped tomatoes', q: 400, u: 'g' }, { n: 'Onion', q: 1, u: '' }] },
  { id: 'egg-fried-rice', kind: ['main'], n: 'Egg fried rice with vegetables', portions: 4, k: 580, p: 18, c: 89, f: 16,
    ing: [{ n: 'Basmati rice (dry)', q: 400, u: 'g' }, { n: 'Eggs', q: 4, u: '' }, { n: 'Peas', q: 200, u: 'g' }, { n: 'Carrots', q: 200, u: 'g' }, { n: 'Olive oil', q: 40, u: 'ml' }, { n: 'Soy sauce', q: 40, u: 'ml' }] },
  { id: 'couscous', kind: ['main'], n: 'Vegetable couscous', portions: 4, k: 570, p: 19, c: 91, f: 13,
    ing: [{ n: 'Couscous (dry)', q: 400, u: 'g' }, { n: 'Chickpeas (drained)', q: 240, u: 'g' }, { n: 'Red pepper', q: 2, u: '' }, { n: 'Courgette', q: 2, u: '' }, { n: 'Olive oil', q: 40, u: 'ml' }] },
  { id: 'gnocchi', kind: ['main'], n: 'Gnocchi with tomato sauce', portions: 3, k: 660, p: 21, c: 107, f: 15,
    ing: [{ n: 'Gnocchi', q: 800, u: 'g' }, { n: 'Tomato passata', q: 500, u: 'g' }, { n: 'Mozzarella', q: 125, u: 'g' }, { n: 'Olive oil', q: 15, u: 'ml' }] },
]
// The recipe names and ingredient names above are English source strings: t() them where shown.
export const BUILT_IN = new Set(RECIPES.map(r => r.id))

/** One stored recipe of your own read back, or null. */
export function readRecipe(e) {
  if (!isMap(e) || typeof e.n !== 'string' || !e.n.trim()) return null
  const portions = num(e.portions, 1, 50)
  const k = num(e.k, 0, 5000)
  if (!portions || k == null) return null
  const ing = (Array.isArray(e.ing) ? e.ing : []).filter(i => isMap(i) && typeof i.n === 'string' && i.n.trim() && num(i.q, 0, 100000) != null)
    .map(i => ({ n: i.n.trim().slice(0, 60), q: Number(i.q), u: typeof i.u === 'string' ? i.u.slice(0, 8) : '' }))
  return { n: e.n.trim().slice(0, 80), portions, k: r0(k), p: r1(num(e.p, 0, 500) ?? 0), c: r1(num(e.c, 0, 1000) ?? 0), f: r1(num(e.f, 0, 500) ?? 0), ing, kind: kindsOf(e.kind), own: true }
}

/** Every recipe, the built-in ones first: [{ id, n, portions, k, p, c, f, ing, kind, own? }]. */
export function recipesOf(S) {
  const own = Object.entries(isMap(S?.recipes) ? S.recipes : {}).map(([id, e]) => { const r = readRecipe(e); return r && !BUILT_IN.has(id) ? { id, ...r } : null }).filter(Boolean)
  return [...RECIPES, ...own.sort((a, b) => a.n.localeCompare(b.n))]
}

/** S.recipes with `id` set to `recipe` (null removes it), stamped `now`. */
export function withRecipe(map, id, recipe, now = Date.now()) {
  const clean = recipe ? readRecipe(recipe) : null
  const out = { ...(isMap(map) ? map : {}) }
  if (!clean) { out[id] = { _ts: now }; return out }
  const { own, ...rest } = clean
  out[id] = { ...rest, _ts: now }
  return out
}

/** How many batches of each recipe are planned this week: { [id]: batches } with zeros left out. */
export function planOf(S) {
  const out = {}
  for (const [id, e] of Object.entries(isMap(S?.mealPlan) ? S.mealPlan : {})) {
    const b = num(e?.b, 0, 20)
    if (b) out[id] = b
  }
  return out
}

/** S.mealPlan with `id` at `b` batches (0 clears it), stamped `now`. */
export const withPlan = (map, id, b, now = Date.now()) => ({ ...(isMap(map) ? map : {}), [id]: b > 0 ? { b: Math.min(20, Math.round(b)), _ts: now } : { _ts: now } })

/**
 * The shopping list for the planned batches: the same ingredient in the same unit is summed,
 * sorted by name. [{ n, q, u }]
 */
export function shoppingList(S) {
  const plan = planOf(S)
  const byId = Object.fromEntries(recipesOf(S).map(r => [r.id, r]))
  const sum = new Map()
  for (const [id, b] of Object.entries(plan)) {
    const r = byId[id]
    if (!r) continue
    for (const i of r.ing) {
      const key = i.n.toLowerCase() + '|' + i.u
      const cur = sum.get(key)
      sum.set(key, { n: cur?.n || i.n, u: i.u, q: r1((cur?.q || 0) + i.q * b) })
    }
  }
  return [...sum.values()].sort((a, b) => a.n.localeCompare(b.n))
}

/** What the planned batches give: { portions, k, p } in all, and per day over `days`. */
export function planTotals(S, days = 7) {
  const plan = planOf(S)
  const byId = Object.fromEntries(recipesOf(S).map(r => [r.id, r]))
  let portions = 0, k = 0, p = 0
  for (const [id, b] of Object.entries(plan)) {
    const r = byId[id]
    if (!r) continue
    portions += r.portions * b; k += r.k * r.portions * b; p += r.p * r.portions * b
  }
  return { portions, k: r0(k), p: r0(p), perDay: { k: r0(k / days), p: r0(p / days) } }
}

/* ---------------- a whole day, planned ahead ---------------- */

/** What kind of dish a meal of the day takes, from its id: 'breakfast', 'snack' or 'main'. */
export const kindOfMeal = id => (id === 'breakfast' ? 'breakfast' : /^snack/.test(id || '') ? 'snack' : 'main')

const dayKey = (iso, meal) => iso + '|' + meal
/** The food log id of a planned meal once eaten. Fixed, so two devices ticking it log it once. */
export const plannedFoodId = (iso, meal) => 'plan-' + iso + '-' + meal

/** S.dayMeals with `pick` ({ r, q }) as the dish of that meal (null clears it), stamped `now`. */
export function withDayMeal(map, iso, meal, pick, now = Date.now()) {
  const q = num(pick?.q ?? 1, 0.5, 5)
  return { ...(isMap(map) ? map : {}), [dayKey(iso, meal)]: pick?.r && q ? { r: pick.r, q, _ts: now } : { _ts: now } }
}

/**
 * The day meal by meal: [{ meal, r, q, eaten, logged }]. `r` is the recipe picked or null, `eaten`
 * says its portion is in the food log, `logged` what else was logged under that meal.
 */
export function dayMealsOf(S, iso) {
  const byId = Object.fromEntries(recipesOf(S).map(r => [r.id, r]))
  const map = isMap(S?.dayMeals) ? S.dayMeals : {}
  const eaten = foodOn(S, iso)
  return fuelOf(S).meals.map(meal => {
    const e = map[dayKey(iso, meal.id)]
    const r = (isMap(e) && byId[e.r]) || null
    const id = plannedFoodId(iso, meal.id)
    return { meal, r, q: r ? num(e.q, 0.5, 5) ?? 1 : 1, eaten: eaten.some(x => x.id === id), logged: eaten.filter(x => x.id !== id && x.meal === meal.id) }
  })
}

/** A recipe's food values for `q` portions. */
export const portionOf = (r, q = 1) => ({ k: r0(r.k * q), p: r1(r.p * q), c: r1(r.c * q), f: r1(r.f * q) })

/** The day's total if the plan is followed: everything logged plus the picks not eaten yet. */
export const dayPlanTotals = (S, iso) => totalsOf([...foodOn(S, iso), ...dayMealsOf(S, iso).filter(m => m.r && !m.eaten).map(m => portionOf(m.r, m.q))])

// How far a day is from the target, 0 when it lands on it. Calories weigh most. Protein counts
// both ways: too little costs muscle, too much takes the place of the carbohydrate.
const dayMiss = (tot, tg) => {
  const off = m => (tot[m] - tg[m]) / Math.max(1, tg[m])
  return 3 * Math.abs(off('kcal')) + (off('p') < 0 ? 2 : 1) * Math.abs(off('p')) + Math.abs(off('c')) + Math.abs(off('f'))
}
// A small seeded random (mulberry32): the same seed always gives the same day.
const seeded = a => () => {
  a = (a + 0x6D2B79F5) | 0
  let x = Math.imul(a ^ (a >>> 15), 1 | a)
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
const SUGGEST_Q = [0.5, 1, 1.5, 2]
const SUGGEST_STARTS = 16

/**
 * A day of dishes that lands near the target in calories, protein, carbohydrate and fat:
 * { [mealId]: { r, q } } for the meals still open. A meal with something logged is left alone, and
 * so is one already picked unless `replace`. Dishes batch-cooked this week come first, no dish
 * twice while there is a choice, whole portions before halves. Each `seed` leans towards other
 * dishes, and `replace` away from the ones on the plate now, so there is always another idea.
 *
 * It starts from random days and changes one meal at a time (dish or portions) while that helps.
 */
export function suggestDay(S, iso, { seed = 0, replace = false } = {}) {
  const tg = targetsOf(S) || { kcal: 2500, p: 120, c: 330, f: 75 }
  const cooked = planOf(S)
  const day = dayMealsOf(S, iso)
  const open = day.filter(m => !m.eaten && !m.logged.length && (replace || !m.r))
  if (!open.length) return {}
  const fixed = day.filter(m => m.r && !open.includes(m))
  const kept = totalsOf([...foodOn(S, iso), ...fixed.filter(m => !m.eaten).map(m => portionOf(m.r, m.q))])
  const now = new Set(open.filter(m => m.r).map(m => m.r.id))
  const rnd = seeded(seed + 1)
  const all = recipesOf(S)
  const lean = Object.fromEntries(all.map(r => [r.id, rnd() * 0.12 + (now.has(r.id) ? 0.12 : 0) - (cooked[r.id] ? 0.4 : 0)]))
  const choices = open.map(m => all.filter(r => r.kind.includes(kindOfMeal(m.meal.id))))
  const cost = picks => {
    const tot = { kcal: kept.k, p: kept.p, c: kept.c, f: kept.f }
    const seen = new Set(fixed.map(m => m.r.id))
    let extra = 0
    for (const { r, q } of picks) {
      tot.kcal += r.k * q; tot.p += r.p * q; tot.c += r.c * q; tot.f += r.f * q
      extra += lean[r.id] + Math.abs(q - 1) * 0.08 + (seen.has(r.id) ? 1 : 0)
      seen.add(r.id)
    }
    return dayMiss(tot, tg) + extra
  }
  let best = null, least = Infinity
  for (let start = 0; start < SUGGEST_STARTS; start++) {
    let picks = choices.map(list => ({ r: list[Math.floor(rnd() * list.length)], q: 1 }))
    let c = cost(picks)
    for (let better = true; better;) {
      better = false
      for (let i = 0; i < picks.length; i++) for (const r of choices[i]) for (const q of SUGGEST_Q) {
        const next = picks.map((x, j) => (j === i ? { r, q } : x))
        const cn = cost(next)
        if (cn < c - 1e-9) { picks = next; c = cn; better = true }
      }
    }
    if (c < least) { least = c; best = picks }
  }
  return Object.fromEntries(open.map((m, i) => [m.meal.id, { r: best[i].r.id, q: best[i].q }]))
}

/* ---------------- sleep ---------------- */

const minOf = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m }
const hmOf = min => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }

/** Hours between going to bed and waking, across midnight: '23:30' to '07:15' is 7.75. */
export function sleptHours(bed, wake) {
  if (!HM.test(bed || '') || !HM.test(wake || '')) return null
  let d = minOf(wake) - minOf(bed)
  if (d <= 0) d += 1440
  return Math.round(d / 60 * 100) / 100
}

/** One stored night read back: { bed, wake, q, h } or null. */
export function readNight(e) {
  if (!isMap(e) || !HM.test(e.bed || '') || !HM.test(e.wake || '')) return null
  const q = num(e.q, 1, 5)
  return { bed: e.bed, wake: e.wake, q: q ? r0(q) : null, h: sleptHours(e.bed, e.wake) }
}

/** S.sleepLog with the night ending on `iso` set (null clears it), stamped `now`. */
export function withNight(map, iso, night, now = Date.now()) {
  const clean = night ? readNight(night) : null
  return { ...(isMap(map) ? map : {}), [iso]: clean ? { bed: clean.bed, wake: clean.wake, ...(clean.q ? { q: clean.q } : {}), _ts: now } : { _ts: now } }
}

/** The nights ending on the `days` up to `today`, oldest first: [{ d, h, q }] with h null when unlogged. */
export function sleepDays(S, today = isoOf(new Date()), days = 14) {
  const log = isMap(S?.sleepLog) ? S.sleepLog : {}
  const base = new Date(today + 'T12:00:00')
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const d = isoOf(new Date(base.getTime() - i * 86400000))
    const n = readNight(log[d])
    out.push({ d, h: n ? n.h : null, q: n ? n.q : null })
  }
  return out
}

/** Average hours over the logged nights of a list, with how many there were: { avg, n }. */
export function sleepAverage(list) {
  const hs = list.map(x => x.h).filter(h => h != null)
  return { avg: hs.length ? Math.round(hs.reduce((a, b) => a + b, 0) / hs.length * 10) / 10 : null, n: hs.length }
}

/** The sleep you owe over the logged nights against `goal` hours a night (never negative). */
export const sleepDebt = (list, goal) => Math.max(0, r1(list.filter(x => x.h != null).reduce((s, x) => s + (goal - x.h), 0)))

/** When to wake for `goal` hours after `bed`, and when to be in bed for `goal` hours before `wake`. */
export const wakeFor = (bed, goal) => (HM.test(bed || '') ? hmOf(minOf(bed) + goal * 60) : null)
export const bedFor = (wake, goal) => (HM.test(wake || '') ? hmOf(minOf(wake) - goal * 60) : null)

/* ---------------- reminders ---------------- */

export const FUEL_WINDOW_DAYS = 7
export const FUEL_ID_BASE = 3000
export const FUEL_PER_DAY = 8

/**
 * The meal and bedtime reminders as one-off notifications for the next FUEL_WINDOW_DAYS days, in
 * the shape @capacitor/local-notifications schedules. `tr` translates. Bedtime goes off 30 minutes
 * before the time set, so there is time to wind down. Past times today are skipped.
 */
export function buildFuelNotifications(S, now = new Date(), tr = s => s) {
  const fu = fuelOf(S)
  if (!fu.remindMeals && !fu.remindBed) return []
  const out = []
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  for (let day = 0; day < FUEL_WINDOW_DAYS; day++) {
    const date = new Date(start); date.setDate(start.getDate() + day)
    const items = []
    if (fu.remindMeals) for (const m of fu.meals.slice(0, FUEL_PER_DAY - 1)) items.push({ time: m.time, title: tr(m.label), body: tr('Time to eat. Every meal counts towards your goal.') })
    if (fu.remindBed) items.push({ time: hmOf(minOf(fu.bed) - 30), title: tr('Bedtime in 30 minutes'), body: tr('Screens off soon. Muscle grows while you sleep.') })
    items.forEach((it, i) => {
      const [h, m] = it.time.split(':').map(Number)
      const at = new Date(date); at.setHours(h, m, 0, 0)
      if (at <= now) return
      out.push({ id: FUEL_ID_BASE + day * FUEL_PER_DAY + i, title: it.title, body: it.body, schedule: { at, allowWhileIdle: true } })
    })
  }
  return out
}
