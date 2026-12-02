import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getCurrentSeason } from '@/utils/playerStats'
import { includeUnreportedMatches, selectSeason } from '@/utils/seasonNavigation'
import { loadSeasonContext } from '@/utils/loadSeasonContext'
import { loadSeasonReviewStats } from '@/utils/loadSeasonReviewStats'
import { buildSeasonReview } from '@/utils/seasonReview'
import { COMPETITIONS } from '@/utils/competitionFilters'
import { loadSeasonGoals } from '@/utils/loadSeasonGoals'
import { GOAL_METRICS, buildGoalProgression } from '@/utils/seasonGoals'
import SeasonSelector from '@/components/SeasonSelector'
import GoalCard from './GoalCard'
import GoalForm from './GoalForm'
import s from './goals.module.css'
import ui from '../components/performance.module.css'
import PerformanceNavigation from '../components/PerformanceNavigation'
import { navigationSourceKey } from '@/utils/navigation'

export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ season?: string | string[], comps?: string | string[] }> }) {
  const params = await searchParams
  const client = await createClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError) { console.error('Season goals session failed', { code: authError.code }); throw new Error('Impossible de vérifier ta connexion. Réessaie dans quelques instants.') }
  if (!user) redirect('/login')
  const current = getCurrentSeason()
  const [context, goals] = await Promise.all([loadSeasonContext(client, user.id), loadSeasonGoals(client, user.id)])
  const selection = selectSeason(context.matches, context.career, current, params.season, undefined, goals.map(goal => goal.season_start))
  const { season } = selection
  const statistics = await loadSeasonReviewStats(client, user.id, season)
  const review = buildSeasonReview(includeUnreportedMatches(selection.seasonMatches, statistics), season, COMPETITIONS, current, user.id)
  const cards = goals.filter(goal => goal.season_start === season.startYear).map(goal => {
    const metric = GOAL_METRICS.find(value => value === goal.metric)
    if (!metric) throw new Error('Un objectif contient un indicateur non reconnu. Réessaie après vérification de ses données.')
    return { goal, metric, progress: buildGoalProgression(review, metric, goal.target) }
  }).sort((a, b) => GOAL_METRICS.indexOf(a.metric) - GOAL_METRICS.indexOf(b.metric))
  const selected = cards.map(card => card.goal)
  const available = GOAL_METRICS.filter(metric => !selected.some(goal => goal.metric === metric))
  const returnScope = selectSeason(context.matches, context.career, current, params.season, params.comps)
  return <div className={ui.page}>
    <PerformanceNavigation userId={user.id} sourceKey={navigationSourceKey('/dashboard/goals', params)}
      scope={{ currentYear: current.startYear, seasonYear: season.startYear, seasonYears: selection.seasons.map(option => option.startYear),
        regularSeasonYears: returnScope.seasons.map(option => option.startYear),
        availableCompetitions: returnScope.availableComps,
        filteredCompetitions: returnScope.activeComps.length < returnScope.availableComps.length ? returnScope.activeComps : undefined }} />
    <header className={ui.heading}><h1>Objectifs</h1><span className={s.private}>Objectifs privés</span></header>
    <div className={ui.scope}><SeasonSelector seasons={selection.seasons} selected={season} currentYear={current.startYear} /></div>
    {selection.invalidSeason && <p className={ui.notice} role="status">Saison indisponible. Saison actuelle affichée.</p>}
    {available.length > 0 && <details id="create-goal" className={`${ui.panel} ${s.quickCreate}`}>
      <summary>Ajouter un objectif</summary>
      <GoalForm key={`${season.startYear}:${available.join(',')}`} seasonStart={season.startYear} metrics={available} />
    </details>}
    {selected.length ? <section className={s.cards} aria-label="Mes objectifs de saison">{cards.map(({ goal, metric, progress }) => <GoalCard key={goal.id} goal={goal} metric={metric} progress={progress} />)}</section> : <p className={ui.notice}>Aucun objectif pour cette saison.</p>}
    {selected.length > 0 && <details className={s.rules}>
      <summary>Comprendre la progression</summary>
      <p>Toutes compétitions, hors données manuelles de carrière. « Au moins » indique un minimum confirmé en présence de données incomplètes.</p>
    </details>}
  </div>
}
