import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import Navbar from '@/app/dashboard/components/Navbar'
import { checkReadError, resourceIdSchema } from '@/utils/readErrors'
import s from './profile.module.css'
import NavigationProvider from '@/app/dashboard/components/NavigationProvider'
import { getCurrentSeason } from '@/utils/playerStats'
import navigation from '@/app/dashboard/components/navigation.module.css'

export default async function ProfileLayout(props: { children: React.ReactNode, params: Promise<{ userId: string }> }) {
  const targetUserId = (await props.params).userId
  if (!resourceIdSchema.safeParse(targetUserId).success) return notFound()
  const supabase = await createClient()

  const { data: { user: authUser } } = await supabase.auth.getUser()
  
  let visitorInitials: string | null = null
  let visitorAvatarUrl: string | null = null
  let visitorName: string | null = null

  if (authUser) {
    const { data: visitorProfile, error: visitorProfileError } = await supabase.from('profiles').select('display_name, avatar_url').eq('id', authUser.id).maybeSingle()
    checkReadError(visitorProfileError, 'Lecture du profil visiteur')
    if (visitorProfile?.display_name) {
      visitorInitials = visitorProfile.display_name.substring(0, 2).toUpperCase()
      visitorAvatarUrl = visitorProfile.avatar_url
      visitorName = visitorProfile.display_name
    }
  }

  return <NavigationProvider currentYear={getCurrentSeason().startYear}><div className={`${s.shell} ${authUser ? navigation.withMobileNavigation : ''}`}>
    <Navbar userId={authUser?.id ?? null} initials={visitorInitials} avatarUrl={visitorAvatarUrl} displayName={visitorName} />
    <main className={s.main}>
      <Link href="/dashboard/community" className={s.back}><span aria-hidden="true">←</span> Retour à la communauté</Link>
      {props.children}
      <footer className={s.footer}><strong>footstats<span>.</span></strong><span>PROFIL DU JOUEUR</span></footer>
    </main>
  </div></NavigationProvider>
}
