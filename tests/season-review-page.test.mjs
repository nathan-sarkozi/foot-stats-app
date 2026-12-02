import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadUiModule } from './helpers/load-ui-module.mjs'
import * as competitions from '../src/utils/competitionFilters.ts'
import * as playerStats from '../src/utils/playerStats.ts'
import { seasonPresentation } from '../src/utils/seasonPresentation.ts'

const owner = '10000000-0000-4000-8000-000000000001'
const navigation = loadUiModule('src/utils/seasonNavigation.ts', { './competitionFilters': competitions })
const current = navigation.seasonFromYear(2026)
const records = loadUiModule('src/utils/personalRecords.ts', { './seasonNavigation': navigation, './competitionFilters': competitions })
const review = loadUiModule('src/utils/seasonReview.ts', {
  './playerStats': playerStats, './seasonPresentation': { seasonPresentation },
  './seasonNavigation': navigation, './personalRecords': records,
})
const component = value => ({ __esModule: true, default: value })
const plain = value => JSON.parse(JSON.stringify(value))
const row = (id, date = '2026-09-01', comp = 'LEAGUE', values = {}) => ({
  has_played: true, minutes_played: 60, goals: 1, assists: 0,
  yellow_cards: 0, red_cards: 0, is_motm: false, position_played: 'MC', ...values,
  matches: { id, match_date: date, opponent: `Rencontre fictive ${id}`, competition_type: comp, team_score: 2, opponent_score: 1 },
})
const career = (year, values = {}) => ({
  id: `career-${year}`, season_start: year, season_end: year + 1, club: 'Club fictif de carrière',
  category: 'U17', is_youth: true, is_free_agent: false, has_stats: false,
  matches_played: null, goals: null, assists: null, yellow_cards: null, red_cards: null, ...values,
})

async function page(options = {}) {
  const rows = options.rows ?? []
  const calls = options.calls ?? []
  const selectors = [], filters = []
  const client = { auth: { getUser: async () => {
    calls.push({ kind: 'auth' })
    return { data: { user: options.anonymous ? null : { id: owner } } }
  } } }
  const Page = loadUiModule('src/app/dashboard/compare/page.tsx', {
    'next/navigation': {
      redirect(path) { throw new Error(`REDIRECT:${path}`) },
      notFound() { throw new Error('UNEXPECTED_404') },
    },
    '@/utils/navigation': loadUiModule('src/utils/navigation.ts', { './competitionFilters': competitions }, { URLSearchParams }),
    '../components/PerformanceNavigation': { __esModule: true, default: () => null },
    '@/utils/supabase/server': { createClient: async () => client },
    '@/utils/playerStats': { getCurrentSeason: () => current },
    '@/utils/seasonNavigation': navigation,
    '@/utils/seasonReview': review,
    '@/utils/competitionFilters': competitions,
    '@/utils/loadSeasonContext': { loadSeasonContext: async (receivedClient, id) => {
      assert.equal(receivedClient, client)
      calls.push({ kind: 'metadata', owner: id })
      if (options.contextError) throw new Error('Impossible de charger les saisons des matchs.')
      return { matches: options.matches ?? rows.map(stat => stat.matches), career: options.career ?? [] }
    } },
    '@/utils/loadSeasonReviewStats': { loadSeasonReviewStats: async (receivedClient, id, season) => {
      assert.equal(receivedClient, client)
      calls.push({ kind: 'statistics', owner: id, season })
      if (options.statsErrorYear === season.startYear) throw new Error('Impossible de charger les statistiques de ta saison. Réessaie dans quelques instants.')
      return rows.filter(stat => stat.matches.match_date >= season.startDate && stat.matches.match_date < season.endDate)
    } },
    './CompareSelectors': component(props => { selectors.push(props); return null }),
    '../components/CompetitionFilter': component(props => { filters.push(props); return null }),
  }).default
  const tree = await Page({ searchParams: Promise.resolve(options.params ?? {}) })
  return { html: renderToStaticMarkup(tree), calls, selectors, filters }
}

function comparisonRows(html) {
  const table = html.match(/<table class="compareTable">([\s\S]*?)<\/table>/)?.[1] ?? ''
  return Object.fromEntries([...table.matchAll(/<tr><th scope="row">([^<]+)<\/th>([\s\S]*?)<\/tr>/g)]
    .map(match => [match[1], [...match[2].matchAll(/<td(?: [^>]*)?>([^<]*)<\/td>/g)].map(cell => cell[1])]))
}

test('comparison redirects anonymous visitors before any metadata or statistics read', async () => {
  const calls = []
  await assert.rejects(page({ anonymous: true, calls }), /REDIRECT:\/login/)
  assert.deepEqual(calls, [{ kind: 'auth' }])
})

test('metadata, selected-season and comparison-season failures propagate as errors, never a false 404 or an empty review', async () => {
  await assert.rejects(page({ contextError: true }), /Impossible de charger les saisons des matchs/)
  const rows = [row('current'), row('previous', '2025-09-01')]
  for (const statsErrorYear of [2026, 2025]) {
    await assert.rejects(page({ rows, statsErrorYear }), /Impossible de charger les statistiques de ta saison/)
  }
})

test('demo and foreign-owner URL parameters cannot select fixtures or change the authenticated read owner', async () => {
  const normal = await page({ rows: [row('normal')] })
  const injected = await page({ rows: [row('normal')], params: { demo: 'full', player_id: 'foreign-owner', user: 'foreign-owner' } })
  assert.equal(injected.html, normal.html)
  assert.ok(injected.calls.filter(call => call.kind !== 'auth').every(call => call.owner === owner))
  assert.doesNotMatch(injected.html, /Alex Terrain|x-footstats-demo|createRecordDemoData|createSeasonDemoData/)
})

test('selected season and comparison use exact July bounds and the same competition without fallback', async () => {
  const rows = [
    row('current-league', '2026-07-01', 'LEAGUE', { goals: 2 }),
    row('current-cup', '2026-09-01', 'CUP', { goals: 9 }),
    row('previous-league', '2026-06-30', 'LEAGUE', { goals: 1 }),
    row('previous-cup', '2025-09-01', 'CUP', { goals: 8 }),
  ]
  const result = await page({ rows, params: { season: '2026-2027', comps: 'LEAGUE', compare: '2025-2026' } })
  const reads = result.calls.filter(call => call.kind === 'statistics')
  assert.deepEqual(plain(reads.map(call => call.season)), plain([navigation.seasonFromYear(2026), navigation.seasonFromYear(2025)]))
  assert.deepEqual(comparisonRows(result.html).Buts, ['2', '1', '+1'])
  assert.deepEqual(plain(result.filters[0].selected), ['LEAGUE'])
  assert.match(result.html, /En cours/)
  assert.match(result.html, /totaux provisoires/)

  const onlyOtherCup = await page({ rows: [rows[0], rows[3]], params: { comps: 'LEAGUE', compare: '2025-2026' } })
  assert.match(onlyOtherCup.html, /Aucun match saisi/)
  assert.deepEqual(comparisonRows(onlyOtherCup.html).Buts, ['2', '—', '—'])
})

test('manual and incomplete seasons never become known zeroes in the comparison', async () => {
  const result = await page({
    rows: [row('unknown', '2026-09-01', 'LEAGUE', { goals: null, assists: 0 })],
    career: [career(1985, { has_stats: true, goals: 90 })],
    params: { season: '2026-2027', compare: '1985-1986' },
  })
  assert.deepEqual(comparisonRows(result.html).Buts, ['—', '—', '—'])
  assert.deepEqual(comparisonRows(result.html)['Passes décisives'], ['0', '—', '—'])
  assert.match(result.html, /fiches sont incomplètes/)
  assert.doesNotMatch(result.html, />90</)
})

test('single-season state avoids unnecessary statistics queries', async () => {
  const result = await page({ rows: [row('normal')] })
  assert.match(result.html, /Une deuxième saison est nécessaire/)
  assert.ok(result.calls.every(call => call.kind !== 'statistics'))
})

test('both bookmarked comparison routes preserve only recognized query parameters', async () => {
  const mocks = { 'next/navigation': { redirect(path) { throw new Error(path) } } }
  const redirect = loadUiModule('src/app/dashboard/season-review/page.tsx', mocks, { URLSearchParams })
  const summary = loadUiModule('src/app/dashboard/summary/page.tsx', { '../season-review/page': redirect })
  for (const Page of [redirect.default, summary.default]) {
    const params = { season: '2026-2027', compare: '2025-2026', comps: ['CUP', 'LEAGUE'], remote: 'https://other.invalid' }
    await assert.rejects(Page({ searchParams: Promise.resolve(params) }), {
      message: '/dashboard/compare?season=2026-2027&compare=2025-2026&comps=CUP&comps=LEAGUE',
    })
  }
})
