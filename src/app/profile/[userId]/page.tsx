import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import StatsChart from '@/app/dashboard/components/StatsChart'
import TeamWidget from '@/app/dashboard/components/TeamWidget'
import PublicMatchCard from './components/PublicMatchCard'
import CareerStrip from './components/CareerStrip'
import { summarizePublicCareer } from '@/utils/publicCareer'
import ProfileHeader, { PUBLIC_PLAYER_FIELDS } from './components/ProfileHeader'
import s from './profile.module.css'
import { Suspense } from 'react'
import { getCurrentSeason, summarizeSeasonStats } from '@/utils/playerStats'
import { includeUnreportedMatches, selectSeason } from '@/utils/seasonNavigation'
import { loadSeasonContext } from '@/utils/loadSeasonContext'
import { seasonPresentation } from '@/utils/seasonPresentation'
import SeasonSelector from '@/components/SeasonSelector'
import SeasonCareerContext from '@/components/SeasonCareerContext'
import SeasonStatCards from '@/components/SeasonStatCards'
import PositionMap from '@/components/PositionMap'
import { summarizePositions } from '@/utils/positionMap'
import CompetitionFilter from '@/app/dashboard/components/CompetitionFilter'
import { checkReadError, resourceIdSchema } from '@/utils/readErrors'

export default async function CurrentSeasonPage(props: { params: Promise<{ userId: string }>, searchParams: Promise<{ season?: string | string[], comps?: string | string[] }> }) {
  const targetUserId = (await props.params).userId
  if (!resourceIdSchema.safeParse(targetUserId).success) return notFound()
  const supabase = await createClient()

  const { data: profileData, error: profileError } = await supabase
    .from('profiles')
    .select(`${PUBLIC_PLAYER_FIELDS}, rbfa_team_id`)
    .eq('id', targetUserId)
    .maybeSingle()

  checkReadError(profileError, 'Lecture du profil de saison')
  if (!profileData) return notFound()

  const searchParams = await props.searchParams
  const currentSeason = getCurrentSeason()
  const context = await loadSeasonContext(supabase, targetUserId)
  const selection = selectSeason(context.matches, context.career, currentSeason, searchParams.season, searchParams.comps)
  const { season, activeComps } = selection
  const careerStops = summarizePublicCareer(context.career, profileData, currentSeason)
  const { data: statsData, error: statsError } = await supabase
    .from('statistics')
    .select(`
      goals, assists, yellow_cards, red_cards, minutes_played, has_played, is_motm, position_played,
      matches!inner ( id, opponent, match_date, competition_type, team_score, opponent_score )
    `)
    .eq('player_id', targetUserId)
    .gte('matches.match_date', season.startDate)
    .lt('matches.match_date', season.endDate)

  checkReadError(statsError, 'Lecture des statistiques publiques')

  const summary = summarizeSeasonStats(includeUnreportedMatches(selection.seasonMatches, statsData ?? []), season, activeComps)
  const { displayStats } = summary
  const positions = summarizePositions(displayStats)
  const selectedMatches = selection.seasonMatches.filter(match => activeComps.some(comp => comp === match.competition_type))
  const presentation = seasonPresentation(summary, selectedMatches.length)

  const seasonLabel = `${season.startYear}–${String(season.endYear).slice(-2)}`
  const positionMap = <PositionMap key={`${seasonLabel}:${activeComps.join(',')}`} summary={positions} seasonLabel={seasonLabel} competitions={activeComps} />

  return <>
    <ProfileHeader profile={profileData} userId={targetUserId} positions={positionMap}
      career={<CareerStrip stops={careerStops} href={`/profile/${targetUserId}/career`} />} />
    <div className={s.season}>
      <div className={s.sectionHeading}><div><h2>Saison {seasonLabel}</h2></div></div>
      <SeasonSelector seasons={selection.seasons} selected={season} currentYear={currentSeason.startYear} />
      {selection.invalidSeason && <p className={s.note} role="status">Saison indisponible : la saison actuelle est affichée.</p>}
      {selection.resetCompetitions && <p className={s.note} role="status">Les compétitions demandées ne sont pas disponibles : toutes celles de cette saison sont affichées.</p>}
      <SeasonCareerContext entries={selection.careerEntries} href={`/profile/${targetUserId}/career`} />
      <CompetitionFilter variant="stade" available={selection.availableComps} selected={activeComps} />
      <SeasonStatCards summary={summary} known={presentation.known} positions={positions} secondaryClass={s.secondaryMetrics} compact />
      {presentation.incomplete && <p className={s.note}>Certaines statistiques restent inconnues.</p>}
      <details className={s.progression}><summary>Buts et passes décisives</summary><StatsChart data={presentation.chartData} variant="stade" /></details>
      <details className={s.matchHistory}><summary>Matchs ({displayStats.length})</summary>
        {displayStats.length === 0 ? <div className={s.empty}>Aucun match enregistré pour cette sélection.</div> : <div className={s.matchGrid}>{displayStats.map(stat => <PublicMatchCard key={stat.matches.id} stat={stat} />)}</div>}
        <p className={s.note}>« — » indique une information non renseignée.</p>
      </details>
      {selection.isCurrent && profileData?.rbfa_team_id && <section className={s.team} aria-label="Équipe du joueur et données RBFA"><div className={s.sectionHeading}><div><h2>L’équipe du joueur</h2></div></div><Suspense fallback={<p className={s.empty} role="status">Chargement des informations de l’équipe…</p>}><TeamWidget teamId={profileData?.rbfa_team_id} variant="stade" /></Suspense></section>}
    </div>
  </>
}
