# Nutrition and sleep

A module added in this fork (Settings → Modules → Nutrition and sleep, on by default). It lives at
`/fuel`, with a card on Home, and keeps everything in the profile so it syncs like the rest.

## What it does

- **Today**: calories, protein, carbs and fat eaten against a daily target, meal by meal. Food is
  added from quick picks (oats, milk, eggs, whey, rice...), from a meal-prep recipe, or typed in.
  The day can be moved back to log yesterday.
- **Target**: resting energy by Mifflin-St Jeor from weight (last weigh-in), height, age and sex,
  times an activity factor, plus a surplus for the goal (+400 kcal to gain, 0 to maintain, -450 to
  lose). Protein 1.8 g per kg by default, fat 0.9 g per kg, carbohydrate the rest. A target of
  your own overrides the estimate.
- **Check against the scale**: with three weeks of weigh-ins, the weekly rate is compared with the
  aim (+0.25 to +0.5 % a week to gain) and the page offers +150 or -150 kcal a day.
- **My day** (Meal prep tab): a dish for every meal of today or tomorrow. "Suggest my day" fills
  the open meals to land near the target in calories, protein, carbs and fat, batch-cooked dishes
  first; any of them can be swapped or
  its portions changed. Ticking a meal, here or under Today, writes it to the food log.
- **Meal prep**: 28 recipes with a photo (breakfasts, snacks, main meals) plus your own, a batch
  count per recipe, what the batches give per day, and the summed shopping list (copy button). The
  list covers the batches, not the dishes picked under My day.
- **Sleep**: bed and wake time and a 1 to 5 rating for last night, the last 14 nights against the
  goal, the week's average and sleep owed, and when to go to bed for a wake-up time.
- **Reminders** (phone app): one notification per meal time and one 30 minutes before bedtime,
  scheduled with the workout reminders for the next 7 days.

## Where it is in the code

| Part | File |
| --- | --- |
| Rules (targets, food log, recipes, shopping list, sleep, reminders) | `frontend/src/lib/fuel.js`, tested in `fuel.test.js` |
| Page and Home card | `frontend/src/views/Fuel.jsx`, `components/FuelHomeCard.jsx` |
| Stored keys | `fuel` (settings), `foodLog`, `sleepLog`, `mealPlan`, `recipes`, `dayMeals`: stamped per entry in `lib/sync-merge.js` and `api/sync-stamps.js` |
| Dish photos | `frontend/public/meals/<recipe id>.webp`, credits in `NOTICE.md` |
| Notifications | `lib/mobile.js` `syncReminder` (ids 3000 to 3055) |
| Module switch and search | `lib/modules.js`, `lib/modules-copy.js`, `views/settings-pages.js` |

Recipe and food values are typical figures, not lab data.
