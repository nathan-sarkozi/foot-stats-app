import type { MatchStatRecord } from './playerStats'

// Coordinates in percent, with the opponent's goal at the top.
export const pitchPositions = {
  AG: { label: 'Ailier gauche', x: 16, y: 13, aliases: ['ailier G'] },
  BU: { label: 'Avant-centre', x: 50, y: 13, aliases: ['AC', '9', 'buteur', 'numéro 9'] },
  AD: { label: 'Ailier droit', x: 84, y: 13, aliases: ['ailier D'] },
  MOC: { label: 'Milieu offensif', x: 50, y: 28, aliases: ['milieu offensif central'] },
  MG: { label: 'Milieu gauche', x: 16, y: 43, aliases: [] },
  MC: { label: 'Milieu central', x: 50, y: 43, aliases: [] },
  MD: { label: 'Milieu droit', x: 84, y: 43, aliases: [] },
  PG: { label: 'Piston gauche', x: 16, y: 58, aliases: ['piston G', 'latéral offensif gauche', 'latéral gauche offensif'] },
  MDC: { label: 'Milieu défensif', x: 50, y: 58, aliases: ['milieu défensif central', 'sentinelle'] },
  PD: { label: 'Piston droit', x: 84, y: 58, aliases: ['piston D', 'latéral offensif droit', 'latéral droit offensif'] },
  DG: { label: 'Défenseur gauche', x: 16, y: 73, aliases: ['latéral gauche', 'arrière gauche'] },
  DC: { label: 'Défenseur central', x: 50, y: 73, aliases: ['défenseur axial', 'arrière central'] },
  DD: { label: 'Défenseur droit', x: 84, y: 73, aliases: ['latéral droit', 'arrière droit'] },
  GB: { label: 'Gardien', x: 50, y: 88, aliases: ['GK', 'gardien de but'] },
} as const

type Position = keyof typeof pitchPositions
const positions = Object.keys(pitchPositions) as Position[]
const normalize = (label: string) => label.normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .toLowerCase().replace(/[-’']/g, ' ').trim().replace(/\s+/g, ' ')
const positionByLabel = new Map(positions.flatMap(position => {
  const { label, aliases } = pitchPositions[position]
  return [position, label, ...aliases].map(value => [normalize(value), position] as const)
}))

export function normalizePosition(label: string | null) {
  return label === null ? undefined : positionByLabel.get(normalize(label))
}

// Reuse the page's already filtered rows, including missing statistics represented by null.
export function summarizePositions(matches: readonly Pick<MatchStatRecord, 'has_played' | 'position_played'>[]) {
  const counts = new Map<Position, number>()
  let recorded = 0
  let missingPosition = 0
  let unknownParticipation = 0
  for (const match of matches) {
    if (match.has_played === null) unknownParticipation++
    if (match.has_played !== true) continue
    const position = normalizePosition(match.position_played)
    if (position === undefined) {
      missingPosition++
      continue
    }
    recorded++
    counts.set(position, (counts.get(position) ?? 0) + 1)
  }
  const max = Math.max(0, ...counts.values())
  const played = positions.flatMap(position => {
    const count = counts.get(position)
    return count ? [{ position, count, intensity: count / max }] : []
  }).sort((a, b) => b.count - a.count)

  return {
    played,
    leaders: played.filter(entry => entry.count === max),
    recorded,
    missingPosition,
    unknownParticipation,
    matchCount: matches.length,
  }
}

export type PositionSummary = ReturnType<typeof summarizePositions>
