import Image from 'next/image'
import Link from 'next/link'
import { Fragment } from 'react'
import { getClubLogo } from '@/utils/getClubLogo'
import type { summarizePublicCareer } from '@/utils/publicCareer'
import s from '../profile.module.css'

export default function CareerStrip({ stops, href }: {
  stops: ReturnType<typeof summarizePublicCareer>
  href: string
}) {
  const hidden = Math.max(0, stops.length - 4)
  const visible = hidden > 0 ? [stops[0], ...stops.slice(-3)] : stops

  return (
    <section className={s.careerStrip} aria-labelledby="profile-career-title">
      <h2 id="profile-career-title">Parcours</h2>
      {visible.length === 0 ? <p className={s.careerEmpty}>Parcours non renseigné.</p> : (
        <ol className={s.careerStops}>
          {visible.map((stop, index) => {
            const club = stop.club
            const logo = getClubLogo(club)
            const label = club ?? (stop.kind === 'free' ? 'Sans club' : 'Club non renseigné')
            const followsOmission = hidden > 0 && index === 1
            return (
              <Fragment key={stop.id}>
                {followsOmission && <li className={s.careerOmitted}>
                  <span aria-hidden="true">···</span>{hidden} {hidden === 1 ? 'étape intermédiaire' : 'étapes intermédiaires'}
                </li>}
                <li className={s.careerStop} data-current={stop.current || undefined}
                  data-gap={stop.gapBefore && !followsOmission || undefined}>
                  <span className={s.careerEmblem} aria-hidden="true">
                    {logo ? <Image src={logo} alt="" fill sizes="26px" className={s.careerLogo} /> : club?.[0]?.toUpperCase() ?? '—'}
                  </span>
                  <div className={s.careerStopLabel}>
                    <strong title={label}>{label}</strong>
                    <span>{stop.start}–{stop.end}{stop.current && ' · En cours'}</span>
                  </div>
                </li>
              </Fragment>
            )
          })}
        </ol>
      )}
      <Link href={href} className={s.careerLink}>Voir la carrière <span aria-hidden="true">↗</span></Link>
    </section>
  )
}
