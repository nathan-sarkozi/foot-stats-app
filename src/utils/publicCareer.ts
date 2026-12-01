import type { Tables } from '@/types/supabase'
import type { Season } from './playerStats'

type CareerSeason = Pick<Tables<'career_entries'>, 'id' | 'season_start' | 'season_end' | 'club' | 'is_free_agent'>
type CurrentProfile = Pick<Tables<'profiles'>, 'club' | 'category'>

export function currentPublicCareerSeason(profile: CurrentProfile, season: Season) {
  return {
    id: 'current',
    season_start: season.startYear,
    season_end: season.endYear,
    club: profile.club || null,
    category: profile.category || null,
    is_youth: /U\d{1,2}/i.test(profile.category ?? ''),
    is_free_agent: !profile.club,
    is_verified: true,
    is_current: true,
  }
}

export function composePublicCareer<T extends Pick<CareerSeason, 'season_start'>>(entries: readonly T[], current: T): readonly T[] {
  return entries.some(entry => entry.season_start === current.season_start) ? entries : [current, ...entries]
}

type CareerStop = {
  id: string
  kind: 'club' | 'free' | 'unknown'
  club: string | null
  start: number
  end: number
  current: boolean
  gapBefore: boolean
}

export function summarizePublicCareer(entries: readonly CareerSeason[], profile: CurrentProfile, season: Season) {
  const current = currentPublicCareerSeason(profile, season)
  const seasons = [...composePublicCareer<CareerSeason>(entries, current)]
    .sort((a, b) => a.season_start - b.season_start || a.season_end - b.season_end)
  const stops: CareerStop[] = []
  for (const entry of seasons) {
    // The full page also generates a current row without a club. Only a
    // recorded free-agent flag is evidence of an actual period without a club.
    const club = entry.club?.trim() || null
    if (entry === current && !club) continue

    const kind = entry.is_free_agent === true ? 'free' : club ? 'club' : 'unknown'
    const previous = stops[stops.length - 1]
    const isCurrent = entry.season_start === season.startYear
    const sameClub = kind === 'club' && previous?.kind === 'club'
      && previous.club?.toLowerCase() === club?.toLowerCase()
    const sameFreePeriod = kind === 'free' && previous?.kind === 'free'
    if (previous?.end === entry.season_start && (sameClub || sameFreePeriod)) {
      previous.end = entry.season_end
      previous.current ||= isCurrent
      continue
    }
    stops.push({
      id: entry.id, kind, club: kind === 'club' ? club : null,
      start: entry.season_start, end: entry.season_end, current: isCurrent,
      gapBefore: previous !== undefined && entry.season_start > previous.end,
    })
  }
  return stops
}
