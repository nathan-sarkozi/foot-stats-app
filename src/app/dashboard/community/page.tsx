import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import Image from 'next/image'
import s from './community.module.css'

export default async function CommunityPage() {
  const supabase = await createClient()

  const { data: profilesData, error } = await supabase
    .from('profiles')
    .select('id, display_name, avatar_url, club, category, preferred_position')
    .order('display_name', { ascending: true })
    .limit(50)

  if (error) {
    console.error('Directory Fetch Error:', error.message)
    return <div className={s.page}><p className={s.error} role="alert">Erreur lors du chargement des joueurs.</p></div>
  }

  return <div className={s.page}>
    <header className={s.hero}><h1>Communauté</h1>{(profilesData?.length ?? 0) >= 50 && <small>50 premiers profils</small>}</header>
    {!profilesData?.length ? <div className={s.empty}><h3>Aucun joueur à afficher pour le moment.</h3></div> : <div className={s.grid}>
      {profilesData.map(profile => <Link href={`/profile/${profile.id}`} key={profile.id} className={s.playerCard}>
        <div className={s.cardTop}><span className={s.avatar}>{profile.avatar_url
          ? <Image src={profile.avatar_url} alt={`Avatar de ${profile.display_name}`} fill sizes="64px" className={s.avatarImage} />
          : profile.display_name.slice(0, 2).toUpperCase() || '?'}</span><span className={s.position}>{profile.preferred_position || 'Poste non renseigné'}</span></div>
        <h3>{profile.display_name || 'Profil sans nom'}</h3>
        <div className={s.club}><span className={s.clubMark} aria-hidden="true">▱</span><div><strong>{profile.club || 'Club non renseigné'}</strong>{profile.category && <span>{profile.category}</span>}</div></div>
      </Link>)}
    </div>}
  </div>
}
