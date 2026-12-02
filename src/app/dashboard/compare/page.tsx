import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getCurrentSeason } from '@/utils/playerStats'
import { includeUnreportedMatches, selectSeason, seasonKey } from '@/utils/seasonNavigation'
import { COMPETITIONS, parseCompetitionParams } from '@/utils/competitionFilters'
import { loadSeasonContext } from '@/utils/loadSeasonContext'
import { loadSeasonReviewStats } from '@/utils/loadSeasonReviewStats'
import { buildSeasonReview, compareSeasonReviews } from '@/utils/seasonReview'
import { navigationSourceKey } from '@/utils/navigation'
import CompetitionFilter from '../components/CompetitionFilter'
import PerformanceNavigation from '../components/PerformanceNavigation'
import CompareSelectors from './CompareSelectors'
import s from '../components/performance.module.css'

const format = new Intl.NumberFormat('fr-BE', { maximumFractionDigits: 2 })
const display = (value: number | null) => value === null ? '—' : format.format(value)
const indicators = [
  ['appearances', 'Matchs joués'], ['minutes', 'Minutes jouées'], ['goals', 'Buts'],
  ['assists', 'Passes décisives'], ['contributions', 'Buts + passes décisives'],
  ['motm', 'Homme du Match'], ['contributionsPerAppearance', 'Contributions / match'],
] as const

export default async function ComparePage({ searchParams }: {
  searchParams: Promise<{ season?: string | string[], compare?: string | string[], comps?: string | string[] }>
}) {
  const params = await searchParams
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/login')

  const current = getCurrentSeason()
  const { matches, career } = await loadSeasonContext(client, user.id)
  const first = selectSeason(matches, career, current, params.season, undefined)
  const { season, seasons } = first
  const alternatives = seasons.filter(option => option.startYear !== season.startYear)
  const requested = alternatives.find(option => seasonKey(option) === params.compare)
  const comparison = requested ?? alternatives.find(option => option.startYear < season.startYear) ?? alternatives[0]
  const second = comparison ? selectSeason(matches, career, current, seasonKey(comparison), undefined) : null
  const available = COMPETITIONS.filter(comp => first.availableComps.includes(comp) || second?.availableComps.includes(comp))
  const requestedComps = parseCompetitionParams(params.comps).filter(comp => available.includes(comp))
  const active = requestedComps.length ? requestedComps : available
  const scope = {
    currentYear: current.startYear, seasonYear: season.startYear,
    seasonYears: seasons.map(item => item.startYear), comparisonYear: comparison?.startYear,
    filteredCompetitions: active.length < available.length ? active : undefined,
    availableCompetitions: first.availableComps, comparisonCompetitions: available,
  }

  const nav = <PerformanceNavigation userId={user.id} sourceKey={navigationSourceKey('/dashboard/compare', params)} scope={scope} />
  const heading = <header className={s.heading}><h1>Comparer</h1></header>
  if (!second || !comparison) return <div className={s.page}>{nav}{heading}<p className={s.panel}>Une deuxième saison est nécessaire pour comparer.</p></div>

  const [statistics, otherStatistics] = await Promise.all([
    loadSeasonReviewStats(client, user.id, season),
    loadSeasonReviewStats(client, user.id, comparison),
  ])
  const review = buildSeasonReview(includeUnreportedMatches(first.seasonMatches, statistics), season, active, current, user.id)
  const other = buildSeasonReview(includeUnreportedMatches(second.seasonMatches, otherStatistics), comparison, active, current, user.id)
  const values = compareSeasonReviews(review, other)
  const descriptions = (item: typeof review) => {
    if (!item.rows.length) return 'Aucun match saisi'
    if (item.status === 'current') return 'En cours'
    if (item.status === 'future') return 'À venir'
    return undefined
  }

  return <div className={s.page}>
    {nav}{heading}
    <CompareSelectors seasons={seasons} selected={season} comparison={comparison} currentYear={current.startYear} />
    <div className={s.scope}><CompetitionFilter variant="stade" available={available} selected={active} /></div>
    {first.invalidSeason && <p className={s.notice} role="status">Saison A indisponible. Saison actuelle affichée.</p>}
    {params.compare !== undefined && !requested && <p className={s.notice} role="status">Saison B indisponible. Autre saison affichée.</p>}
    {params.comps !== undefined && !requestedComps.length && available.length > 0 && <p className={s.notice} role="status">Filtre indisponible. Toutes les compétitions sont affichées.</p>}
    <div className={s.panel}>
      <table className={s.compareTable}>
        <caption className="sr-only">Statistiques des deux saisons, pour les mêmes compétitions. Écart de la saison A moins la saison B.</caption>
        <thead><tr><th scope="col">Statistique</th>
          {[review, other].map(item => <th key={item.season.startYear} scope="col">{item.season.startYear}–{String(item.season.endYear).slice(-2)}{descriptions(item) && <small>{descriptions(item)}</small>}</th>)}
          <th scope="col">Écart</th>
        </tr></thead>
        <tbody>{indicators.map(([key, title]) => {
          const value = values[key]
          return <tr key={key}><th scope="row">{title}</th>
            <td>{display(value.selected)}</td><td>{display(value.other)}</td>
            <td className={value.difference ? s.delta : undefined}>{value.difference !== null && value.difference > 0 ? '+' : ''}{display(value.difference)}</td>
          </tr>
        })}</tbody>
      </table>
      <p className={s.notice}>Matchs saisis uniquement. « — » indique une valeur inconnue ou non calculable.{(review.status === 'current' || other.status === 'current') && ' Saison en cours : totaux provisoires.'}{(review.presentation.incomplete || other.presentation.incomplete) && ' Certaines fiches sont incomplètes.'}</p>
    </div>
  </div>
}
