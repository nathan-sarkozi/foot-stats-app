import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizePosition, summarizePositions } from '../src/utils/positionMap.ts'
import { renderServerPage } from './helpers/render-server-page.mjs'

const appearance = position_played => ({ has_played: true, position_played })

test('aliases share a zone, while distinct roles and unspecified lateral positions are preserved', () => {
  for (const [label, expected] of [
    [' ac ', 'BU'], ['9', 'BU'], ['Avant-centre', 'BU'], ['AILIER gauche', 'AG'],
    ['Milieu gauche', 'MG'], ['latéral offensif droit', 'PD'], ['piston gauche', 'PG'],
    ['Défenseur droit', 'DD'], ['GK', 'GB'], ['latéral offensif', undefined], ['', undefined],
    [null, undefined], ['AG/AD', undefined], ['attaquant', undefined],
  ]) assert.equal(normalizePosition(label), expected, String(label))
})

test('frequencies compare confirmed appearances only and preserve unknown coverage', () => {
  const result = summarizePositions([
    ...Array(5).fill(appearance('AG')), ...Array(3).fill(appearance('MOC')), appearance('AC'),
    appearance(null), appearance('autre'), { has_played: false, position_played: 'DC' },
    { has_played: null, position_played: 'GB' },
  ])
  assert.deepEqual(result.played.map(row => [row.position, row.count, row.intensity]), [
    ['AG', 5, 1], ['MOC', 3, 0.6], ['BU', 1, 0.2],
  ])
  assert.deepEqual(result.leaders.map(row => row.position), ['AG'])
  assert.equal(result.recorded, 9)
  assert.equal(result.missingPosition, 2)
  assert.equal(result.unknownParticipation, 1)
  assert.equal(summarizePositions([appearance('AG'), appearance('AD')]).leaders.length, 2)
})

function row(id, date, competition, position, has_played = true) {
  return {
    has_played, position_played: position, minutes_played: 60, goals: 0, assists: 0,
    yellow_cards: 0, red_cards: 0, is_motm: false,
    matches: { id, match_date: date, competition_type: competition, opponent: id, team_score: 1, opponent_score: 0 },
  }
}

const statistics = [
  row('before', '2025-06-30', 'CUP', 'DG'),
  row('opener', '2025-07-01', 'CUP', 'AC'),
  row('final', '2026-06-30', 'CUP', '9'),
  row('unknown', '2026-01-03', 'CUP', null),
  row('league', '2026-01-04', 'LEAGUE', 'AG'),
  row('bench', '2026-01-05', 'CUP', 'DC', false),
  row('after', '2026-07-01', 'CUP', 'DD'),
]
const matches = [...statistics.map(stat => stat.matches), row('missing-report', '2026-01-06', 'CUP', null).matches]
const getMap = html => html.match(/<h2[^>]*>Carte des postes<\/h2>(.*?)<\/section>/s)?.[1]

for (const page of ['src/app/dashboard/page.tsx', 'src/app/profile/[userId]/page.tsx']) {
  test(`${page}: the map uses the same July season boundaries and competition filter`, async () => {
    const { html } = await renderServerPage(page, { statistics, matches, searchParams: { season: '2025-2026', comps: 'CUP' } })
    const map = getMap(html)
    assert.ok(map)
    if (page.includes('/profile/')) assert.match(map, /Saison 2025–26.*Coupe/)
    else assert.doesNotMatch(map, /Saison 2025–26.*Coupe/)
    assert.match(map, /Avant-centre \(BU\), 2 matchs · 100\s%/)
    assert.deepEqual([...map.matchAll(/data-position="([^"]+)"/g)].map(match => match[1]), ['BU'])
    assert.match(map, /1 participation sans poste exploitable/)
    assert.match(map, /1 match avec participation inconnue/)
    assert.ok(html.indexOf('Carte des postes') < html.indexOf('<summary>Buts et passes décisives'))
    if (page.includes('/profile/')) assert.ok(html.indexOf('Carte des postes') < html.indexOf('</header>'))
  })
}

test('empty map distinguishes no recorded matches, unknown positions and known bench appearances', async () => {
  for (const [statistics, emptyMessage] of [
    [[], 'Aucun match enregistré pour cette sélection.'],
    [[row('unknown', '2026-10-01', 'CUP', null)], 'Aucun poste exploitable'],
    [[row('bench', '2026-10-01', 'CUP', 'DC', false)], 'Aucune participation enregistrée'],
  ]) {
    const { html } = await renderServerPage('src/app/dashboard/page.tsx', { statistics })
    const map = getMap(html)
    assert.ok(map?.includes(emptyMessage))
    assert.doesNotMatch(map, /data-position=/)
  }
})

test('only played positions are buttons and their names include the exact counts and shares', async () => {
  const positions = ['AG', 'AG', 'AG', 'AG', 'AD', 'AD', 'AD', 'DD', 'DD', 'MOC', 'AG/AD', null]
  const statistics = positions.map((position, index) => row(String(index), '2026-10-01', 'CUP', position))
  const { html } = await renderServerPage('src/app/dashboard/page.tsx', { statistics })
  const map = getMap(html)
  assert.deepEqual([...map.matchAll(/data-position="([^"]+)"/g)].map(match => match[1]), ['AG', 'AD', 'DD', 'MOC'])
  assert.match(map, /Ailier gauche \(AG\), 4 matchs · 40\s%/)
  assert.match(map, /Milieu offensif \(MOC\), 1 match · 10\s%/)
  assert.match(map, /data-position="AG" data-leader="true"/)
  assert.equal((map.match(/data-leader="true"/g) ?? []).length, 1)

  const tied = await renderServerPage('src/app/dashboard/page.tsx', { statistics: [statistics[0], statistics[4]] })
  assert.equal((getMap(tied.html).match(/data-leader="true"/g) ?? []).length, 2)
})
