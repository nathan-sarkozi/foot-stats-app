import { parseCompetitionParams } from './competitionFilters'

export function matchPageNumber(value: unknown) {
  return typeof value === 'string' && /^\d{1,6}$/.test(value) ? Math.max(1, Number(value)) : 1
}

export function matchHistoryQuery({ season, comps, page }: Record<string, unknown> = {}) {
  const query = new URLSearchParams()
  if (typeof season === 'string' && /^\d{1,4}-\d{1,4}$/.test(season)) query.set('season', season)
  const competitions = parseCompetitionParams(comps)
  if (competitions.length > 0 && competitions.length < 3) query.set('comps', competitions.join(','))
  const number = matchPageNumber(page)
  if (number > 1) query.set('page', String(number))
  return query.toString()
}

export const matchHistoryHref = (query: string) => `/dashboard/matches${query ? `?${query}` : ''}`

export function matchHistoryFromForm(form: FormData) {
  const value = form.get('match_history')
  const query = new URLSearchParams(typeof value === 'string' ? value : '')
  return matchHistoryHref(matchHistoryQuery({ season: query.get('season'), comps: query.get('comps'), page: query.get('page') }))
}
