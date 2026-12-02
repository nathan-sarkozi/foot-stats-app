import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import StatsChart from './components/StatsChart'
import CompetitionFilter from './components/CompetitionFilter'
import { redirect } from 'next/navigation'
import TeamWidget from './components/TeamWidget'
import { Suspense } from 'react'
import s from './stade.module.css'
import { getCurrentSeason, summarizeSeasonStats } from '@/utils/playerStats'
import { includeUnreportedMatches, selectSeason } from '@/utils/seasonNavigation'
import { loadSeasonContext } from '@/utils/loadSeasonContext'
import { seasonPresentation } from '@/utils/seasonPresentation'
import SeasonSelector from '@/components/SeasonSelector'
import SeasonCareerContext from '@/components/SeasonCareerContext'
import SeasonStatCards from '@/components/SeasonStatCards'
import PositionMap from '@/components/PositionMap'
import { summarizePositions } from '@/utils/positionMap'
import PerformanceNavigation from './components/PerformanceNavigation'
import p from './components/performance.module.css'
import { buildNavigationLinks, navigationSourceKey } from '@/utils/navigation'

export default async function DashboardPage(props: { searchParams: Promise<{ comps?: string | string[], season?: string | string[] }> }) {
  const searchParams = await props.searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: playerProfile, error: profileError } = await supabase
    .from('profiles')
    .select('rbfa_team_id')
    .eq('id', user.id)
    .single()

  if (profileError) {
    console.error('Dashboard profile read failed', { code: profileError.code })
    return <div className={s.dashboard}><div className={s.error} role="alert">Impossible de charger ton profil. Réessaie dans quelques instants.</div></div>
  }

  const currentSeason = getCurrentSeason()
  const context = await loadSeasonContext(supabase, user.id)
  const selection = selectSeason(context.matches, context.career, currentSeason, searchParams.season, searchParams.comps)
  const { season, activeComps } = selection
  const { data: statsData, error: statsError } = await supabase
    .from('statistics')
    .select(`
      has_played, minutes_played, goals, assists, yellow_cards, red_cards, is_motm, position_played,
      matches!inner (id, match_date, opponent, team_score, opponent_score, competition_type)
    `)
    .eq('player_id', user.id)
    .gte('matches.match_date', season.startDate)
    .lt('matches.match_date', season.endDate)

  if (statsError || !statsData) {
    console.error('Dashboard statistics read failed', { code: statsError?.code ?? 'NO_DATA' })
    return <div className={s.dashboard}><div className={s.error} role="alert">Impossible de charger les statistiques. Réessaie dans quelques instants.</div></div>
  }

  const profile = playerProfile
  const summary = summarizeSeasonStats(includeUnreportedMatches(selection.seasonMatches, statsData), season, activeComps)
  const positions = summarizePositions(summary.displayStats)
  const selectedMatches = selection.seasonMatches.filter(match => activeComps.some(comp => comp === match.competition_type))
  const presentation = seasonPresentation(summary, selectedMatches.length)

  const seasonLabel = `${season.startYear}–${String(season.endYear).slice(-2)}`
  const scope = {
    currentYear: currentSeason.startYear, seasonYear: season.startYear,
    seasonYears: selection.seasons.map(option => option.startYear),
    filteredCompetitions: activeComps.length < selection.availableComps.length ? activeComps : undefined,
    availableCompetitions: selection.availableComps,
  }
  const links = buildNavigationLinks(scope, user.id)

  return (
    <div className={s.dashboard}>
      <PerformanceNavigation userId={user.id} sourceKey={navigationSourceKey('/dashboard', searchParams)} scope={scope} />
      <h1 className="sr-only">Vue d’ensemble</h1>
      <div className={p.scope}>
        <SeasonSelector seasons={selection.seasons} selected={season} currentYear={currentSeason.startYear} />
        <CompetitionFilter variant="stade" available={selection.availableComps} selected={activeComps} />
      </div>
      {selection.invalidSeason && <p className={p.notice} role="status">Saison indisponible. Saison actuelle affichée.</p>}
      {selection.resetCompetitions && <p className={p.notice} role="status">Filtre indisponible. Toutes les compétitions sont affichées.</p>}
      <div className={s.overviewGrid}>
        <section className={s.overviewStats} aria-label="Statistiques de saison">
          <SeasonStatCards summary={summary} known={presentation.known} positions={positions} compact />
          {presentation.incomplete && <p className={p.notice}>Certaines statistiques restent inconnues.</p>}
          <Link id="match-history" href={links.matches} className={s.textLink}>Voir mes matchs <span aria-hidden="true">→</span></Link>
        </section>
        <PositionMap key={`${seasonLabel}:${activeComps.join(',')}`} summary={positions} seasonLabel={seasonLabel} competitions={activeComps} showContext={false} />
      </div>
      <SeasonCareerContext entries={selection.careerEntries} href="/dashboard/career" />
      <details className={`${p.panel} ${s.overviewSection}`}>
        <summary>Buts et passes décisives</summary>
        <StatsChart data={presentation.chartData} variant="stade" />
      </details>
      {selection.isCurrent && <section className={s.overviewSection} aria-labelledby="team-title">
        <h2 id="team-title" className={s.overviewHeading}>Mon équipe</h2>
        <Suspense fallback={<div className={p.panel} role="status">Chargement de l’équipe…</div>}>
          <TeamWidget teamId={profile.rbfa_team_id} isDashboard variant="stade" />
        </Suspense>
      </section>}
    </div>
  )
}
