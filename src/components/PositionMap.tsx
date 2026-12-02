'use client'

import { useId, useState, type CSSProperties } from 'react'
import { pitchPositions, type PositionSummary } from '@/utils/positionMap'
import type { Competition } from '@/utils/competitionFilters'
import s from './position-map.module.css'

type Position = keyof typeof pitchPositions
const competitionNames = { LEAGUE: 'Championnat', CUP: 'Coupe', FRIENDLY: 'Amical' }
const formatShare = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 })

export default function PositionMap({ summary, seasonLabel, competitions, showContext = true }: {
  summary: PositionSummary
  seasonLabel: string
  competitions: readonly Competition[]
  showContext?: boolean
}) {
  const titleId = useId()
  const [hovered, setHovered] = useState<Position | null>(null)
  const [focused, setFocused] = useState<Position | null>(null)
  const [selected, setSelected] = useState<Position | null>(null)
  const { played, leaders, recorded, missingPosition, unknownParticipation, matchCount } = summary
  const active = played.find(({ position }) => position === (hovered ?? focused ?? selected))
  const matchDetail = (count: number) => `${count} ${count === 1 ? 'match' : 'matchs'} · ${formatShare.format(count / recorded)}`
  const emptyMessage = matchCount === 0
    ? 'Aucun match enregistré pour cette sélection.'
    : missingPosition > 0 || unknownParticipation > 0
      ? 'Aucun poste exploitable dans les données disponibles.'
      : 'Aucune participation enregistrée pour cette sélection.'

  return (
    <section className={s.card} aria-labelledby={titleId}
      onPointerLeave={() => setHovered(null)}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        setHovered(null)
        setFocused(null)
        setSelected(null)
      }}>
      <div className={s.heading}>
        <h2 id={titleId}>Carte des postes</h2>
        {showContext && <p>Saison {seasonLabel}{competitions.length > 0 && ` · ${competitions.map(comp => competitionNames[comp]).join(' / ')}`}</p>}
      </div>
      <div className={s.pitch}>
        <svg className={s.lines} aria-hidden="true" viewBox="0 0 360 280" preserveAspectRatio="none" fill="none">
          <path vectorEffect="non-scaling-stroke" d="M12 12h336v256H12z M12 140h336 M92 12v54h176V12 M133 12v22h94V12 M164 12V5h32v7 M92 268v-54h176v54 M133 268v-22h94v22 M164 268v7h32v-7 M150 66a35 35 0 0 0 60 0 M150 214a35 35 0 0 1 60 0" />
          <circle vectorEffect="non-scaling-stroke" cx="180" cy="140" r="31" />
          <path className={s.spots} d="M180 48h.1 M180 140h.1 M180 232h.1" />
        </svg>
        {played.map(({ position, intensity, count }) => {
          const { label, x, y } = pitchPositions[position]
          return (
            <button type="button" key={position} className={s.marker} data-position={position}
              data-leader={intensity === 1} aria-label={`${label} (${position}), ${matchDetail(count)}`}
              aria-pressed={selected === position}
              style={{ '--x': `${x}%`, '--y': `${y}%`, '--strength': `${intensity * 100}%`, '--marker-size': `${20 + 15 * intensity}px` } as CSSProperties}
              onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(position) }}
              onPointerDown={event => { if (event.pointerType !== 'mouse') setHovered(null) }}
              onFocus={event => { if (event.currentTarget.matches(':focus-visible')) { setHovered(null); setFocused(position) } }}
              onBlur={() => {
                setFocused(null)
                setSelected(current => current === position ? null : current)
              }}
              onClick={() => setSelected(current => current === position ? null : position)}>
              <span>{position}</span>
            </button>
          )
        })}
      </div>
      {played.length > 0 ? (
        <div className={s.info}>
          <div className={s.overview}>
            <strong>{leaders.map(({ position }) => position).join(' · ')}</strong>
            <span>{leaders.length > 1 ? 'Postes principaux · ex æquo' : 'Poste principal'}</span>
          </div>
          {active && <div className={s.tooltip} aria-hidden="true" data-position-tooltip>
            <strong>{pitchPositions[active.position].label} ({active.position})</strong>
            <span>{matchDetail(active.count)}</span>
          </div>}
        </div>
      ) : <p className={s.empty}>{emptyMessage}</p>}
      {(missingPosition > 0 || unknownParticipation > 0) && (
        <p className={s.note}>
          {missingPosition > 0 && `${missingPosition} ${missingPosition === 1 ? 'participation sans poste exploitable' : 'participations sans poste exploitable'}`}
          {missingPosition > 0 && unknownParticipation > 0 && ' · '}
          {unknownParticipation > 0 && `${unknownParticipation} ${unknownParticipation === 1 ? 'match avec participation inconnue' : 'matchs avec participation inconnue'}`}
        </p>
      )}
    </section>
  )
}
