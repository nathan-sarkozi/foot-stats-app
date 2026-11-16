import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { TEAMS, PROJECT_REF, prepareRefresh, validateSnapshot } from '../scripts/lib/rbfa-refresh-core.mjs'
import { atomicUpdateSql, SNAPSHOT_SQL } from '../scripts/lib/rbfa-management.mjs'
import { snapshot, match, rankingResponse, NOW } from './fixtures/rbfa-manual.mjs'

const image='public.ecr.aws/supabase/postgres:17.6.1.113'
const quote=value=>`'${String(value).replaceAll("'","''")}'`
function docker(args,input){return spawnSync('docker',['--host','unix:///var/run/docker.sock',...args],{input,encoding:'utf8',timeout:30_000,maxBuffer:4*1024*1024})}
function ok(args,input){const result=docker(args,input);assert.equal(result.status,0,result.stderr||result.error?.message||result.stdout);return result.stdout.trim()}

test('manual RBFA refresh: actual atomic SQL on disposable PostgreSQL, no external network', {timeout:120_000},async t=>{
  ok(['image','inspect',image,'--format','{{.Id}}'])
  const container=`footstats-rbfa-local-${randomUUID().slice(0,8)}`;let started=false
  const args=['exec','-i',container,'psql','-h','/tmp','-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-U','postgres']
  const sql=text=>ok(args,text), json=text=>JSON.parse(sql(text))
  const current=()=>({snapshot:json(SNAPSHOT_SQL.replace('$1',"ARRAY['368465','368464']"))})
  const reset=()=>{sql('TRUNCATE public.rbfa_cache;');for(const row of [...snapshot().rows,{team_id:'777',upcoming_match:null,rankings:null,updated_at:'2026-01-01T00:00:00Z'}])sql(`INSERT INTO public.rbfa_cache VALUES (${quote(row.team_id)},${quote(JSON.stringify(row.upcoming_match))}::jsonb,${quote(JSON.stringify(row.rankings))}::jsonb,${quote(row.updated_at)}::timestamptz);`)}
  const plan=async()=>prepareRefresh({store:{read:async()=>current().snapshot},now:()=>NOW,fetcher:async(_url,init)=>{
    const body=JSON.parse(init.body),team=TEAMS.find(team=>team.id===body.variables.teamId)
    return Response.json(body.operationName==='GetUpcomingMatch'?{data:{upcomingMatch:match(team)}}:rankingResponse(team))
  }})
  try{
    ok(['run','--detach','--name',container,'--network','none','--read-only','--tmpfs','/tmp:rw,nosuid,size=384m','--shm-size','64m','--user','postgres','--entrypoint','/bin/sh',image,'-c',
      'initdb -D /tmp/rbfa-pg --auth=trust --no-locale -E UTF8 >/tmp/initdb.log && exec postgres -D /tmp/rbfa-pg -c listen_addresses= -c unix_socket_directories=/tmp'])
    started=true
    let ready=false
    for(let i=0;i<100;i++){if(docker(['exec',container,'pg_isready','-h','/tmp','-U','postgres']).status===0){ready=true;break};await delay(100)}
    assert.ok(ready)
    sql(`CREATE TABLE public.rbfa_cache(team_id text PRIMARY KEY,upcoming_match jsonb,rankings jsonb,updated_at timestamptz DEFAULT timezone('utc',now()));
      ALTER TABLE public.rbfa_cache ENABLE ROW LEVEL SECURITY;
      CREATE POLICY read_cache ON public.rbfa_cache FOR SELECT USING(true);
      CREATE TABLE public.sentinel(id int PRIMARY KEY,value text); INSERT INTO public.sentinel VALUES(1,'fictitious personal data must remain unchanged');`)
    await t.test('actual schema matches validation; both rows update, third row and personal sentinel remain untouched',async()=>{
      reset();const p=await plan();assert.equal(p.projectRef,PROJECT_REF);validateSnapshot(p.snapshot);sql(atomicUpdateSql(p))
      const after=current().snapshot
      assert.equal(after.rows.length,2)
      for(const row of after.rows){assert.ok(row.upcoming_match.id.startsWith('new-'));assert.equal(Date.parse(row.updated_at),NOW)}
      assert.equal(sql("SELECT updated_at FROM public.rbfa_cache WHERE team_id='777';"),'2026-01-01 00:00:00+00')
      assert.equal(sql('SELECT value FROM public.sentinel;'),'fictitious personal data must remain unchanged')
    })
    await t.test('concurrent changes to any snapshot field reject the WHOLE update',async()=>{
      for(const field of ['updated_at','rankings','upcoming_match']){
        reset();const p=await plan();sql(field==='updated_at'?"UPDATE public.rbfa_cache SET updated_at='2026-11-16T11:00:00Z' WHERE team_id='368465';":`UPDATE public.rbfa_cache SET ${field}='{"concurrent":true}'::jsonb WHERE team_id='368465';`)
        const before=current();const result=docker(args,atomicUpdateSql(p));assert.notEqual(result.status,0);assert.match(result.stderr,/RBFA_CONCURRENT_CHANGE/);assert.deepEqual(current(),before)
      }
    })
    await t.test('missing row rejects without inserting or changing the other team',async()=>{
      reset();const p=await plan();sql("DELETE FROM public.rbfa_cache WHERE team_id='368464';");const before=current();const result=docker(args,atomicUpdateSql(p));assert.notEqual(result.status,0);assert.match(result.stderr,/RBFA_CACHE_MISSING/);assert.deepEqual(current(),before)
    })
    await t.test('a newly added updated_at trigger is detected before ANY update and is never disabled',async()=>{
      reset();const p=await plan();sql(`CREATE FUNCTION public.touch_rbfa() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.updated_at=now();RETURN NEW;END$$;CREATE TRIGGER touch BEFORE UPDATE ON public.rbfa_cache FOR EACH ROW EXECUTE FUNCTION public.touch_rbfa();`)
      const before=current();const result=docker(args,atomicUpdateSql(p));assert.notEqual(result.status,0);assert.match(result.stderr,/RBFA_SCHEMA_CHANGED/);assert.deepEqual(current(),before)
      sql('DROP TRIGGER touch ON public.rbfa_cache; DROP FUNCTION public.touch_rbfa();')
    })
    await t.test('runtime RLS refusal during UPDATE rolls the complete statement back',async()=>{
      reset();const p=await plan();sql(`CREATE ROLE manual_test;GRANT USAGE ON SCHEMA public TO manual_test;GRANT SELECT,UPDATE ON public.rbfa_cache TO manual_test;CREATE POLICY partial_update ON public.rbfa_cache FOR UPDATE TO manual_test USING(true) WITH CHECK(team_id='368465');`)
      const before=current();const result=docker(args,'SET ROLE manual_test;'+atomicUpdateSql(p));assert.notEqual(result.status,0);assert.match(result.stderr,/row-level security/);assert.deepEqual(current(),before)
      sql('DROP POLICY partial_update ON public.rbfa_cache; DROP OWNED BY manual_test; DROP ROLE manual_test;')
    })
    await t.test('confirmed SQL null absence and no duplicate rows on repeated refresh',async()=>{
      reset();const p=await plan();p.rows[0].upcoming_match=null;sql(atomicUpdateSql(p));assert.equal(sql("SELECT upcoming_match IS NULL FROM public.rbfa_cache WHERE team_id='368465';"),'t')
      const next=await plan();sql(atomicUpdateSql(next));assert.equal(sql('SELECT count(*) FROM public.rbfa_cache;'),'3')
    })
    await t.test('read-only transaction cannot execute the prepared writer',async()=>{
      reset();const p=await plan(),before=current();const result=docker(args,'BEGIN READ ONLY;'+atomicUpdateSql(p)+'COMMIT;');assert.notEqual(result.status,0);assert.match(result.stderr,/read-only transaction/);assert.deepEqual(current(),before)
    })
  }finally{if(started)ok(['rm','-f',container])}
})
