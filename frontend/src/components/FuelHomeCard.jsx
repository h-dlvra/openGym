// Home's card for Nutrition and sleep. Kept in its own file so Home does not pull the whole page
// in at start: the card is small, the page is loaded when it is opened.
import { lazy, Suspense } from 'react'
const Card = lazy(() => import('../views/Fuel.jsx').then(m => ({ default: m.FuelHomeCard })))
export function FuelHomeCard({ S }) {
  return <Suspense fallback={null}><Card S={S} /></Suspense>
}
