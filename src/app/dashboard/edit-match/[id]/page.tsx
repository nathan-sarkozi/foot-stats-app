import { createClient } from '@/utils/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { updateMatch } from './actions'
import SubmitButton from '@/app/dashboard/components/SubmitButton'
import DeleteButton from './DeleteButton'
import Link from 'next/link'
import MatchFields from '@/app/dashboard/components/MatchFields'
import s from '../../match-editor.module.css'
import ui from '@/components/stadium.module.css'
import { matchIdSchema } from '../../match-form'
import ActionForm from '@/components/ActionForm'
import { matchHistoryHref, matchHistoryQuery } from '@/utils/matchNavigation'
import { checkReadError } from '@/utils/readErrors'

interface EditMatchProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
  params: Promise<{
    id: string
  }>
}

export default async function EditMatchPage(props: EditMatchProps) {
  const resolvedParams = await props.params
  const matchId = resolvedParams.id
  const historyQuery = matchHistoryQuery(await props.searchParams)
  const back = matchHistoryHref(historyQuery)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  if (!matchIdSchema.safeParse(matchId).success) {
    return notFound()
  }

  const [matchResponse, statisticsResponse] = await Promise.all([
    supabase
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .eq('player_id', user.id)
      .maybeSingle(),
    supabase
      .from('statistics')
      .select('*')
      .eq('match_id', matchId)
      .eq('player_id', user.id)
      .maybeSingle(),
  ])
  const { data: match, error: matchError } = matchResponse
  const { data: stat, error: statisticsError } = statisticsResponse

  checkReadError(matchError, 'Edit match read failed')
  if (!match) {
    return notFound()
  }

  const heading = <>
    <Link href={back} className={s.back}><span aria-hidden="true">←</span> Mes matchs</Link>
    <header className={s.hero}>
      <div><h1>Modifier le match</h1><p>Face à {match.opponent}</p></div>
    </header>
  </>
  const deletion = <section className={s.deleteZone} aria-labelledby="delete-match-title">
    <div><h2 id="delete-match-title">Supprimer cette rencontre</h2><p>Le match et ses statistiques seront supprimés définitivement.</p></div>
    <DeleteButton matchId={matchId} historyQuery={historyQuery} />
  </section>

  if (statisticsError || !stat) {
    if (statisticsError) console.error('Edit match statistics read failed', { code: statisticsError.code, message: statisticsError.message })
    return <div className={s.page}>
      {heading}
      <div className={s.unavailable}>
        <p role="alert">{statisticsError
          ? 'Impossible de charger les statistiques de ce match. Réessaie avant de le modifier.'
          : 'Les statistiques de ce match sont absentes. La modification est indisponible.'}</p>
        <Link href={back} className={ui.textLink}>Mes matchs</Link>
      </div>
      {deletion}
    </div>
  }

  return <div className={s.page}>
    {heading}
    <ActionForm action={updateMatch} variant="stade" className={s.form}>
      <input type="hidden" name="match_id" value={matchId} />
      <input type="hidden" name="match_history" value={historyQuery} />
      <MatchFields match={match} stat={stat} />
      <div className={s.actions}>
        <div><p>Les champs marqués d’un * sont obligatoires.</p></div>
        <div className={s.actionButtons}><Link href={back} className={s.cancel}>Annuler</Link><SubmitButton defaultLabel="Mettre à jour le match" loadingLabel="Mise à jour..." appearance="stade" /></div>
      </div>
    </ActionForm>
    {deletion}
  </div>
}
