import { addMatch } from './actions'
import SubmitButton from '@/app/dashboard/components/SubmitButton'
import MatchFields from '@/app/dashboard/components/MatchFields'
import Link from 'next/link'
import { matchHistoryHref, matchHistoryQuery } from '@/utils/matchNavigation'
import ActionForm from '@/components/ActionForm'
import s from '../match-editor.module.css'

export default async function AddMatchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const historyQuery = matchHistoryQuery(await searchParams)
  const back = matchHistoryHref(historyQuery)
  return <div className={s.page}>
    <Link href={back} className={s.back}><span aria-hidden="true">←</span> Mes matchs</Link>
    <header className={s.hero}>
      <div><h1>Ajouter un match</h1></div>
    </header>
    <ActionForm action={addMatch} variant="stade" className={s.form}>
      <input type="hidden" name="match_history" value={historyQuery} />
      <MatchFields />
      <div className={s.actions}>
        <div><p>Les champs marqués d’un * sont obligatoires.</p></div>
        <div className={s.actionButtons}><Link href={back} className={s.cancel}>Annuler</Link><SubmitButton defaultLabel="Enregistrer le match" loadingLabel="Enregistrement..." appearance="stade" /></div>
      </div>
    </ActionForm>

  </div>
}
