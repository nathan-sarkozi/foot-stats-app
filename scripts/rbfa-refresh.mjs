#!/usr/bin/env node
// PC-only entry point. Never imports Next.js, dotenv, application Auth or the cron.
import { open, lstat, writeFile, mkdir, rename, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { randomUUID } from 'node:crypto'
import { PROJECT_REF, RefreshError, runRefresh } from './lib/rbfa-refresh-core.mjs'
import { createManagementStore } from './lib/rbfa-management.mjs'

export const CONFIG_PATH = fileURLToPath(new URL('../.env.rbfa-refresh.local.json', import.meta.url))
export async function readConfiguration(path = CONFIG_PATH) {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.mode & 0o077 || stat.uid !== process.getuid?.()) throw new RefreshError('PRIVATE_CONFIG', 'La configuration doit être un fichier privé appartenant à ton compte (chmod 600).')
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try { const config = JSON.parse(await handle.readFile('utf8')); if (config.projectRef !== PROJECT_REF) throw new RefreshError('WRONG_PROJECT', 'Mauvais projet dans la configuration locale.'); return config } finally { await handle.close() }
  } catch (error) {
    if (error.code === 'ENOENT') return { projectRef: PROJECT_REF }
    if (error instanceof RefreshError) throw error
    throw new RefreshError('PRIVATE_CONFIG', 'Configuration locale illisible.')
  }
}
export function hiddenToken(input = process.stdin, output = process.stdout) {
  if (!input.isTTY || !input.setRawMode) throw new RefreshError('NO_CREDENTIALS', 'Saisie masquée impossible. Lance la commande dans un terminal interactif, ou configure le fichier privé.')
  output.write('Jeton personnel Supabase (saisie masquée, pas une clé service_role) : ')
  return new Promise((resolve, reject) => {
    let value = ''; const wasRaw = input.isRaw
    const finish = () => { input.off('data', onData); input.setRawMode(wasRaw); input.pause(); output.write('\n') }
    const onData = chunk => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') { finish(); resolve(value); return }
        if (char === '\u0003' || char === '\u0004') { finish(); reject(new RefreshError('CANCELLED', 'Annulé.')); return }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else if (char >= ' ') value += char
      }
    }
    input.setRawMode(true); input.resume(); input.on('data', onData)
  })
}
export function printSummary(summary) {
  for (const row of summary) {
    console.log(`\n${row.label} (${row.teamId})`)
    console.log(row.match ? `  Rencontre : ${row.match.home} — ${row.match.away}\n  Horaire RBFA brut : ${row.match.startTime ?? 'non renseigné'}${row.match.timezoneUnconfirmed ? ' · fuseau non confirmé' : ''}\n  Série : ${row.match.series ?? 'non renseignée'}` : '  Aucun prochain match : absence confirmée par RBFA.')
    console.log(row.rankingSeries ? `  Classement : ${row.rankingSeries.name} (${row.rankingSeries.id})${row.currentRankingAvailable ? '' : ' · HISTORIQUE ; classement du deuxième tour indisponible'}` : '  Aucun classement disponible.')
    console.log(`  Contenu : rencontre ${row.matchChanged ? 'modifiée' : 'inchangée'}, classement ${row.rankingChanged ? 'modifié' : 'inchangé'}. Fraîcheur renouvelée seulement après validation des deux équipes.`)
  }
}
export async function main(args = process.argv.slice(2)) {
  if (process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy') || /--use-env-proxy/.test(process.env.NODE_OPTIONS ?? '')) throw new RefreshError('PROXY_ENABLED', 'Désactive le proxy automatique Node pour cette commande directe RBFA.')
  if (process.env.VERCEL || process.env.CI || process.env.NODE_ENV === 'production') throw new RefreshError('LOCAL_ONLY', 'Commande réservée au terminal local, jamais à Vercel/CI.')
  const flags = new Set(); let report = null
  for (let index=0;index<args.length;index++) {
    const arg = args[index]
    if (!['--dry-run','--configure','--report'].includes(arg) || flags.has(arg)) throw new RefreshError('ARGUMENTS', 'Options : --dry-run, --configure, --report CHEMIN (rapport sans secrets).')
    flags.add(arg)
    if (arg === '--report') {
      const value = args[++index]
      if (!value || value.startsWith('--') || !resolve(value).startsWith('/tmp/')) throw new RefreshError('REPORT_PATH', 'Indique un fichier de rapport dans /tmp, hors du dépôt.')
      report = resolve(value)
    }
  }
  const dryRun = flags.has('--dry-run'), configure = flags.has('--configure')
  if (configure && flags.size !== 1) throw new RefreshError('ARGUMENTS', '--configure doit être utilisé seul.')
  const config = await readConfiguration()
  const token = configure ? await hiddenToken() : config.accessToken || await hiddenToken()
  if (typeof token !== 'string' || !token.startsWith('sbp_') || /\s/.test(token)) throw new RefreshError('NO_CREDENTIALS', 'Utilise un jeton personnel Supabase, pas une clé anon/service_role.')
  if (configure) {
    const temporary = `${CONFIG_PATH}.tmp-${randomUUID()}`
    const handle = await open(temporary, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify({ projectRef: PROJECT_REF, accessToken: token }, null, 2)+'\n'); await handle.close(); await rename(temporary, CONFIG_PATH)
    } finally { await handle.close().catch(() => {}); await unlink(temporary).catch(() => {}) }
    console.log('Configuration privée enregistrée hors suivi Git. Tu peux lancer npm run rbfa:refresh -- --dry-run.')
    return
  }
  const store = await createManagementStore({ token, projectRef: config.projectRef, dryRun })
  console.log(`Projet confirmé : ${PROJECT_REF}. ${dryRun ? 'LECTURE SEULE, aucune écriture possible.' : 'Aucune écriture avant confirmation.'}`)
  let shown = false
  let result
  try {
    result = await runRefresh({ store, dryRun, confirm: async summary => {
      printSummary(summary); shown = true
      if (!process.stdin.isTTY) throw new RefreshError('CONFIRMATION_REQUIRED', 'Confirmation interactive requise ; aucune écriture.')
      const terminal = createInterface({ input: process.stdin, output: process.stdout })
      try { return (await terminal.question('\nActualiser uniquement ces deux caches ? Tape ACTUALISER : ')).trim() === 'ACTUALISER' } finally { terminal.close() }
    } })
  } catch (error) {
    if (error instanceof RefreshError && error.diagnostic) {
      console.error(`Diagnostic sans secret : ${JSON.stringify(error.diagnostic)}`)
      if (report) {
        try {
          await mkdir(dirname(report), { recursive: true, mode: 0o700 })
          await writeFile(report, JSON.stringify({ projectRef: PROJECT_REF, diagnostic: error.diagnostic }, null, 2), { mode: 0o600, flag: 'wx' })
          console.error('Diagnostic sans secret enregistré.')
        } catch { console.error('Diagnostic non enregistré : conserver le résumé affiché ci-dessus.') }
      }
    }
    throw error
  }
  if (!shown) printSummary(result.plan.summary)
  console.log(result.status === 'updated' ? '\nDeux caches actualisés et relus. Aucune donnée joueur modifiée.' : result.status === 'dry-run' ? '\nSimulation terminée : quatre POST RBFA, aucune écriture Supabase.' : '\nConfirmation refusée : aucune écriture.')
  if (report) {
    const target = report
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, JSON.stringify({ status: result.status, projectRef: PROJECT_REF, summary: result.plan.summary }, null, 2), { mode: 0o600, flag: 'wx' })
    console.log('Rapport sans secrets enregistré.')
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error instanceof RefreshError ? `[${error.code}] ${error.message}` : 'Échec local inattendu. Aucun secret ni détail technique brut affiché.'); process.exitCode = 1 })
}
