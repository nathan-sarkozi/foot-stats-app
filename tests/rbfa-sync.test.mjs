import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { mkdtempSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { prepareRefresh, runRefresh, TEAMS, PROJECT_REF, OPERATIONS, selectRankings, validateSnapshot, boundedJson } from '../scripts/lib/rbfa-refresh-core.mjs'
import { createManagementStore, atomicUpdateSql, SNAPSHOT_SQL } from '../scripts/lib/rbfa-management.mjs'
import { readConfiguration, main, hiddenToken } from '../scripts/rbfa-refresh.mjs'
import { NOW, match, table, snapshot, rankingResponse } from './fixtures/rbfa-manual.mjs'

function harness(options = {}) {
  let state = snapshot(), writes = 0
  const calls = []
  const fetcher = async (url, init) => {
    assert.equal(url, 'https://www.rbfa.be/graphql')
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error')
    assert.equal(Object.keys(init.headers).some(key => /cookie|authorization|proxy/i.test(key)), false)
    assert.ok(init.signal instanceof AbortSignal)
    const body = JSON.parse(init.body), team = TEAMS.find(team => team.id === body.variables.teamId)
    const op = Object.values(OPERATIONS).find(op => op.operationName === body.operationName)
    assert.equal(body.extensions.persistedQuery.sha256Hash, op.hash); assert.equal(body.variables.language,'fr')
    calls.push({ teamId: team.id, operation: op.operationName })
    const data = options.respond?.(team, op.operationName, init)
    if (data !== undefined) return await data
    return Response.json(op.operationName === 'GetUpcomingMatch' ? { data: { upcomingMatch: match(team) } } : rankingResponse(team, options.current !== false))
  }
  const store = { async read() { return structuredClone(state) }, async apply(plan) {
    writes++; if (options.conflict) { state.rows[0].updated_at='2026-11-16T11:00:00Z'; throw Error('conflict') }
    assert.ok(isDeepStrictEqual(state,plan.snapshot)); state = { schema: state.schema, rows: structuredClone(plan.rows) }
  } }
  return { store, fetcher, calls, writes: () => writes, state: () => structuredClone(state),
    run: (overrides = {}) => runRefresh({ store, fetcher, now: () => NOW, confirm: async () => true, ...overrides }),
  }
}

test('two teams, both resources, four sequential POSTs and one verified atomic batch', async () => {
  const f=harness(), before=f.state(), result=await f.run()
  assert.equal(result.status,'updated'); assert.equal(f.calls.length,4); assert.equal(f.writes(),1)
  assert.equal(f.state().rows.length,2)
  for (const [i, row] of f.state().rows.entries()) {
    assert.notEqual(row.upcoming_match.id,before.rows[i].upcoming_match.id)
    assert.equal(row.rankings.series.id,TEAMS[i].preferredSeries)
    assert.equal(row.rankings.teams[0].points,3); assert.equal(row.rankings.teams[0].clubRegistrationNumber,'FAKE')
    assert.equal(Date.parse(row.updated_at),NOW); assert.equal(row.upcoming_match.startTime,'2026-11-21T16:00:00')
  }
})
test('previously past cache can be replaced by a valid fresh fixture, but not by another past response', async () => {
  const f=harness({ respond:(team,op)=>op==='GetUpcomingMatch'?Response.json({data:{upcomingMatch:match(team,{startTime:'2026-11-14T15:00:00'})}}):undefined })
  const before=f.state(); await assert.rejects(f.run(),{code:'STALE_MATCH'});assert.deepEqual(f.state(),before);assert.equal(f.calls.length,1);assert.equal(f.writes(),0)
})
test('explicit absence of upcoming match stores SQL-null candidate, not an unavailable/error state', async () => {
  const f=harness({respond:(_team,op)=>op==='GetUpcomingMatch'?Response.json({data:{upcomingMatch:null}}):undefined})
  await f.run();assert.ok(f.state().rows.every(row=>row.upcoming_match===null));assert.equal(f.writes(),1)
})
test('missing second-round rankings use identified first-round history, never first-round points as second-round points', async () => {
  const f=harness({current:false});const result=await f.run()
  for(const [i,row] of f.state().rows.entries()) {assert.equal(row.rankings.series.id,TEAMS[i].historicalSeries);assert.equal(row.rankings.requestedSeries.id,TEAMS[i].preferredSeries);assert.equal(row.rankings.teams[0].points,10)}
  assert.ok(result.plan.summary.every(row=>!row.currentRankingAvailable))
})
test('ranking order cannot override an explicit second-round identity', () => {
  const team=TEAMS[0], response=rankingResponse(team);response.data.teamSeriesAndRankings.rankings.reverse()
  assert.equal(selectRankings(response,team,table(team)).series.id,team.preferredSeries)
})
test('an empty ranking response is distinguished from failure; existing history is preserved without false freshness', async () => {
  const f=harness({respond:(team,op)=>{if(op==='GetUpcomingMatch')return;const data=rankingResponse(team);data.data.teamSeriesAndRankings.rankings=[];return Response.json(data)}})
  const before=f.state();await assert.rejects(f.run(),{code:'RANKINGS_ABSENT'});assert.deepEqual(f.state(),before);assert.equal(f.writes(),0)
  const empty=rankingResponse(TEAMS[0]);empty.data.teamSeriesAndRankings.rankings=[]
  assert.equal(selectRankings(empty,TEAMS[0],null),null)
})
for(const [name,body] of [
  ['GraphQL errors despite HTTP 200',{errors:[{extensions:{code:'PERSISTED_QUERY_NOT_FOUND'}}],data:{upcomingMatch:null}}],
  ['missing data',{data:{}}],['partial match',{data:{upcomingMatch:{startTime:'2026-11-21T16:00:00'}}}],
])test(name+' stops before writes and before further requests',async()=>{
  const f=harness({respond:()=>Response.json(body)}),before=f.state();await assert.rejects(f.run());assert.equal(f.calls.length,1);assert.equal(f.writes(),0);assert.deepEqual(f.state(),before)
})
test('second-team failure cancels the whole write batch, even after first-team success', async () => {
  const f=harness({respond:(team)=>team.id===TEAMS[1].id?Response.json({errors:[{}]}):undefined}),before=f.state()
  await assert.rejects(f.run());assert.equal(f.calls.length,3);assert.equal(f.writes(),0);assert.deepEqual(f.state(),before)
})
test('partial/wrong/duplicate general tables and changed series cannot overwrite valid cache', () => {
  const team=TEAMS[0]
  for(const change of [
    root=>{delete root.rankings[1].rankings[0].teams[0].points},
    root=>{root.rankings[1].rankings[0].teams[0].teamId='other'},
    root=>{root.rankings[1].rankings[0].teams.push(root.rankings[1].rankings[0].teams[0])},
    root=>{root.series.pop()},
    root=>{root.rankings.push(root.rankings[0])},
  ]){const response=rankingResponse(team);change(response.data.teamSeriesAndRankings);assert.throws(()=>selectRankings(response,team,table(team)))}
})
test('metadata carry-over requires matching club and team, never overwrites an explicit returned value', () => {
  const team=TEAMS[0], previous=table(team,{clubRegistrationNumber:'old'})
  const response=rankingResponse(team);response.data.teamSeriesAndRankings.rankings[1].rankings[0].teams[0].clubId='456'
  assert.equal(selectRankings(response,team,previous).teams[0].clubRegistrationNumber,undefined)
  response.data.teamSeriesAndRankings.rankings[1].rankings[0].teams[0].clubRegistrationNumber=null
  assert.equal(selectRankings(response,team,previous).teams[0].clubRegistrationNumber,null)
})
test('timeouts bound the request AND JSON body without retries', async () => {
  for(const fetcher of [()=>new Promise(()=>{}),async()=>({ok:true,json:()=>new Promise(()=>{})})]){
    let calls=0;await assert.rejects(boundedJson(()=>{calls++;return fetcher()},'https://www.rbfa.be/graphql',{},10),{code:'TIMEOUT'});assert.equal(calls,1)
  }
})
test('HTTP errors and redirect failures stay sanitized and never retry', async () => {
  for(const fetcher of [async()=>new Response('secret',{status:503}),async()=>{throw Error('secret-token')}])await assert.rejects(boundedJson(fetcher,'https://www.rbfa.be/graphql',{}),error=>!error.message.includes('secret'))
})
test('dry-run performs fresh reads and four fresh POSTs, without confirmation or writer', async () => {
  const f=harness();let confirmations=0
  await f.run({dryRun:true,confirm:()=>{confirmations++;throw Error('never')}})
  assert.equal(f.writes(),0);assert.equal(f.calls.length,4);assert.equal(confirmations,0)
})
test('refused confirmation and detected concurrent state never cause an additional write', async () => {
  const f=harness();assert.equal((await f.run({confirm:async()=>false})).status,'cancelled');assert.equal(f.writes(),0)
  const conflict=harness({conflict:true});await assert.rejects(conflict.run());assert.equal(conflict.writes(),1)
})
test('re-execution keeps data identical and only renews the legitimate full-check timestamp; no duplicates', async () => {
  const f=harness();await f.run();const before=f.state();await f.run({now:()=>NOW+60_000});const after=f.state()
  assert.equal(after.rows.length,2)
  for(let i=0;i<2;i++){assert.deepEqual(after.rows[i].upcoming_match,before.rows[i].upcoming_match);assert.deepEqual(after.rows[i].rankings,before.rows[i].rankings);assert.equal(Date.parse(after.rows[i].updated_at),NOW+60_000)}
})
test('missing cache, invalid schema, RLS off, triggers, rules and inbound FKs abort before fetching', async () => {
  for(const change of [s=>s.rows.pop(),s=>s.rows.push(s.rows[0]),s=>s.schema.rls=false,s=>s.schema.generated=true,s=>s.schema.triggers.push('touch_updated_at'),s=>s.schema.rules.push('rule'),s=>s.schema.foreignKeys.push('fk')]){
    const s=snapshot();change(s);assert.throws(()=>validateSnapshot(s))
    await assert.rejects(prepareRefresh({store:{read:async()=>s},fetcher:()=>assert.fail('no RBFA')}))
  }
})
test('wrong/missing credentials fail before ANY management request', async () => {
  let calls=0;const fetcher=()=>{calls++;throw Error('never')}
  await assert.rejects(createManagementStore({token:'fake',projectRef:'other',dryRun:true,fetcher}),{code:'WRONG_PROJECT'})
  await assert.rejects(createManagementStore({token:'',dryRun:true,fetcher}),{code:'NO_CREDENTIALS'});assert.equal(calls,0)
})
test('management project is explicitly verified and dry-run has only a read-only capability', async () => {
  const calls=[];const fetcher=async(url,init)=>{calls.push({url,init});return Response.json(url.endsWith('/read-only')?[{snapshot:snapshot()}]:{id:PROJECT_REF})}
  const store=await createManagementStore({token:'sbp_SYNTHETIC',dryRun:true,fetcher});assert.equal('apply' in store,false)
  await store.read(TEAMS);assert.equal(calls.length,2);assert.ok(calls[1].url.endsWith('/database/query/read-only'));assert.equal(JSON.parse(calls[1].init.body).query,SNAPSHOT_SQL)
  await assert.rejects(createManagementStore({token:'sbp_SYNTHETIC',dryRun:true,fetcher:async()=>Response.json({id:'other'})}),{code:'WRONG_PROJECT'})
})
test('uncertain database write is never retried', async () => {
  const plan=await prepareRefresh({store:harness().store,fetcher:harness().fetcher,now:()=>NOW});let writes=0
  const store=await createManagementStore({token:'sbp_SYNTHETIC',dryRun:false,fetcher:async(url)=>{if(url.endsWith('/database/query')){writes++;throw Error('private transport')};return Response.json({id:PROJECT_REF})}})
  assert.equal((await store.apply(plan)).transport,'response-lost');assert.equal(writes,1)
  const sql=atomicUpdateSql(plan);assert.match(sql,/FOR UPDATE/);assert.match(sql,/RBFA_CONCURRENT_CHANGE/);assert.match(sql,/GET DIAGNOSTICS/);assert.doesNotMatch(sql,/INSERT INTO|DELETE FROM|CREATE FUNCTION|GRANT|ALTER TABLE/)
})

test('management HTTP outcomes are classified by independent read, with no retry', async () => {
  for (const scenario of [
    { name:'JSON', response:()=>Response.json([],{status:201}), state:'new', outcome:'updated', transport:'success-json' },
    { name:'empty', response:()=>new Response(null,{status:201}), state:'new', outcome:'updated', transport:'success-empty' },
    { name:'unexpected JSON', response:()=>Response.json({unexpected:true},{status:201}), state:'new', outcome:'updated', transport:'success-unexpected' },
    { name:'malformed JSON', response:()=>new Response('not-json',{status:201}), state:'old', code:'WRITE_NOT_APPLIED', transport:'success-unexpected' },
    { name:'response lost after commit', response:()=>{throw Error('private')}, state:'new', outcome:'updated', transport:'response-lost' },
    { name:'HTTP failure before commit', response:()=>new Response('private',{status:403}), state:'old', code:'WRITE_NOT_APPLIED', transport:'http-error' },
    { name:'timeout before response', response:()=>new Promise(()=>{}), state:'old', code:'WRITE_NOT_APPLIED', transport:'response-lost' },
    { name:'concurrent modification', response:()=>new Response('private',{status:409}), state:'conflict', code:'WRITE_CONFLICT', transport:'http-error' },
    { name:'one inconsistent row', response:()=>Response.json([],{status:201}), state:'partial', code:'WRITE_CONFLICT', transport:'success-json' },
    { name:'committed but reread unavailable', response:()=>Response.json([],{status:201}), state:'unavailable', code:'WRITE_UNCERTAIN', transport:'success-json' },
  ]) {
    let writes=0, reads=0, prepared
    const f=harness()
    const fetcher=async(url,init)=>{
      if (url==='https://www.rbfa.be/graphql') return f.fetcher(url,init)
      if (url.endsWith('/database/query/read-only')) {
        reads++
        if(reads===1)return Response.json([{snapshot:snapshot()}])
        if(scenario.state==='unavailable')throw Error('private')
        const value=snapshot()
        if(['new','partial'].includes(scenario.state))value.rows=structuredClone(prepared.rows)
        if(scenario.state==='partial')value.rows[0]=structuredClone(prepared.snapshot.rows[0])
        if(scenario.state==='conflict')value.rows[0].updated_at='2026-11-16T11:00:00Z'
        return Response.json([{snapshot:value}])
      }
      if(url.endsWith('/database/query')){writes++;return scenario.response()}
      return Response.json({id:PROJECT_REF})
    }
    const store=await createManagementStore({token:'sbp_SYNTHETIC',dryRun:false,fetcher,writeTimeout:10})
    const apply=store.apply
    const tracked={read:store.read,apply:async plan=>{prepared=plan;return apply(plan)}}
    const pending=runRefresh({store:tracked,fetcher,now:()=>NOW,confirm:async()=>true})
    if(scenario.code) await assert.rejects(pending,error=>{
      assert.equal(error.code,scenario.code,scenario.name)
      assert.equal(error.diagnostic.transport,scenario.transport)
      assert.doesNotMatch(error.message,/Aucune donnée modifiée|private/)
      if(scenario.code==='WRITE_UNCERTAIN')assert.match(error.message,/peut-être été actualisées/)
      return true
    })
    else {const result=await pending;assert.equal(result.status,scenario.outcome,scenario.name);assert.equal(result.diagnostic.transport,scenario.transport)}
    assert.equal(writes,1,scenario.name);assert.equal(reads,2,scenario.name)
  }
})
test('private configuration rejects unsafe permissions, wrong project and symbolic links', async t => {
  const dir=mkdtempSync(join(tmpdir(),'rbfa-config-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'config.json')
  assert.deepEqual(await readConfiguration(path),{projectRef:PROJECT_REF})
  writeFileSync(path,JSON.stringify({projectRef:PROJECT_REF,accessToken:'sbp_SYNTHETIC'}),{mode:0o600});assert.equal((await readConfiguration(path)).projectRef,PROJECT_REF)
  chmodSync(path,0o644);await assert.rejects(readConfiguration(path),{code:'PRIVATE_CONFIG'});chmodSync(path,0o600)
  const link=join(dir,'link');symlinkSync(path,link);await assert.rejects(readConfiguration(link),{code:'PRIVATE_CONFIG'})
  writeFileSync(path,JSON.stringify({projectRef:'other'}));await assert.rejects(readConfiguration(path),{code:'WRONG_PROJECT'})
})
test('invalid CLI arguments fail before configuration/network or confirmation', async () => {
  for(const args of [['--unknown'],['--report'],['--report','--dry-run'],['--configure','--dry-run'],['--report','/outside/report.json']])await assert.rejects(main(args))
})


test('masked credential input never echoes the token and restores terminal state on success/cancel', async () => {
  for (const cancel of [false,true]) {
    const input=new EventEmitter();input.isTTY=true;input.isRaw=false;input.setRawMode=value=>{input.isRaw=value};input.resume=()=>{};input.pause=()=>{}
    let output='';const pending=hiddenToken(input,{write:value=>{output+=value}})
    input.emit('data',Buffer.from(cancel?'\u0003':'sbp_SYNTHETIC_PRIVATE_TOKEN\r'))
    if(cancel)await assert.rejects(pending,{code:'CANCELLED'});else assert.equal(await pending,'sbp_SYNTHETIC_PRIVATE_TOKEN')
    assert.equal(input.isRaw,false);assert.doesNotMatch(output,/SYNTHETIC_PRIVATE_TOKEN/);assert.equal(input.listenerCount('data'),0)
  }
})
