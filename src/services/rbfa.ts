import { createClient } from '@/utils/supabase/server'
import { UpcomingMatchSchema, RankingsSchema, type UpcomingMatch, type Rankings } from '@/utils/rbfa-contracts'
import { isRbfaStartTimeDefinitelyPast, parseRbfaStartTime } from '@/utils/rbfaDate'

export type UpcomingMatchState =
  | { status: 'scheduled' | 'unresolved'; match: UpcomingMatch }
  | { status: 'none' | 'stale' | 'unavailable'; match: null }

export interface TeamRbfaData {
  upcoming: UpcomingMatchState
  rankings: Rankings | null
  cacheFreshness: 'fresh' | 'stale' | 'unknown'
}

// Monday/Thursday cron: four days is the longest normal interval. This is a
// freshness indication, never permission to delete or overwrite a snapshot.
export const RBFA_CACHE_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1_000

function cacheFreshness(value: unknown, now: number): TeamRbfaData['cacheFreshness'] {
  const timestamp = typeof value === 'string' ? parseRbfaStartTime(value) : null
  if (timestamp === null || timestamp > now) return 'unknown'
  return now - timestamp > RBFA_CACHE_MAX_AGE_MS ? 'stale' : 'fresh'
}

function unavailable(): TeamRbfaData {
  return { upcoming: { status: 'unavailable', match: null }, rankings: null, cacheFreshness: 'unknown' }
}

// Read both cache fields together so an unavailable response is not presented as
// a confirmed absence of fixtures. Reading expired data never changes the cache.
export async function getTeamRbfaData(teamId: string, now = Date.now()): Promise<TeamRbfaData> {
  if (!teamId) return unavailable()

  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('rbfa_cache')
      .select('upcoming_match, rankings, updated_at')
      .eq('team_id', teamId)
      .abortSignal(AbortSignal.timeout(5_000))
      .maybeSingle()

    if (error) {
      const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,20}$/.test(error.code)
        ? error.code : 'CACHE_READ_ERROR'
      console.error('RBFA cache read failed', { code })
      return unavailable()
    }
    if (!data) return unavailable()

    const parsedRankings = RankingsSchema.safeParse(data.rankings)
    const rankings = parsedRankings.success ? parsedRankings.data : null
    const snapshot = { rankings, cacheFreshness: cacheFreshness(data.updated_at, now) }
    if (data.upcoming_match === null) return { upcoming: { status: 'none', match: null }, ...snapshot }

    const parsedMatch = UpcomingMatchSchema.safeParse(data.upcoming_match)
    if (!parsedMatch.success) return { upcoming: { status: 'unavailable', match: null }, ...snapshot }

    const match = parsedMatch.data
    if (isRbfaStartTimeDefinitelyPast(match.startTime, now)) {
      return { upcoming: { status: 'stale', match: null }, ...snapshot }
    }
    const timestamp = parseRbfaStartTime(match.startTime)
    if (timestamp === null) {
      return { upcoming: { status: 'unresolved', match }, ...snapshot }
    }

    return { upcoming: { status: 'scheduled', match }, ...snapshot }
  } catch {
    console.error('RBFA cache read failed', { code: 'CACHE_READ_ERROR' })
    return unavailable()
  }
}

// Keep the existing service helpers available to other callers.
export async function getUpcomingMatch(teamId: string) {
  return (await getTeamRbfaData(teamId)).upcoming.match
}

export async function getTeamRankings(teamId: string) {
  return (await getTeamRbfaData(teamId)).rankings
}
