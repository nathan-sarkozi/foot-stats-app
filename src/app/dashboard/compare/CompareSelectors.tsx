'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { seasonKey } from '@/utils/seasonNavigation'
import type { Season } from '@/utils/playerStats'
import s from '../components/performance.module.css'

export default function CompareSelectors({ seasons, selected, comparison, currentYear }: {
  seasons: readonly Season[]
  selected: Season
  comparison: Season
  currentYear: number
}) {
  const router = useRouter()
  const search = useSearchParams()
  const first = seasonKey(selected)
  const second = seasonKey(comparison)
  const update = (key: 'season' | 'compare', value: string) => {
    const params = new URLSearchParams(search.toString())
    params.set('season', first)
    params.set('compare', second)
    params.set(key, value)
    // Picking the other season swaps the columns, keeping both distinct.
    if (key === 'season' && value === second) params.set('compare', first)
    if (key === 'compare' && value === first) params.set('season', second)
    router.push(`?${params}`, { scroll: false })
  }
  const options = seasons.map(season => <option key={season.startYear} value={seasonKey(season)}>
    {season.startYear}–{season.endYear}{season.startYear === currentYear ? ' · En cours' : ''}
  </option>)
  return <div className={s.compareSelectors}>
    <label>Saison A<select value={first} onChange={event => update('season', event.target.value)}>{options}</select></label>
    <label>Saison B<select value={second} onChange={event => update('compare', event.target.value)}>{options}</select></label>
  </div>
}
