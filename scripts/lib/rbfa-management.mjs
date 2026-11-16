import { boundedJson, PROJECT_REF, RefreshError, validateSnapshot, TEAMS } from './rbfa-refresh-core.mjs'

// Same catalog expression before reads and under the write lock. No user tables
// other than rbfa_cache are queried. Unexpected triggers/rules/FKs stop the run.
export const CACHE_SCHEMA_SQL = `(
 SELECT jsonb_build_object(
  'kind',c.relkind::text,'partition',c.relispartition,'rls',c.relrowsecurity,
  'inherits',EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
  'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull) ORDER BY a.attnum)
    FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'primaryKey',COALESCE((SELECT jsonb_agg(a.attname ORDER BY k.ord) FROM pg_catalog.pg_constraint p
    CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY k(num,ord)
    JOIN pg_catalog.pg_attribute a ON a.attrelid=p.conrelid AND a.attnum=k.num WHERE p.conrelid=c.oid AND p.contype='p'),'[]'::jsonb),
  'triggers',COALESCE((SELECT jsonb_agg(t.tgname ORDER BY t.tgname) FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid=c.oid AND NOT t.tgisinternal AND t.tgenabled<>'D'),'[]'::jsonb),
  'rules',COALESCE((SELECT jsonb_agg(r.rulename ORDER BY r.rulename) FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid AND r.ev_enabled<>'D'),'[]'::jsonb),
  'foreignKeys',COALESCE((SELECT jsonb_agg(p.conname ORDER BY p.conname) FROM pg_catalog.pg_constraint p WHERE p.contype='f' AND (p.conrelid=c.oid OR p.confrelid=c.oid)),'[]'::jsonb),
  'constraints',COALESCE((SELECT jsonb_agg(jsonb_build_object('name',p.conname,'type',p.contype::text) ORDER BY p.conname) FROM pg_catalog.pg_constraint p WHERE p.conrelid=c.oid),'[]'::jsonb),
  'generated',EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND (a.attgenerated<>'' OR a.attidentity<>''))
 ) FROM pg_catalog.pg_class c WHERE c.oid='public.rbfa_cache'::regclass
)`
export const SNAPSHOT_SQL = `SELECT jsonb_build_object('schema',${CACHE_SCHEMA_SQL},'rows',COALESCE((
 SELECT jsonb_agg(jsonb_build_object('team_id',r.team_id,'upcoming_match',r.upcoming_match,'rankings',r.rankings,'updated_at',r.updated_at) ORDER BY r.team_id)
 FROM public.rbfa_cache r WHERE r.team_id=ANY($1::text[])
),'[]'::jsonb)) AS snapshot;`

export function atomicUpdateSql(plan) {
  validateSnapshot(plan.snapshot)
  if (plan.projectRef !== PROJECT_REF || plan.rows.length !== TEAMS.length
    || plan.rows.some(row => !TEAMS.some(team => team.id === row.team_id) || !Number.isFinite(Date.parse(row.updated_at)))
    || new Set(plan.rows.map(row => row.team_id)).size !== TEAMS.length) throw new RefreshError('INVALID_PLAN', 'Plan de mise à jour invalide.')
  // Encoding is not encryption: this payload contains public sports cache data,
  // never the token. Base64 avoids any SQL interpolation of names/quotes/JSON.
  const encoded = Buffer.from(JSON.stringify({ before: plan.snapshot, rows: plan.rows }), 'utf8').toString('base64')
  return `DO $footstats_refresh$
DECLARE
 payload CONSTANT jsonb := pg_catalog.convert_from(pg_catalog.decode('${encoded}','base64'),'UTF8')::jsonb;
 expected jsonb; actual record; changed integer;
BEGIN
 PERFORM pg_catalog.set_config('search_path','pg_catalog,pg_temp',true);
 PERFORM pg_catalog.set_config('lock_timeout','5s',true);
 IF pg_catalog.current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'RBFA_UNSAFE_SESSION'; END IF;
 LOCK TABLE ONLY public.rbfa_cache IN ROW EXCLUSIVE MODE;
 IF ${CACHE_SCHEMA_SQL} IS DISTINCT FROM payload->'before'->'schema' THEN RAISE EXCEPTION 'RBFA_SCHEMA_CHANGED'; END IF;
 PERFORM r.team_id FROM ONLY public.rbfa_cache r
  WHERE r.team_id IN (SELECT x->>'team_id' FROM pg_catalog.jsonb_array_elements(payload->'before'->'rows') x)
  ORDER BY r.team_id FOR UPDATE;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>${TEAMS.length} THEN RAISE EXCEPTION 'RBFA_CACHE_MISSING'; END IF;
 FOR expected IN SELECT x FROM pg_catalog.jsonb_array_elements(payload->'before'->'rows') x LOOP
  SELECT * INTO STRICT actual FROM ONLY public.rbfa_cache WHERE team_id=expected->>'team_id';
  IF actual.upcoming_match IS DISTINCT FROM NULLIF(expected->'upcoming_match','null'::jsonb)
   OR actual.rankings IS DISTINCT FROM NULLIF(expected->'rankings','null'::jsonb)
   OR actual.updated_at IS DISTINCT FROM (expected->>'updated_at')::timestamptz THEN RAISE EXCEPTION 'RBFA_CONCURRENT_CHANGE'; END IF;
 END LOOP;
 UPDATE ONLY public.rbfa_cache r SET upcoming_match=n.upcoming_match,rankings=n.rankings,updated_at=n.updated_at
 FROM pg_catalog.jsonb_to_recordset(payload->'rows') AS n(team_id text,upcoming_match jsonb,rankings jsonb,updated_at timestamptz)
 WHERE r.team_id=n.team_id;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>${TEAMS.length} THEN RAISE EXCEPTION 'RBFA_UPDATE_COUNT'; END IF;
 FOR expected IN SELECT x FROM pg_catalog.jsonb_array_elements(payload->'rows') x LOOP
  SELECT * INTO STRICT actual FROM ONLY public.rbfa_cache WHERE team_id=expected->>'team_id';
  IF actual.upcoming_match IS DISTINCT FROM NULLIF(expected->'upcoming_match','null'::jsonb)
   OR actual.rankings IS DISTINCT FROM NULLIF(expected->'rankings','null'::jsonb)
   OR actual.updated_at IS DISTINCT FROM (expected->>'updated_at')::timestamptz THEN RAISE EXCEPTION 'RBFA_VERIFY_FAILED'; END IF;
 END LOOP;
END;
$footstats_refresh$;`
}

export async function createManagementStore({ token, projectRef = PROJECT_REF, dryRun, fetcher = fetch, writeTimeout = 30_000 }) {
  if (projectRef !== PROJECT_REF) throw new RefreshError('WRONG_PROJECT', 'Projet Supabase différent du projet autorisé.')
  if (typeof token !== 'string' || !token.trim() || /\s/.test(token)) throw new RefreshError('NO_CREDENTIALS', 'Jeton Supabase personnel absent ou invalide ; ne pas utiliser une clé anon/service_role.')
  const base = `https://api.supabase.com/v1/projects/${PROJECT_REF}`
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const project = await boundedJson(fetcher, base, { method: 'GET', headers }, 15_000)
  if (!project || project.id !== PROJECT_REF) throw new RefreshError('WRONG_PROJECT', 'L’API ne confirme pas le projet Supabase attendu.')
  const read = async teams => {
    if (teams.length !== TEAMS.length || teams.some(team => !TEAMS.some(allowed => allowed.id === team.id))) throw new RefreshError('INVALID_PLAN', 'Périmètre d’équipes invalide.')
    const result = await boundedJson(fetcher, `${base}/database/query/read-only`, {
      method: 'POST', headers, body: JSON.stringify({ query: SNAPSHOT_SQL, parameters: [teams.map(team => team.id)] }),
    }, 15_000)
    if (!Array.isArray(result) || result.length !== 1 || !result[0].snapshot) throw new RefreshError('INVALID_SNAPSHOT', 'Format de lecture Supabase inattendu.')
    validateSnapshot(result[0].snapshot, teams)
    return result[0].snapshot
  }
  // The dry-run capability has NO apply method and never uses the write endpoint.
  if (dryRun) return Object.freeze({ read })
  return Object.freeze({ read, async apply(plan) {
    const query = atomicUpdateSql(plan)
    const controller = new AbortController()
    let timer
    try {
      return await Promise.race([
        (async () => {
          const response = await fetcher(`${base}/database/query`, {
            method: 'POST', headers, body: JSON.stringify({ query, read_only: false }),
            signal: controller.signal, redirect: 'error', cache: 'no-store',
          })
          if (!response.ok) return { transport: 'http-error', httpStatus: response.status }
          const body = await response.text()
          if (!body.trim()) return { transport: 'success-empty', httpStatus: response.status }
          try {
            const parsed = JSON.parse(body)
            return { transport: Array.isArray(parsed) ? 'success-json' : 'success-unexpected', httpStatus: response.status }
          } catch { return { transport: 'success-unexpected', httpStatus: response.status } }
        })(),
        new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, writeTimeout) }),
      ])
    } catch {
      return { transport: 'response-lost' }
    } finally { clearTimeout(timer) }
  } })
}
