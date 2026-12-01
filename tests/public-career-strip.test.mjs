import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCurrentSeason } from '../src/utils/playerStats.ts'
import { summarizePublicCareer } from '../src/utils/publicCareer.ts'
import { PUBLIC_USER_ID, renderServerPage } from './helpers/render-server-page.mjs'

const season = getCurrentSeason(new Date('2026-10-19T12:00:00Z'))
const profile = { display_name: 'Joueur fictif', club: 'Club actuel', category: 'P3', rbfa_team_id: null }
const seasonRow = (year, club, fields = {}) => ({
  id: String(year), season_start: year, season_end: year + 1, club, is_free_agent: false,
  is_youth: false, ...fields,
})

test('chronological youth and senior journey merges adjacent seasons and preserves an explicit free period and a return', () => {
  const stops = summarizePublicCareer([
    seasonRow(2025, 'Club actuel'),
    seasonRow(2021, 'Académie', { is_youth: true }),
    seasonRow(2024, ' Académie '),
    seasonRow(2023, null, { is_free_agent: true }),
    seasonRow(2022, 'académie'),
  ], profile, season)
  assert.deepEqual(stops.map(({ kind, club, start, end, current }) => [kind, club, start, end, current]), [
    ['club', 'Académie', 2021, 2023, false],
    ['free', null, 2023, 2024, false],
    ['club', 'Académie', 2024, 2025, false],
    ['club', 'Club actuel', 2025, 2027, true],
  ])
})

test('gaps never extend a club spell or create free agency', () => {
  const stops = summarizePublicCareer([seasonRow(2024, 'Club actuel')], profile, season)
  assert.deepEqual(stops.map(({ kind, start, end, gapBefore }) => [kind, start, end, gapBefore]), [
    ['club', 2024, 2025, false],
    ['club', 2026, 2027, true],
  ])
})

test('only an explicit record can establish free agency, and manual current rows override the automatic club', () => {
  const unknown = { club: null, category: null }
  assert.deepEqual(summarizePublicCareer([], unknown, season), [])
  assert.equal(summarizePublicCareer([], profile, season)[0].club, profile.club)
  assert.equal(summarizePublicCareer([seasonRow(2026, null)], unknown, season)[0].kind, 'unknown')
  const manual = summarizePublicCareer([seasonRow(2026, null, { is_free_agent: true })], profile, season)
  assert.equal(manual.length, 1)
  assert.equal(manual[0].kind, 'free')
  assert.equal(manual[0].current, true)
})

const readStrip = html => html.match(/<h2 id="profile-career-title">Parcours<\/h2>(.*?)<\/section>/s)?.[1]

test('a long public preview marks the omitted stops, renders absent logos and is independent of the selected season', async () => {
  const careerEntries = Array.from({ length: 7 }, (_, index) => seasonRow(2020 + index, `Club ${index + 1}`))
  const options = { profile, careerEntries }
  const route = 'src/app/profile/[userId]/page.tsx'
  const { html, queries } = await renderServerPage(route, options)
  const strip = readStrip(html)
  assert.ok(strip)
  assert.deepEqual([...strip.matchAll(/<strong title="([^"]+)"/g)].map(match => match[1]), ['Club 1', 'Club 5', 'Club 6', 'Club 7'])
  assert.match(strip, /3 étapes intermédiaires/)
  assert.match(strip, /En cours/)
  assert.match(strip, /class="careerEmblem" aria-hidden="true">C<\/span>/)
  assert.doesNotMatch(strip, /<img|Buts|Passes décisives|Club actuel/)
  assert.match(strip, new RegExp(`href="/profile/${PUBLIC_USER_ID}/career"`))
  assert.equal(queries.filter(query => query.table === 'career_entries').length, 1)

  const historical = await renderServerPage(route, { ...options, searchParams: { season: '2021-2022' } })
  assert.equal(readStrip(historical.html), strip)
  assert.match(historical.html, /Carte des postes<\/h2><p>Saison 2021–22/)
  const career = await renderServerPage('src/app/profile/[userId]/career/page.tsx', options)
  assert.doesNotMatch(career.html, /profile-career-title/)
  assert.match(career.html, /Carrière Senior/)
  assert.match(career.html, /Club 2/)
})

test('an unreported career has its own empty state without false free agency', async () => {
  const { html } = await renderServerPage('src/app/profile/[userId]/page.tsx', { profile: { ...profile, club: null } })
  const strip = readStrip(html)
  assert.match(strip, /Parcours non renseigné/)
  assert.doesNotMatch(strip, /Sans club|<ol/)
})
