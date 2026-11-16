import { TEAMS } from '../../scripts/lib/rbfa-refresh-core.mjs'
export const NOW = Date.parse('2026-11-16T12:00:00Z')
export const schema = () => ({ kind: 'r', partition: false, inherits: false, rls: true, generated: false,
  columns: [['team_id','text',true],['upcoming_match','jsonb',false],['rankings','jsonb',false],['updated_at','timestamp with time zone',false]],
  primaryKey: ['team_id'], triggers: [], rules: [], foreignKeys: [], constraints: [{ name: 'rbfa_cache_pkey', type: 'p' }],
})
export const match = (team, changes = {}) => ({ id: `new-${team.id}`, startTime: '2026-11-21T16:00:00',
  homeTeam: { id: '999', name: 'Adversaire fictif', logo: null }, awayTeam: { id: team.id, name: `Équipe fictive ${team.label}`, logo: null },
  series: { id: team.preferredSeries, name: 'Deuxième tour fictif' }, ...changes,
})
export const table = (team, changes = {}) => ({ type: 'generalRanking', teams: [{ teamId: team.id, clubId: '123', name: `Équipe fictive ${team.label}`, logo: null, position: 2, points: 10, matchesPlayed: 5, goalDifference: 4, ...changes }] })
export const rankingResponse = (team, current = true) => ({ data: { teamSeriesAndRankings: {
  series: [{ serieId: team.historicalSeries, name: 'Premier tour fictif' }, { serieId: team.preferredSeries, name: 'Deuxième tour fictif' }],
  rankings: [{ id: team.historicalSeries, name: 'Premier tour fictif', rankings: [table(team)] }, ...(current ? [{ id: team.preferredSeries, name: 'Deuxième tour fictif', rankings: [table(team, { points: 3 })] }] : [])],
} } })
export const snapshot = () => ({ schema: schema(), rows: TEAMS.map(team => ({ team_id: team.id, upcoming_match: match(team, { id: `old-${team.id}`, startTime: '2026-11-14T16:00:00' }), rankings: table(team, { clubRegistrationNumber: 'FAKE' }), updated_at: '2026-11-09T12:00:00Z' })) })
