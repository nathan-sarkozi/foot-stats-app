import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getCurrentSeason, summarizeSeasonStats } from '@/utils/playerStats'
import { includeUnreportedMatches, selectSeason, seasonKey } from '@/utils/seasonNavigation'
import { loadSeasonContext } from '@/utils/loadSeasonContext'
import { loadSeasonReviewStats } from '@/utils/loadSeasonReviewStats'
import { matchHistoryHref, matchHistoryQuery, matchPageNumber } from '@/utils/matchNavigation'
import { navigationSourceKey } from '@/utils/navigation'
import SeasonSelector from '@/components/SeasonSelector'
import CompetitionFilter from '../components/CompetitionFilter'
import PerformanceNavigation from '../components/PerformanceNavigation'
import MatchSummary from '../components/MatchSummary'
import s from '../stade.module.css'
import ui from '../components/performance.module.css'

const PAGE_SIZE = 15

export default async function MatchesPage({ searchParams }: {
  searchParams: Promise<{ season?: string | string[], comps?: string | string[], page?: string | string[] }>
}) {
  const params = await searchParams
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/login')

  const current = getCurrentSeason()
  const context = await loadSeasonContext(client, user.id)
  const selection = selectSeason(context.matches, context.career, current, params.season, params.comps)
  const { season, activeComps, availableComps, seasonMatches, seasons } = selection
  const statistics = await loadSeasonReviewStats(client, user.id, season)
  const { displayStats } = summarizeSeasonStats(includeUnreportedMatches(seasonMatches, statistics), season, activeComps)
  const pageCount = Math.max(1, Math.ceil(displayStats.length / PAGE_SIZE))
  const page = Math.min(matchPageNumber(params.page), pageCount)
  const start = (page - 1) * PAGE_SIZE
  const filtered = activeComps.length < availableComps.length ? activeComps : undefined
  const queryFor = (number: number) => matchHistoryQuery({ season: seasonKey(season), comps: filtered, page: String(number) })
  const query = queryFor(page)

  return <div className={ui.page}>
    <PerformanceNavigation userId={user.id} sourceKey={navigationSourceKey('/dashboard/matches', params)}
      scope={{ currentYear: current.startYear, seasonYear: season.startYear, seasonYears: seasons.map(item => item.startYear), filteredCompetitions: filtered, availableCompetitions: availableComps }} />
    <header className={ui.heading}>
      <h1>Mes matchs</h1>
      <Link href={`/dashboard/add-match?${query}`} className={s.primaryButton}>Ajouter un match</Link>
    </header>
    <div className={ui.scope}>
      <SeasonSelector seasons={seasons} selected={season} currentYear={current.startYear} />
      <CompetitionFilter variant="stade" available={availableComps} selected={activeComps} />
    </div>
    {selection.invalidSeason && <p className={ui.notice} role="status">Saison indisponible. Saison actuelle affichée.</p>}
    {selection.resetCompetitions && <p className={ui.notice} role="status">Filtre indisponible. Toutes les compétitions sont affichées.</p>}
    <section id="match-history" aria-label="Historique des matchs">
      {displayStats.length === 0 ? <p className={ui.panel}>Aucun match enregistré pour cette sélection.</p> :
        <div className={s.matchList}>{displayStats.slice(start, start + PAGE_SIZE).map(stat =>
          <MatchSummary key={stat.matches.id} stat={stat} historyQuery={query} />,
        )}</div>}
    </section>
    {pageCount > 1 && <nav aria-label="Pages de l’historique" className={ui.pager}>
      {page > 1 && <Link className={ui.link} href={matchHistoryHref(queryFor(page - 1))}>← Précédente</Link>}
      <span>Page {page} / {pageCount}</span>
      {page < pageCount && <Link className={ui.link} href={matchHistoryHref(queryFor(page + 1))}>Suivante →</Link>}
    </nav>}
  </div>
}
