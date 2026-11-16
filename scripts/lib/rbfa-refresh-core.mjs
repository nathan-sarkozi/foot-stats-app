import { isDeepStrictEqual } from 'node:util'
import { contracts, dates } from './rbfa-source.mjs'

export const PROJECT_REF = 'fdxqvmnbignrmjpdnmsr'
// Explicit scope: no automatic expansion from profiles and no personal tables read.
export const TEAMS = Object.freeze([
  { id: '368465', label: 'Réserves', preferredSeries: 'CHP_131655', historicalSeries: 'CHP_130708' },
  { id: '368464', label: 'U19', preferredSeries: 'CHP_133495', historicalSeries: 'CHP_133494' },
].map(Object.freeze))
export const OPERATIONS = Object.freeze({
  upcoming: { operationName: 'GetUpcomingMatch', hash: '7e0aa25b6dbe45cede5f1a16320b091be9078a7b9d8cb9cb1402fc35292696fb' },
  rankings: { operationName: 'getSeriesAndRankingsQuery', hash: '18a00fb0be3d9ac68294cba3c1542b0f48e52a1de5e792a158557f4ce78b9cf1' },
})
export class RefreshError extends Error {
  constructor(code, message) { super(message); this.name = 'RefreshError'; this.code = code }
}
const fail = (code, message) => { throw new RefreshError(code, message) }
const id = value => typeof value === 'string' && /^[A-Z0-9_]+$/.test(value)
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export async function boundedJson(fetcher, url, init, milliseconds = 20_000) {
  // Race includes body consumption, even for a transport ignoring cancellation.
  const controller = new AbortController()
  let timer
  try {
    return await Promise.race([
      (async () => {
        const response = await fetcher(url, { ...init, redirect: 'error', signal: controller.signal, cache: 'no-store' })
        if (!response.ok) fail('HTTP_ERROR', `Requête refusée (HTTP ${response.status}). Aucune relance automatique.`)
        try { return await response.json() } catch { fail('INVALID_JSON', 'Réponse JSON illisible.') }
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new RefreshError('TIMEOUT', 'Délai dépassé. Aucune relance automatique.')) }, milliseconds) }),
    ])
  } catch (error) {
    if (error instanceof RefreshError) throw error
    fail('NETWORK_ERROR', 'Connexion interrompue. Aucune donnée remplacée automatiquement.')
  } finally { clearTimeout(timer) }
}

export async function fetchRbfa(team, operation, fetcher = fetch, timeout = 20_000) {
  const payload = OPERATIONS[operation]
  return boundedJson(fetcher, 'https://www.rbfa.be/graphql', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ operationName: payload.operationName, variables: { teamId: team.id, language: 'fr' }, extensions: { persistedQuery: { version: 1, sha256Hash: payload.hash } } }),
  }, timeout)
}

export function selectRankings(response, team, previous) {
  // Reuse the real GraphQL error/envelope checks before examining ALL series.
  contracts.parseRankingsResponse(response)
  const root = response.data.teamSeriesAndRankings
  if (!Array.isArray(root.series)) fail('INVALID_RESPONSE', 'Liste des séries absente : classement non attribuable.')
  const names = new Map()
  for (const series of root.series) {
    if (!object(series) || !id(series.serieId) || typeof series.name !== 'string' || !series.name.trim() || names.has(series.serieId)) fail('INVALID_RESPONSE', 'Séries RBFA incomplètes ou ambiguës.')
    names.set(series.serieId, series.name)
  }
  if (!names.has(team.preferredSeries)) fail('SERIES_CHANGED', `Série attendue ${team.preferredSeries} absente. Vérifier la configuration avant de poursuivre.`)
  const tables = new Map()
  for (const group of root.rankings) {
    if (!object(group) || !id(group.id) || !names.has(group.id) || tables.has(group.id) || !Array.isArray(group.rankings)) fail('INVALID_RESPONSE', 'Classement sans série identifiable ou dupliquée.')
    let table = null
    for (const candidate of group.rankings) {
      if (!object(candidate) || typeof candidate.type !== 'string') fail('INVALID_RESPONSE', 'Type de classement manquant.')
      if (candidate.type !== 'generalRanking') continue
      if (table) fail('INVALID_RESPONSE', 'Plusieurs classements généraux pour une série.')
      const parsed = contracts.RankingsSchema.safeParse(candidate)
      if (!parsed.success) fail('INVALID_RESPONSE', 'Classement incomplet : cache préservé.')
      if (new Set(parsed.data.teams.map(row => String(row.teamId))).size !== parsed.data.teams.length) fail('INVALID_RESPONSE', 'Équipes dupliquées dans un classement.')
      if (parsed.data.teams.length && !parsed.data.teams.some(row => String(row.teamId) === team.id)) fail('WRONG_TEAM', 'L’équipe ciblée est absente du classement reçu.')
      table = parsed.data
    }
    tables.set(group.id, table)
  }
  const usable = series => tables.get(series)?.teams.length > 0
  const selected = usable(team.preferredSeries) ? team.preferredSeries : usable(team.historicalSeries) ? team.historicalSeries : null
  if (!selected) {
    if (previous !== null) fail('RANKINGS_ABSENT', 'Absence de classement confirmée ; historique conservé. Mise à jour complète suspendue pour ne pas créer de fausse fraîcheur.')
    return null
  }
  const result = structuredClone(tables.get(selected))
  // The new persisted query omits this metadata. Preserve it only for the same club/team.
  for (const row of result.teams) {
    const old = previous?.teams?.find(value => String(value.teamId) === String(row.teamId) && value.clubId != null && String(value.clubId) === String(row.clubId))
    if (!Object.hasOwn(row, 'clubRegistrationNumber') && old && Object.hasOwn(old, 'clubRegistrationNumber')) row.clubRegistrationNumber = old.clubRegistrationNumber
  }
  result.series = { id: selected, name: names.get(selected) }
  result.requestedSeries = { id: team.preferredSeries, name: names.get(team.preferredSeries) }
  return result
}

export function validateSnapshot(snapshot, teams = TEAMS) {
  const schema = snapshot?.schema
  const expected = [['team_id','text',true],['upcoming_match','jsonb',false],['rankings','jsonb',false],['updated_at','timestamp with time zone',false]]
  if (!object(schema) || !['triggers','rules','foreignKeys','constraints'].every(key => Array.isArray(schema[key]))
    || schema.kind !== 'r' || schema.partition !== false || schema.inherits !== false || schema.generated !== false || schema.rls !== true || !isDeepStrictEqual(schema.columns, expected)
    || !isDeepStrictEqual(schema.primaryKey, ['team_id']) || schema.triggers.length || schema.rules.length || schema.foreignKeys.length
    || schema.constraints.some(value => !object(value) || !['p','n'].includes(value.type))) fail('UNSAFE_SCHEMA', 'Schéma, triggers ou contraintes rbfa_cache inattendus : arrêt avant toute écriture.')
  if (!Array.isArray(snapshot.rows) || snapshot.rows.length !== teams.length || new Set(snapshot.rows.map(row => row.team_id)).size !== teams.length) fail('CACHE_MISSING', 'Chaque équipe doit posséder exactement une ligne de cache existante.')
  for (const team of teams) {
    const row = snapshot.rows.find(value => value.team_id === team.id)
    if (!row || (row.updated_at !== null && !Number.isFinite(Date.parse(row.updated_at)))) fail('CACHE_MISSING', `Cache ${team.id} absent ou horodatage invalide.`)
    if (row.rankings !== null && !contracts.RankingsSchema.safeParse(row.rankings).success) fail('INVALID_CACHE', `Classement existant ${team.id} illisible : inspection nécessaire.`)
  }
}

export async function prepareRefresh({ store, teams = TEAMS, fetcher = fetch, now = Date.now, timeout = 20_000 }) {
  if (teams.length !== TEAMS.length || new Set(teams.map(team => team.id)).size !== TEAMS.length || teams.some(team => !/^\d+$/.test(team.id) || !id(team.preferredSeries) || !id(team.historicalSeries))) fail('CONFIGURATION', 'Deux équipes distinctes et leurs séries doivent être configurées explicitement.')
  const snapshot = await store.read(teams)
  validateSnapshot(snapshot, teams)
  const rows = [], summary = []
  // Sequential, at most four POSTs. Any error stops the whole batch BEFORE writing.
  for (const team of teams) {
    const previous = snapshot.rows.find(row => row.team_id === team.id)
    let upcoming
    try { upcoming = contracts.parseUpcomingResponse(await fetchRbfa(team, 'upcoming', fetcher, timeout)) } catch (error) {
      if (error instanceof contracts.RbfaDataError) fail(error.code, 'Échec GraphQL ou hash non reconnu pour le prochain match. Arrêt sans écriture.')
      throw error
    }
    if (upcoming) {
      if (![upcoming.homeTeam.id, upcoming.awayTeam.id].some(value => String(value) === team.id)) fail('WRONG_TEAM', 'Rencontre reçue pour une autre équipe.')
      if (dates.isRbfaStartTimeDefinitelyPast(upcoming.startTime, now())) fail('STALE_MATCH', 'RBFA renvoie une rencontre passée. Cache conservé, aucune écriture.')
    }
    let rankings
    try { rankings = selectRankings(await fetchRbfa(team, 'rankings', fetcher, timeout), team, previous.rankings) } catch (error) {
      if (error instanceof contracts.RbfaDataError) fail(error.code, 'Échec GraphQL ou hash non reconnu pour le classement. Arrêt sans écriture.')
      throw error
    }
    const row = { team_id: team.id, upcoming_match: upcoming, rankings, updated_at: new Date(now()).toISOString() }
    rows.push(row)
    summary.push({ teamId: team.id, label: team.label, match: upcoming ? { home: upcoming.homeTeam.name, away: upcoming.awayTeam.name, startTime: upcoming.startTime, series: upcoming.series?.id ?? null, timezoneUnconfirmed: upcoming.startTime !== null && dates.parseRbfaStartTime(upcoming.startTime) === null } : null,
      rankingSeries: rankings?.series ?? null, currentRankingAvailable: rankings?.series?.id === team.preferredSeries,
      matchChanged: !isDeepStrictEqual(previous.upcoming_match, upcoming), rankingChanged: !isDeepStrictEqual(previous.rankings, rankings) })
  }
  return { snapshot, rows, summary, projectRef: PROJECT_REF }
}

export async function runRefresh({ store, confirm, dryRun = false, ...options }) {
  const plan = await prepareRefresh({ store, ...options })
  if (dryRun) return { status: 'dry-run', plan }
  if (!await confirm(plan.summary)) return { status: 'cancelled', plan }
  if (typeof store.apply !== 'function') fail('READ_ONLY', 'Ce transport ne permet aucune écriture.')
  // Any failure after invoking the writer can mean a commit followed by a lost
  // response. Always read independently; never retry the write.
  let transport
  try { transport = await store.apply(plan) } catch { transport = { transport: 'response-lost' } }
  const diagnostic = { transport: transport?.transport ?? 'unknown', httpStatus: Number.isInteger(transport?.httpStatus) ? transport.httpStatus : null }
  let saved
  try {
    saved = await store.read(options.teams ?? TEAMS)
    validateSnapshot(saved, options.teams ?? TEAMS)
  } catch {
    const error = new RefreshError('WRITE_UNCERTAIN', 'Relecture impossible après tentative : les données ont peut-être été actualisées. Vérifier les deux caches en lecture seule dans Supabase avant toute nouvelle tentative ; ne pas relancer automatiquement.')
    error.diagnostic = { ...diagnostic, result: 'INCERTAIN' }
    throw error
  }
  const matches = expected => isDeepStrictEqual(saved.schema, plan.snapshot.schema) && expected.every(row => {
    const actual = saved.rows.find(value => value.team_id === row.team_id)
    const sameTime = actual?.updated_at === null && row.updated_at === null || actual?.updated_at != null && row.updated_at != null && Date.parse(actual.updated_at) === Date.parse(row.updated_at)
    return actual && sameTime && isDeepStrictEqual(actual.upcoming_match, row.upcoming_match) && isDeepStrictEqual(actual.rankings, row.rankings)
  })
  if (matches(plan.rows)) return { status: 'updated', plan, diagnostic: { ...diagnostic, result: 'CONFIRME' } }
  const unchanged = matches(plan.snapshot.rows)
  const code = unchanged ? 'WRITE_NOT_APPLIED' : 'WRITE_CONFLICT'
  const state = unchanged ? 'Les valeurs relues correspondent aux snapshots initiaux' : 'Les valeurs relues diffèrent des états attendus'
  const error = new RefreshError(code, `${state}. Vérifier les deux caches en lecture seule dans Supabase avant toute nouvelle tentative ; ne pas relancer automatiquement.`)
  error.diagnostic = { ...diagnostic, result: unchanged ? 'NON_APPLIQUE_A_LA_RELECTURE' : 'CONFLIT' }
  throw error
}
