import Image from 'next/image'
import type { ReactNode } from 'react'
import type { Tables } from '@/types/supabase'
import { getClubLogo } from '@/utils/getClubLogo'
import ProfileTabs from './ProfileTabs'
import s from '../profile.module.css'

export const PUBLIC_PLAYER_FIELDS = 'display_name, avatar_url, club, category, preferred_position, foot_preference, jersey_number, height, weight'

type PlayerIdentity = Pick<Tables<'profiles'>,
  'display_name' | 'avatar_url' | 'club' | 'category' | 'preferred_position' |
  'foot_preference' | 'jersey_number' | 'height' | 'weight'
>

export default function ProfileHeader({ profile, userId, positions, career }: {
  profile: PlayerIdentity
  userId: string
  positions?: ReactNode
  career?: ReactNode
}) {
  const clubLogo = getClubLogo(profile.club)

  return <>
    <header className={s.hero} data-with-pitch={positions ? true : undefined} data-with-career={career ? true : undefined}>
      <div className={s.playerIdentity}>
        <div className={s.identityRow}>
          <div className={s.avatar}>{profile.avatar_url ? <Image src={profile.avatar_url} alt={profile.display_name} fill className={s.avatarImage} sizes="(max-width: 600px) 67px, 96px" /> : profile.display_name.substring(0, 2).toUpperCase()}</div>
          <div className={s.nameBlock}>
            <h1>{profile.display_name}</h1>
            <div className={s.identityBadges}>
              <span className={s.position}>{profile.preferred_position || 'Poste non renseigné'}</span>
              <span className={s.playerNumber} aria-label={`Numéro de maillot : ${profile.jersey_number ?? 'non renseigné'}`}>
                <small aria-hidden="true">N°</small> <span aria-hidden="true">{profile.jersey_number ?? '—'}</span>
              </span>
            </div>
          </div>
        </div>
        <div className={s.clubLine}>
          <span className={s.crest}>{clubLogo ? <Image src={clubLogo} alt={profile.club!} fill className={s.crestImage} sizes="48px" /> : <span aria-hidden="true">{profile.club?.substring(0, 1).toUpperCase() || '—'}</span>}</span>
          <div><strong>{profile.club || 'Club non renseigné'}</strong><span>{profile.category || 'Catégorie non renseignée'}</span></div>
        </div>
        <dl className={s.attributes}>
          <div><dt>Pied fort</dt><dd>{profile.foot_preference || '—'}</dd></div>
          <div><dt>Taille</dt><dd>{profile.height != null ? `${profile.height} cm` : '—'}</dd></div>
          <div><dt>Poids</dt><dd>{profile.weight != null ? `${profile.weight} kg` : '—'}</dd></div>
        </dl>
      </div>
      {positions && <div className={s.heroPitch}>{positions}</div>}
      {career}
    </header>
    <ProfileTabs userId={userId} />
  </>
}
