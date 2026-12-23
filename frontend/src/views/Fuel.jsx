import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { fmtDate, todayISO, isoOf, uid } from '../lib/format.js'
import { copyText } from '../lib/clipboard.js'
import { MOBILE, syncReminder } from '../lib/mobile.js'
import { weightRate } from '../lib/bodyweight.js'
import {
  fuelOf, targetsOf, missingFacts, latestKg, ageOf, rateAdvice, foodOn, totalsOf, withFood, foodDays, QUICK_FOODS,
  recipesOf, withRecipe, planOf, withPlan, shoppingList, planTotals, KINDS, BUILT_IN,
  kindOfMeal, dayMealsOf, withDayMeal, dayPlanTotals, suggestDay, portionOf, plannedFoodId, ACTIVITY, GOAL_SURPLUS, DEFAULT_MEALS,
  readNight, withNight, sleepDays, sleepAverage, sleepDebt, sleptHours, bedFor, wakeFor,
} from '../lib/fuel.js'
import Icon from '../components/Icon.jsx'
import CardHead from '../components/CardHead.jsx'
import { Button, Segmented, Stepper, Switch } from '../components/ui.jsx'
import { bwSheet } from '../sheets.jsx'

// Nutrition and sleep (fork addition; lib/fuel.js holds the rules): Today (what you ate against
// the target your goal needs), Meal prep (the day planned ahead, the week's batches and their shopping list), Sleep (last
// night and the two weeks before) and Setup (body facts, goal, meal times and reminders).

const store = () => useStore.getState()
const update = fn => store().update(fn)
const ui = () => useUI.getState()
const toast = m => ui().toast(m)
const TABS = ['today', 'prep', 'sleep', 'setup']
const shiftDay = (iso, n) => isoOf(new Date(new Date(iso + 'T12:00:00').getTime() + n * 86400000))
const pct = (v, of) => (of > 0 ? Math.max(0, Math.min(100, (v / of) * 100)) : 0)
const numIn = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null }
const setFuel = patch => update(s => { s.fuel = { ...fuelOf(s), ...(s.fuel || {}), ...patch } })

/* ---------------- shared bits ---------------- */

function Meter({ label, value, of, unit, tint }) {
  const over = of && value > of * 1.1
  return <div className="fuel-meter">
    <div className="row between small"><span>{label}</span>
      <span className="dim">{Math.round(value)}{of ? ' / ' + Math.round(of) : ''} {unit}</span></div>
    <div className="fuel-track"><div className="fuel-fill" style={{ width: pct(value, of || value || 1) + '%', background: over ? 'var(--orange)' : tint }} /></div>
  </div>
}

function Bars({ rows, goal, unit, tint, label }) {
  const max = Math.max(goal || 0, ...rows.map(r => r.v || 0)) || 1
  return <div className="fuel-bars" role="img" aria-label={label}>
    {rows.map(r => <div key={r.d} className="fuel-bar" title={fmtDate(r.d) + (r.v != null ? ' · ' + r.v + ' ' + unit : '')}>
      <div className="fuel-bar-col">
        {goal ? <div className="fuel-goal" style={{ bottom: pct(goal, max) + '%' }} /> : null}
        <div className="fuel-bar-fill" style={{ height: pct(r.v || 0, max) + '%', background: r.v != null && goal && r.v >= goal * 0.95 ? tint : 'var(--label-3)' }} />
      </div>
      <div className="fuel-bar-d">{new Date(r.d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</div>
    </div>)}
  </div>
}

const nameOf = r => (r.own ? r.n : t(r.n))
const KIND_LABEL = { breakfast: 'Breakfast', snack: 'Snacks', main: 'Main meals' }

// A dish's photo (public/meals, one per built-in recipe). Your own recipes get a plain tile.
function MealPhoto({ r, small }) {
  const cls = 'fuel-photo' + (small ? ' sm' : '')
  return BUILT_IN.has(r.id)
    ? <img className={cls} src={'meals/' + r.id + '.webp'} alt="" loading="lazy" decoding="async" />
    : <span className={cls} aria-hidden="true"><Icon name="apple" /></span>
}

// Ticking a planned meal writes it to the food log; a second tap takes it out again.
function toggleEaten(iso, m) {
  const id = plannedFoodId(iso, m.meal.id)
  update(s => { s.foodLog = withFood(s.foodLog, id, m.eaten ? null : { d: iso, n: nameOf(m.r), ...portionOf(m.r, m.q), meal: m.meal.id }) })
  toast(m.eaten ? t('Removed') : t('Added: {0}', nameOf(m.r)))
}
const EatenButton = ({ iso, m }) => <button type="button" className={'iconbtn fuel-eat' + (m.eaten ? ' on' : '')} aria-pressed={m.eaten}
  aria-label={t('I ate it') + ': ' + nameOf(m.r)} onClick={() => toggleEaten(iso, m)}><Icon name="check" /></button>

/* ---------------- add food ---------------- */

function AddFood({ iso, meal, close }) {
  const S = useStore(s => s.S)
  const [f, setF] = useState({ n: '', k: '', p: '', c: '', fat: '' })
  const [portion, setPortion] = useState(1)
  // The dishes made for this meal come first.
  const fits = r => (meal && r.kind.includes(kindOfMeal(meal)) ? 0 : 1)
  const dishes = recipesOf(S).sort((a, b) => fits(a) - fits(b))
  const add = (x, n = x.n) => {
    const id = uid()
    update(s => { s.foodLog = withFood(s.foodLog, id, { d: iso, n, k: x.k * portion, p: x.p * portion, c: (x.c || 0) * portion, f: (x.f || 0) * portion, meal }) })
    toast(t('Added: {0}', n))
  }
  const own = () => {
    const k = numIn(f.k)
    if (!f.n.trim() || k == null) { toast(t('A name and the calories are enough.')); return }
    add({ n: f.n.trim(), k, p: numIn(f.p) || 0, c: numIn(f.c) || 0, f: numIn(f.fat) || 0 })
    setF({ n: '', k: '', p: '', c: '', fat: '' })
  }
  const field = (key, ph, mode = 'decimal') => <input className="input" inputMode={mode} placeholder={ph} aria-label={ph}
    value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })} />
  return <>
    <h3>{t('Add food')}</h3>
    <div className="row between small" style={{ margin: '4px 0 10px' }}>
      <span className="dim">{t('Portions')}</span>
      <Stepper value={portion} step={0.5} min={0.5} max={5} onChange={setPortion} className="fuel-stp" ariaLabel={t('Portions')} />
    </div>
    <h4 className="sec">{t('Meal prep')}</h4>
    <div className="chips">{dishes.map(r => <button key={r.id} type="button" className="chip nocap" onClick={() => add(r, nameOf(r))}>
      {nameOf(r)} <span className="dim">{r.k}</span></button>)}</div>
    <h4 className="sec">{t('Quick add')}</h4>
    <div className="chips">{QUICK_FOODS.map(q => <button key={q.id} type="button" className="chip nocap" onClick={() => add(q, t(q.n))}>
      {t(q.n)} <span className="dim">{q.k}</span></button>)}</div>
    <h4 className="sec">{t('Something else')}</h4>
    <div className="fuel-form">
      {field('n', t('Name'), 'text')}
      <div className="fuel-grid4">{field('k', t('kcal'))}{field('p', t('Protein g'))}{field('c', t('Carbs g'))}{field('fat', t('Fat g'))}</div>
      <Button variant="tinted" icon="plus" onClick={own}>{t('Add')}</Button>
    </div>
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
const addFoodSheet = (iso, meal) => ui().openSheet(close => <AddFood iso={iso} meal={meal} close={close} />)

/* ---------------- today ---------------- */

function Today({ S, go }) {
  const [iso, setIso] = useState(todayISO())
  const fu = fuelOf(S)
  const tg = targetsOf(S)
  const items = foodOn(S, iso)
  const tot = totalsOf(items)
  const week = foodDays(S, todayISO(), 7)
  const rate = weightRate(S.bodyweight)
  const adv = rate.enough && S.unit ? rateAdvice(fu.goal, rate.pct) : null
  const missing = missingFacts(S)
  const remove = id => {
    const was = S.foodLog?.[id]
    update(s => { s.foodLog = withFood(s.foodLog, id, null) })
    ui().toast(t('Removed'), was ? { action: t('Undo'), onAction: () => update(s => { s.foodLog = { ...s.foodLog, [id]: { ...was, _ts: Date.now() } } }) } : undefined)
  }
  const slots = [...fu.meals, { id: null, label: 'Other' }]
  const planned = Object.fromEntries(dayMealsOf(S, iso).filter(m => m.r && !m.eaten).map(m => [m.meal.id, m]))
  const today = iso === todayISO()
  return <>
    <div className="card">
      <div className="row between">
        <button className="iconbtn" aria-label={t('Previous day')} onClick={() => setIso(shiftDay(iso, -1))}><Icon name="chevronLeft" /></button>
        <div style={{ textAlign: 'center' }}><div className="tt">{today ? t('Today') : fmtDate(iso, true)}</div>
          <div className="big fuel-kcal">{tot.k}<span className="muted"> / {tg ? tg.kcal : '?'} kcal</span></div></div>
        <button className="iconbtn" aria-label={t('Next day')} disabled={today} onClick={() => setIso(shiftDay(iso, 1))}><Icon name="chevronRight" /></button>
      </div>
      {tg ? <>
        <Meter label={t('Calories')} value={tot.k} of={tg.kcal} unit="kcal" tint="var(--acc)" />
        <Meter label={t('Protein')} value={tot.p} of={tg.p} unit="g" tint="var(--red)" />
        <Meter label={t('Carbs')} value={tot.c} of={tg.c} unit="g" tint="var(--yellow)" />
        <Meter label={t('Fat')} value={tot.f} of={tg.f} unit="g" tint="var(--teal)" />
        {today && tot.k < tg.kcal && <div className="small dim" style={{ marginTop: 6 }}>{t('{0} kcal and {1} g of protein still to go today.', tg.kcal - tot.k, Math.max(0, Math.round(tg.p - tot.p)))}</div>}
      </> : <div className="small muted" style={{ marginTop: 8 }}>
        {t('Your target needs your weight, height, age and sex.')}{' '}
        <Button size="sm" variant="tinted" onClick={() => go('setup')}>{t('Set it up')}</Button>
      </div>}
    </div>

    {adv && <div className="card">
      <CardHead icon="scale" tint="var(--teal)" title={adv.status === 'ok' ? t('Right on track') : adv.status === 'slow' ? t('The scale is not moving enough') : t('Gaining a bit fast')}
        sub={t('{0} % of body weight a week over the last three weeks.', (Math.round(rate.pct * 100) / 100).toString())} />
      {adv.change !== 0 && <div className="row between small">
        <span>{adv.change > 0 ? t('Eat about 150 kcal more a day.') : t('Eat about 150 kcal less a day.')}</span>
        <Button size="sm" variant="tinted" onClick={() => { setFuel({ surplus: fu.surplus + adv.change, kcal: fu.kcal ? fu.kcal + adv.change : null }); toast(t('Target updated')) }}>{t('Apply')}</Button>
      </div>}
    </div>}

    {slots.map(m => {
      const list = items.filter(x => (m.id ? x.meal === m.id : !fu.meals.some(mm => mm.id === x.meal)))
      if (!m.id && !list.length) return null
      const sum = totalsOf(list)
      return <div key={m.id || 'other'} className="card fuel-meal">
        <CardHead icon="apple" tint="var(--green)" title={t(m.label)} sub={m.time ? m.time + (list.length ? ' · ' + sum.k + ' kcal · ' + sum.p + ' g ' + t('protein') : '') : sum.k + ' kcal'}
          action={<Button size="sm" icon="plus" onClick={() => addFoodSheet(iso, m.id)}>{t('Add')}</Button>} />
        {planned[m.id] && <div className="list"><div className="item">
          <MealPhoto r={planned[m.id].r} small />
          <div className="grow"><div className="tt">{nameOf(planned[m.id].r)}</div><div className="ss">{t('Planned')} · {portionOf(planned[m.id].r, planned[m.id].q).k} kcal</div></div>
          <EatenButton iso={iso} m={planned[m.id]} />
        </div></div>}
        {list.length > 0 && <div className="list">{list.map(x => <div key={x.id} className="item">
          <div className="grow"><div className="tt">{x.n}</div><div className="ss">{x.k} kcal · {x.p} g {t('protein')}</div></div>
          <button className="iconbtn" aria-label={t('Remove')} onClick={() => remove(x.id)}><Icon name="xmark" /></button>
        </div>)}</div>}
      </div>
    })}

    <div className="card">
      <CardHead icon="chart" tint="var(--acc)" title={t('Last 7 days')} sub={tg ? t('Target {0} kcal', tg.kcal) : null} />
      <Bars rows={week.map(r => ({ d: r.d, v: r.k || null }))} goal={tg?.kcal} unit="kcal" tint="var(--acc)" label={t('Calories per day')} />
    </div>
    {missing.length > 0 && tg && <div className="small dim" style={{ padding: '0 16px' }}>{t('Using your own calorie target. Add your body facts in Setup for an estimate.')}</div>}
  </>
}

/* ---------------- meal prep ---------------- */

function OwnRecipe({ close, initial }) {
  const [r, setR] = useState(initial || { n: '', portions: 4, k: '', p: '', c: '', f: '', ing: '', kind: ['main'] })
  const save = () => {
    const ing = String(r.ing || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const m = l.match(/^([\d.,]+)\s*([a-zA-Zµ]*)\s+(.+)$/)
      return m ? { q: numIn(m[1]), u: m[2] || '', n: m[3] } : { q: 1, u: '', n: l }
    })
    const rec = { n: r.n, portions: numIn(r.portions), k: numIn(r.k), p: numIn(r.p) || 0, c: numIn(r.c) || 0, f: numIn(r.f) || 0, ing, kind: r.kind }
    if (!rec.n?.trim() || !rec.portions || rec.k == null) { toast(t('A name, the portions and the calories per portion are needed.')); return }
    update(s => { s.recipes = withRecipe(s.recipes, r.id || uid(), rec) })
    close()
  }
  const inp = (key, ph, mode = 'decimal') => <input className="input" inputMode={mode} placeholder={ph} aria-label={ph} value={r[key]} onChange={e => setR({ ...r, [key]: e.target.value })} />
  return <>
    <h3>{t('Your recipe')}</h3>
    <div className="fuel-form">
      {inp('n', t('Name'), 'text')}
      <div className="chips fit">{KINDS.map(k => { const on = r.kind.includes(k)
        return <button key={k} type="button" className={'chip nocap' + (on ? ' on' : '')} aria-pressed={on}
          onClick={() => setR({ ...r, kind: on ? r.kind.filter(x => x !== k) : [...r.kind, k] })}>{t(KIND_LABEL[k])}</button> })}</div>
      <div className="fuel-grid4">{inp('portions', t('Portions'))}{inp('k', t('kcal per portion'))}{inp('p', t('Protein g'))}{inp('c', t('Carbs g'))}{inp('f', t('Fat g'))}</div>
      <textarea className="input" rows={5} value={r.ing} placeholder={t('One ingredient per line for the whole batch, like: 500 g chicken')} aria-label={t('Ingredients')}
        onChange={e => setR({ ...r, ing: e.target.value })} />
      <Button variant="primary" onClick={save}>{t('Save')}</Button>
      {r.id && <Button variant="ghost" icon="trash" onClick={() => { update(s => { s.recipes = withRecipe(s.recipes, r.id, null) }); close() }}>{t('Delete')}</Button>}
    </div>
  </>
}

// The dish of one meal: how many portions, or another one from the recipes that suit it.
function PickDish({ iso, meal, close }) {
  const S = useStore(s => s.S)
  const m = dayMealsOf(S, iso).find(x => x.meal.id === meal)
  const [kind, setKind] = useState(kindOfMeal(meal))
  const set = pick => update(s => { s.dayMeals = withDayMeal(s.dayMeals, iso, meal, pick) })
  return <>
    <h3>{t('Choose a dish')}</h3>
    {m?.r && <div className="fuel-form" style={{ marginBottom: 12 }}>
      <div className="row between small"><span>{t('Portions')}</span>
        <Stepper value={m.q} step={0.5} min={0.5} max={5} className="fuel-stp" onChange={q => set({ r: m.r.id, q })} ariaLabel={t('Portions')} /></div>
      <Button size="sm" variant="ghost" icon="trash" onClick={() => { set(null); close() }}>{t('Remove')}</Button>
    </div>}
    <KindChips value={kind} onChange={setKind} />
    <div className="list">{recipesOf(S).filter(r => !kind || r.kind.includes(kind)).map(r => <button key={r.id} type="button" className="item fuel-pick" aria-pressed={m?.r?.id === r.id}
      onClick={() => { set({ r: r.id, q: m?.r?.id === r.id ? m.q : 1 }); close() }}>
      <MealPhoto r={r} />
      <span className="grow"><span className="tt">{nameOf(r)}</span><span className="ss">{r.k} kcal · {r.p} g {t('protein')}</span></span>
      {m?.r?.id === r.id && <Icon name="check" />}
    </button>)}</div>
  </>
}

const KindChips = ({ value, onChange }) => <div className="chips fit" style={{ marginBottom: 8 }}>{[null, ...KINDS].map(k => <button key={k || 'all'} type="button"
  className={'chip nocap' + (value === k ? ' on' : '')} aria-pressed={value === k} onClick={() => onChange(k)}>{k ? t(KIND_LABEL[k]) : t('All')}</button>)}</div>

function MyDay({ S }) {
  const today = todayISO()
  const [iso, setIso] = useState(today)
  const [seed, setSeed] = useState(0)
  const day = dayMealsOf(S, iso)
  const tg = targetsOf(S)
  const tot = dayPlanTotals(S, iso)
  const open = day.some(m => !m.r && !m.logged.length)
  const suggest = replace => {
    const next = replace ? seed + 1 : seed
    setSeed(next)
    const picks = suggestDay(store().S, iso, { seed: next, replace })
    update(s => { for (const [meal, pick] of Object.entries(picks)) s.dayMeals = withDayMeal(s.dayMeals, iso, meal, pick) })
  }
  const pick = meal => ui().openSheet(close => <PickDish iso={iso} meal={meal} close={close} />)
  return <div className="card">
    <CardHead icon="calendar" tint="var(--green)" title={t('My day')} sub={t('Plan every meal in one go, then tick each one as you eat it.')} />
    <Segmented value={iso} onChange={setIso} options={[{ value: today, label: t('Today') }, { value: shiftDay(today, 1), label: t('Tomorrow') }]} />
    {tot.k > 0 && <>
      <Meter label={t('Calories')} value={tot.k} of={tg?.kcal} unit="kcal" tint="var(--acc)" />
      <Meter label={t('Protein')} value={tot.p} of={tg?.p} unit="g" tint="var(--red)" />
      <Meter label={t('Carbs')} value={tot.c} of={tg?.c} unit="g" tint="var(--yellow)" />
      <Meter label={t('Fat')} value={tot.f} of={tg?.f} unit="g" tint="var(--teal)" />
    </>}
    <div className="row" style={{ gap: 8, marginTop: 10 }}>
      {open && <Button variant="primary" icon="sparkles" onClick={() => suggest(false)}>{t('Suggest my day')}</Button>}
      {day.some(m => m.r && !m.eaten) && <Button variant="tinted" icon="shuffle" onClick={() => suggest(true)}>{t('Another idea')}</Button>}
    </div>
    <div className="list fuel-day">{day.map(m => {
      const food = m.r ? portionOf(m.r, m.q) : null
      const other = m.logged.map(x => x.n).join(', ')
      return <div key={m.meal.id} className={'item' + (m.eaten ? ' eaten' : '')}>
        <button type="button" className="fuel-open" disabled={m.eaten} onClick={() => pick(m.meal.id)}>
          {m.r ? <MealPhoto r={m.r} /> : <span className="fuel-photo empty" aria-hidden="true"><Icon name="plus" /></span>}
          <span className="grow"><span className="ss">{t(m.meal.label)} · {m.meal.time}</span>
            <span className="tt">{m.r ? nameOf(m.r) : other || t('Choose a dish')}</span>
            {food && <span className="ss">{m.q !== 1 ? m.q + ' × · ' : ''}{food.k} kcal · {food.p} g {t('protein')}</span>}</span>
        </button>
        {m.r && iso === today && <EatenButton iso={iso} m={m} />}
      </div>
    })}</div>
  </div>
}

function Prep({ S }) {
  const recipes = recipesOf(S)
  const plan = planOf(S)
  const list = shoppingList(S)
  const tot = planTotals(S)
  const tg = targetsOf(S)
  const [got, setGot] = useState({})
  const [kind, setKind] = useState(null)
  const setB = (id, b) => update(s => { s.mealPlan = withPlan(s.mealPlan, id, b) })
  const copy = async () => {
    const text = list.map(i => '- ' + (i.q ? i.q + (i.u ? ' ' + i.u : '') + ' ' : '') + t(i.n)).join('\n')
    if (await copyText(text)) toast(t('Shopping list copied'))
  }
  const editOwn = r => ui().openSheet(close => <OwnRecipe close={close} initial={{ id: r.id, n: r.n, portions: r.portions, k: r.k, p: r.p, c: r.c, f: r.f, kind: r.kind, ing: r.ing.map(i => `${i.q} ${i.u} ${i.n}`.replace(/\s+/g, ' ')).join('\n') }} />)
  return <>
    <MyDay S={S} />
    <div className="card">
      <CardHead icon="clipboard" tint="var(--orange)" title={t('This week')}
        sub={tot.portions ? t('{0} portions, about {1} kcal and {2} g of protein a day', tot.portions, tot.perDay.k, tot.perDay.p) : t('Pick what you cook on Sunday. Two or three recipes cover most of the week.')} />
      {tg && tot.portions > 0 && <Meter label={t('Share of your daily target')} value={tot.perDay.k} of={tg.kcal} unit="kcal" tint="var(--orange)" />}
    </div>
    <div className="card">
      <CardHead icon="list" title={t('Recipes')} sub={t('Per portion. Typical values, check your labels.')}
        action={<Button size="sm" icon="plus" onClick={() => ui().openSheet(close => <OwnRecipe close={close} />)}>{t('Recipe')}</Button>} />
      <KindChips value={kind} onChange={setKind} />
      <div className="list">{recipes.filter(r => !kind || r.kind.includes(kind)).map(r => <div key={r.id} className="item fuel-recipe">
        <MealPhoto r={r} />
        <div className="grow">
          <div {...(r.own ? { onClick: () => editOwn(r), role: 'button', tabIndex: 0 } : {})}>
            <div className="tt">{nameOf(r)}</div>
            <div className="ss">{tn('{0} portion', '{0} portions', r.portions)} · {r.k} kcal · {r.p} g {t('protein')}</div>
          </div>
          <div className="row between small"><span className="dim">{t('Batches')}</span>
            <Stepper value={plan[r.id] || 0} min={0} max={10} step={1} decimal={false} className="fuel-stp" onChange={b => setB(r.id, b)} ariaLabel={t('Batches of {0}', nameOf(r))} /></div>
        </div>
      </div>)}</div>
    </div>
    {list.length > 0 && <div className="card">
      <CardHead icon="checkCircle" tint="var(--green)" title={t('Shopping list')} action={<Button size="sm" icon="copy" onClick={copy}>{t('Copy')}</Button>} />
      <div className="list">{list.map(i => {
        const key = i.n + i.u
        return <label key={key} className={'item fuel-shop' + (got[key] ? ' got' : '')}>
          <input type="checkbox" checked={!!got[key]} onChange={e => setGot({ ...got, [key]: e.target.checked })} />
          <span className="grow">{t(i.n)}</span><span className="dim">{i.q}{i.u ? ' ' + i.u : ''}</span>
        </label>
      })}</div>
    </div>}
  </>
}

/* ---------------- sleep ---------------- */

function Sleep({ S }) {
  const fu = fuelOf(S)
  const today = todayISO()
  const had = readNight(S.sleepLog?.[today])
  const [bed, setBed] = useState(had?.bed || fu.bed)
  const [wake, setWake] = useState(had?.wake || wakeFor(fu.bed, fu.sleepH))
  const [q, setQ] = useState(had?.q || null)
  const days = sleepDays(S, today, 14)
  const week = sleepAverage(days.slice(-7))
  const debt = sleepDebt(days.slice(-7), fu.sleepH)
  const save = () => { update(s => { s.sleepLog = withNight(s.sleepLog, today, { bed, wake, q }) }); toast(t('Night saved')) }
  const h = sleptHours(bed, wake)
  return <>
    <div className="card">
      <CardHead icon="moon" tint="var(--indigo)" title={t('Last night')} sub={h ? t('{0} h of sleep', h) : null} />
      <div className="fuel-grid2">
        <label className="small">{t('In bed at')}<input className="input" type="time" value={bed} onChange={e => setBed(e.target.value)} /></label>
        <label className="small">{t('Woke up at')}<input className="input" type="time" value={wake} onChange={e => setWake(e.target.value)} /></label>
      </div>
      <div className="small dim" style={{ margin: '10px 0 6px' }}>{t('How did you sleep?')}</div>
      <div className="chips">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" className={'chip' + (q === n ? ' on' : '')} aria-pressed={q === n} onClick={() => setQ(q === n ? null : n)}>{n}</button>)}</div>
      <div style={{ height: 10 }} />
      <Button variant="primary" onClick={save}>{had ? t('Update') : t('Save')}</Button>
    </div>
    <div className="card">
      <CardHead icon="bed" tint="var(--indigo)" title={week.avg != null ? t('{0} h a night this week', week.avg) : t('No nights logged yet')}
        sub={t('Goal {0} h', fu.sleepH) + (debt > 0 ? ' · ' + t('{0} h short over 7 nights', debt) : '')} />
      <Bars rows={days.map(r => ({ d: r.d, v: r.h }))} goal={fu.sleepH} unit="h" tint="var(--indigo)" label={t('Hours of sleep per night')} />
      <div className="small dim" style={{ marginTop: 8 }}>{t('To wake at {0} with {1} h of sleep, be in bed by {2}.', wake, fu.sleepH, bedFor(wake, fu.sleepH))}</div>
    </div>
    <div className="card small muted">{t('Muscle is built while you rest: aim for 7 to 9 hours, at regular times, and keep at least one full rest day between two sessions for the same muscles.')}</div>
  </>
}

/* ---------------- setup ---------------- */

function Setup({ S }) {
  const fu = fuelOf(S)
  const tg = targetsOf(S)
  const kg = latestKg(S)
  const year = new Date().getFullYear()
  const remind = async patch => {
    setFuel(patch)
    if (MOBILE) {
      const ok = await syncReminder({ ...store().S }, true)
      if (!ok) toast(t('Notifications are off for openGym in your phone settings.'))
    }
  }
  const setMeal = (id, time) => setFuel({ meals: fu.meals.map(m => (m.id === id ? { ...m, time } : m)) })
  return <>
    <div className="card">
      <CardHead icon="person" title={t('You')} sub={t('Used for your calorie estimate only.')} />
      <Segmented value={S.sex || null} onChange={v => update(s => { s.sex = v })} options={[{ value: 'male', label: t('Man') }, { value: 'female', label: t('Woman') }]} />
      <div className="fuel-grid2" style={{ marginTop: 10 }}>
        <label className="small">{t('Height, cm')}<input className="input" inputMode="numeric" defaultValue={S.heightCm || ''} placeholder="178"
          onBlur={e => { const v = numIn(e.target.value); update(s => { s.heightCm = v && v > 100 && v < 250 ? v : null }) }} /></label>
        <label className="small">{t('Year of birth')}<input className="input" inputMode="numeric" defaultValue={S.birthYear || ''} placeholder="2003"
          onBlur={e => { const v = numIn(e.target.value); update(s => { s.birthYear = v && v > 1900 && v <= year ? v : null }) }} /></label>
      </div>
      <div className="row between small" style={{ marginTop: 10 }}>
        <span>{kg ? t('Weight {0} kg, from your last weigh-in', kg) : t('No weigh-in yet')}{ageOf(S) ? ' · ' + t('{0} years', ageOf(S)) : ''}</span>
        <Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Weigh in')}</Button>
      </div>
    </div>

    <div className="card">
      <CardHead icon="target" tint="var(--gold-ink)" title={t('Goal')} />
      <Segmented value={fu.goal} onChange={g => setFuel({ goal: g, surplus: GOAL_SURPLUS[g] })}
        options={[{ value: 'gain', label: t('Gain weight') }, { value: 'hold', label: t('Maintain') }, { value: 'lose', label: t('Lose fat') }]} />
      <div className="small dim" style={{ margin: '10px 0 4px' }}>{t('How active you are')}</div>
      <div className="list">{ACTIVITY.map(a => <label key={a.v} className="item">
        <input type="radio" name="fuel-activity" checked={fu.activity === a.v} onChange={() => setFuel({ activity: a.v })} />
        <div className="grow"><div className="tt">{t(a.label)}</div><div className="ss">{t(a.sub)}</div></div>
      </label>)}</div>
      <div className="row between small" style={{ marginTop: 10 }}><span>{t('Daily surplus, kcal')}</span>
        <Stepper value={fu.surplus} className="fuel-stp" step={50} min={-1000} max={1000} decimal={false} onChange={v => setFuel({ surplus: v })} ariaLabel={t('Daily surplus, kcal')} /></div>
      <div className="row between small" style={{ marginTop: 10 }}><span>{t('Protein, g per kg')}</span>
        <Stepper value={fu.proteinPerKg} className="fuel-stp" step={0.1} min={1.2} max={2.5} onChange={v => setFuel({ proteinPerKg: Math.round(v * 10) / 10 })} ariaLabel={t('Protein, g per kg')} /></div>
      <label className="small" style={{ display: 'block', marginTop: 10 }}>{t('Your own calorie target (optional)')}
        <input className="input" inputMode="numeric" defaultValue={fu.kcal || ''} placeholder={tg?.tdee ? String(tg.tdee + fu.surplus) : '3000'}
          onBlur={e => setFuel({ kcal: numIn(e.target.value) })} /></label>
      {tg && <div className="fuel-target">
        {tg.bmr && <div><span className="dim small">{t('At rest')}</span><b>{tg.bmr}</b></div>}
        {tg.tdee && <div><span className="dim small">{t('Maintenance')}</span><b>{tg.tdee}</b></div>}
        <div><span className="dim small">{t('Your target')}</span><b>{tg.kcal}</b></div>
        <div><span className="dim small">{t('Protein')}</span><b>{tg.p} g</b></div>
      </div>}
    </div>

    <div className="card">
      <CardHead icon="bell" tint="var(--red)" title={t('Reminders')} sub={MOBILE ? null : t('Reminders go off in the openGym app on your phone.')} />
      <div className="row between"><span>{t('Meal reminders')}</span><Switch checked={fu.remindMeals} onChange={v => remind({ remindMeals: v })} aria-label={t('Meal reminders')} /></div>
      <div className="list" style={{ marginTop: 6 }}>{fu.meals.map(m => <div key={m.id} className="item">
        <span className="grow">{t(m.label)}</span>
        <input className="input fuel-time" type="time" value={m.time} aria-label={t(m.label)} onChange={e => e.target.value && setMeal(m.id, e.target.value)} />
      </div>)}</div>
      {fu.meals !== DEFAULT_MEALS && <Button size="sm" variant="ghost" onClick={() => setFuel({ meals: DEFAULT_MEALS })}>{t('Back to the usual times')}</Button>}
      <div className="row between" style={{ marginTop: 12 }}><span>{t('Bedtime reminder')}</span><Switch checked={fu.remindBed} onChange={v => remind({ remindBed: v })} aria-label={t('Bedtime reminder')} /></div>
      <div className="fuel-grid2" style={{ marginTop: 6 }}>
        <label className="small">{t('Bedtime')}<input className="input" type="time" value={fu.bed} onChange={e => e.target.value && setFuel({ bed: e.target.value })} /></label>
        <label className="small">{t('Sleep goal, hours')}<Stepper value={fu.sleepH} step={0.5} min={6} max={10} onChange={v => setFuel({ sleepH: v })} ariaLabel={t('Sleep goal, hours')} /></label>
      </div>
      <div className="small dim" style={{ marginTop: 6 }}>{t('The workout-day reminder is in Settings → Reminders.')}</div>
    </div>
  </>
}

/* ---------------- the page ---------------- */

export default function Fuel() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const [params, setParams] = useSearchParams()
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : (missingFacts(S).length && !S.fuel?.kcal ? 'setup' : 'today')
  const go = id => setParams({ tab: id }, { replace: true })
  const labels = { today: t('Today'), prep: t('Meal prep'), sleep: t('Sleep'), setup: t('Setup') }
  return <div className="narrow fuel">
    <div className="hdr">
      <button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label={t('Home')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Nutrition and sleep')}</h1></div>
    </div>
    <Segmented value={tab} onChange={go} options={TABS.map(id => ({ value: id, label: labels[id] }))} />
    <div style={{ height: 12 }} />
    {tab === 'today' && <Today S={S} go={go} />}
    {tab === 'prep' && <Prep S={S} />}
    {tab === 'sleep' && <Sleep S={S} />}
    {tab === 'setup' && <Setup S={S} />}
  </div>
}

/* ---------------- Home card ---------------- */

export function FuelHomeCard({ S }) {
  const nav = useNavigate()
  const tg = targetsOf(S)
  const tot = totalsOf(foodOn(S, todayISO()))
  const night = readNight(S.sleepLog?.[todayISO()])
  const fu = fuelOf(S)
  return <div className="card tap-host fuel-home">
    <CardHead icon="apple" tint="var(--green)" title={t('Nutrition and sleep')} open={{ onClick: () => nav('/fuel') }}
      action={<Icon name="chevronRight" className="chev" />} />
    {tg ? <>
      <Meter label={t('Calories')} value={tot.k} of={tg.kcal} unit="kcal" tint="var(--acc)" />
      <Meter label={t('Protein')} value={tot.p} of={tg.p} unit="g" tint="var(--red)" />
    </> : <div className="small muted">{t('Set your goal to get a daily calorie and protein target.')}</div>}
    <div className="row between small" style={{ marginTop: 8 }}>
      <span><Icon name="moon" /> {night ? t('{0} h of sleep last night', night.h) : t('Last night not logged')}</span>
      <span className="row" style={{ gap: 6 }}>
        <Button size="sm" icon="plus" onClick={() => addFoodSheet(todayISO(), null)}>{t('Food')}</Button>
        {!night && <Button size="sm" icon="moon" onClick={() => nav('/fuel?tab=sleep')}>{t('Sleep')}</Button>}
      </span>
    </div>
    {fu.goal === 'gain' && tg && tot.k < tg.kcal * 0.5 && new Date().getHours() >= 15 && <div className="small dim" style={{ marginTop: 6 }}>{t('Less than half your calories so far. A shake or a meal prep portion closes the gap fast.')}</div>}
  </div>
}
