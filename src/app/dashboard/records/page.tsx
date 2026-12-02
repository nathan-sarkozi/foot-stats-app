import Link from 'next/link'
import PerformanceNavigation from '../components/PerformanceNavigation'
import { navigationSourceKey } from '@/utils/navigation'
import { getCurrentSeason } from '@/utils/playerStats'
import { seasonFromYear, seasonKey, seasonYearForDate } from '@/utils/seasonNavigation'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { loadPersonalRecords } from '@/utils/loadPersonalRecords'
import { buildPersonalRecords, type RecordMatch, type MatchRecord, type StreakRecord, type SeasonRecord } from '@/utils/personalRecords'
import { COMPETITIONS, parseCompetitionParams } from '@/utils/competitionFilters'
import CompetitionFilter from '../components/CompetitionFilter'
import s from './records.module.css'
import ui from '../components/performance.module.css'

const date = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const seasonLabel = (year: number) => `${year}–${year + 1}`
const singularUnits: Record<string, string> = { buts: 'but', 'passes décisives': 'passe décisive', participations: 'participation' }
const unitLabel = (value: number | null, unit: string) => value === 1 ? singularUnits[unit] ?? unit : unit

function MatchLink({ match }: { match: RecordMatch }) {
  return <Link href={`/dashboard/edit-match/${match.id}`} className={s.matchLink}><span><strong>{match.opponent}</strong><time dateTime={match.match_date}>{date(match.match_date)}</time></span><span aria-hidden="true">↗</span></Link>
}

function MatchRecordCard({ id, title, unit, record, featured = false }: { id: string, title: string, unit: string, record: MatchRecord, featured?: boolean }) {
  return <article className={`${s.matchCard} ${featured ? s.featured : ''}`} aria-labelledby={`record-${id}`} data-record={id}>

    <h3 id={`record-${id}`}>{title}</h3>
    <p className={s.result}><strong data-record-value="">{record.value ?? '—'}</strong><span>{unitLabel(record.value, unit)}</span></p>
    {record.winners[0] ? <MatchLink match={record.winners[0]} /> : <p className={s.unavailable}>{record.unknown ? 'Statistiques non communiquées pour les rencontres concernées.' : 'Aucune participation renseignée pour établir ce record.'}</p>}
    {record.winners.length > 1 && <details className={s.ties}><summary>{record.winners.length} performances ex æquo · Voir les rencontres</summary><ul>{record.winners.map(match => <li key={match.id}><MatchLink match={match} /></li>)}</ul></details>}
    {record.unknown > 0 && <p className={s.coverage}>{record.unknown} à compléter</p>}
  </article>
}

function StreakCard({ id, title, record }: { id: string, title: string, record: StreakRecord }) {
  const first = record.winners[0]
  return <article className={s.streakCard} data-record={id}>
    <div className={s.streakTop}><div><h3>{title}</h3></div><p className={s.streakValue}><strong data-record-value="">{record.value ?? '—'}</strong><span>{record.value === 1 ? 'participation' : 'participations'}</span></p></div>

    {first ? <><p className={s.runDates}>Du {date(first.matches[0].match_date)} au {date(first.matches.at(-1)!.match_date)}<span>Saison {seasonLabel(first.season)}</span></p><MatchLink match={first.matches.at(-1)!} /></> : <p className={s.unavailable}>{record.value === 0 ? 'Aucune série positive confirmée parmi les participations renseignées.' : 'Pas assez de données fiables pour confirmer une série.'}</p>}
    {record.winners.length > 0 && <details className={s.ties}><summary>{record.winners.length > 1 ? `${record.winners.length} séries ex æquo · Voir les parcours` : 'Voir les rencontres de la série'}</summary>{record.winners.map((run, index) => <div className={s.run} key={`${run.matches[0].id}-${index}`}><p>Saison {seasonLabel(run.season)} · {run.matches.length} {run.matches.length === 1 ? 'participation' : 'participations'}</p><ol>{run.matches.map(match => <li key={match.id}><MatchLink match={match} /></li>)}</ol></div>)}</details>}
    {(record.unknown > 0 || record.ambiguousDays > 0) && <p className={s.coverage}>{record.unknown > 0 && `${record.unknown} rencontre(s) à compléter.`}{record.ambiguousDays > 0 && ` ${record.ambiguousDays} journée(s) écartée(s), ordre inconnu.`}</p>}
  </article>
}

function SeasonRecordRow({ id, title, unit, record, competitionQuery }: { id: string, title: string, unit: string, record: SeasonRecord, competitionQuery: string }) {
  const href = (year: number) => `/dashboard?season=${year}-${year + 1}${competitionQuery}`
  return <article className={s.seasonRow} data-record={id}>
    <div className={s.seasonMetric}><h3>{title}</h3><p>{record.known} {record.known === 1 ? 'saison comparable' : 'saisons comparables'}{record.unknown > 0 && ` · ${record.unknown} incomplète(s) hors classement`}</p></div>
    <div className={s.seasonValue}><strong data-record-value="">{record.value ?? '—'}</strong><span>{unitLabel(record.value, unit)}</span></div>
    <div className={s.seasonContext}>{record.winners[0] !== undefined ? <Link href={href(record.winners[0])}>Saison {seasonLabel(record.winners[0])} <span aria-hidden="true">↗</span></Link> : <span>Non communiqué</span>}
      {record.winners.length > 1 && <details className={s.ties}><summary>{record.winners.length} saisons ex æquo</summary><ul>{record.winners.map(year => <li key={year}><Link href={href(year)}>Saison {seasonLabel(year)} ↗</Link></li>)}</ul></details>}
    </div>
  </article>
}

export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ comps?: string | string[], season?: string | string[] }> }) {
  const params = await searchParams
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/login')
  const rows = await loadPersonalRecords(client, user.id)
  const all = buildPersonalRecords(rows, user.id)
  const available = COMPETITIONS.filter(comp => all.matches.some(match => match.competition_type === comp))
  const selected = parseCompetitionParams(params.comps).filter(comp => available.includes(comp))
  const active = selected.length ? selected : available
  const records = params.comps === undefined ? all : buildPersonalRecords(rows, user.id, active)
  const competitionQuery = active.length < available.length ? `&comps=${active.join(',')}` : ''
  const currentYear = getCurrentSeason().startYear
  const requestedYear = typeof params.season === 'string' ? Number(params.season.split('-')[0]) : 0
  // The season is carried for navigation only. Records still span all seasons.
  const returnYear = Number.isInteger(requestedYear) && requestedYear >= 1 && requestedYear <= 9998
    && params.season === seasonKey(seasonFromYear(requestedYear)) ? requestedYear : currentYear

  return <div className={s.page}>
    <PerformanceNavigation userId={user.id} sourceKey={navigationSourceKey('/dashboard/records', params)}
      scope={{ currentYear, seasonYear: returnYear, seasonYears: [currentYear, returnYear], filteredCompetitions: active.length < available.length ? active : undefined,
        availableCompetitions: COMPETITIONS.filter(comp => all.matches.some(match => seasonYearForDate(match.match_date) === returnYear && match.competition_type === comp)) }} />
    <header className={ui.heading}><h1>Records</h1></header>
    {all.matches.length === 0 ? <section className={s.empty}><h2>Aucun record pour le moment</h2><Link href="/dashboard/add-match" className={s.primaryButton}>Renseigner un match ↗</Link></section> : <>
      <div className={s.toolbar}><CompetitionFilter variant="stade" available={available} selected={active} /><span>Toutes les saisons</span></div>
      {params.comps !== undefined && !selected.length && <p className={s.notice} role="status">Les compétitions demandées ne sont pas disponibles : toutes les compétitions enregistrées sont affichées.</p>}
      {all.invalidDates > 0 && <p className={s.notice}>Certaines dates ne permettent pas de classer les rencontres. Elles restent hors de ce livre des records.</p>}
      <nav className={s.chapters} aria-label="Chapitres du livre des records"><a href="#match-records"><span>Sur un match</span></a><a href="#streak-records"><span>Séries</span></a><a href="#season-records"><span>Par saison</span></a></nav>
      <section id="match-records" className={s.chapter} aria-labelledby="match-records-title"><div className={s.sectionHeading}><div><h2 id="match-records-title">Sur un match</h2></div></div>
        <div className={s.matchGrid}><MatchRecordCard id="goals" title="Buts sur un match" unit="buts" record={records.onMatch.goals} featured /><MatchRecordCard id="assists" title="Passes décisives sur un match" unit="passes décisives" record={records.onMatch.assists} /><MatchRecordCard id="contributions" title="Contributions décisives" unit="buts + passes décisives" record={records.onMatch.contributions} /></div>

      </section>
      <section id="streak-records" className={s.chapter} aria-labelledby="streak-records-title"><div className={s.sectionHeading}><div><h2 id="streak-records-title">Séries</h2></div></div>
        <div className={s.streakGrid}><StreakCard id="goal-streak" title="Avec au moins un but" record={records.streaks.goals} /><StreakCard id="contribution-streak" title="Avec une contribution décisive" record={records.streaks.contributions} /></div>
        <details className={s.rules}><summary>Comment lire les records ?</summary><p>Seuls les matchs saisis comptent. Les saisons manuelles et les totaux de saison incomplets sont exclus. Un maximum sur un match peut évoluer si une fiche est complétée.</p><p>Nous suivons l’ordre des dates des participations enregistrées dans les compétitions sélectionnées. Une non-participation connue est ignorée : elle n’allonge ni n’interrompt la série. Une participation inconnue, une fiche manquante ou une donnée qui ne permet pas de confirmer la performance coupe la série. Un but ou une passe connue suffit à confirmer une contribution, même si l’autre valeur manque.</p><p>Séries s’arrêtent à la frontière juin/juillet. Les journées avec plusieurs rencontres concernées sont écartées, faute d’ordre de coup d’envoi. Les rencontres non saisies et celles d’autres compétitions ne sont pas connues de cette série.</p></details>
      </section>
      <section id="season-records" className={s.chapter} aria-labelledby="season-records-title"><div className={s.sectionHeading}><div><h2 id="season-records-title">Par saison</h2></div></div>
        <div className={s.seasonBook}><SeasonRecordRow id="season-goals" title="Buts enregistrés sur une saison" unit="buts" record={records.seasons.goals} competitionQuery={competitionQuery} /><SeasonRecordRow id="season-assists" title="Passes décisives sur une saison" unit="passes décisives" record={records.seasons.assists} competitionQuery={competitionQuery} /><SeasonRecordRow id="season-appearances" title="Participations sur une saison" unit="participations" record={records.seasons.appearances} competitionQuery={competitionQuery} /><SeasonRecordRow id="season-motm" title="Distinctions Homme du Match" unit="MOTM" record={records.seasons.motm} competitionQuery={competitionQuery} /></div>

      </section>
    </>}
  </div>
}
