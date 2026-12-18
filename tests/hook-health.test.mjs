import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {pair,result,rootCause} from './batch-client.mjs'
import {init,req,fixture,client} from './helpers.mjs'
import {codexConfig} from '../lib/setup.mjs'
import {protocol,call} from '../lib/protocol.mjs'
import {databaseFile} from '../lib/store.mjs'
import {recentFailures,recordFailure,diagnostics,receipt} from '../lib/turns.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {hookHealth} from '../lib/hook-health.mjs'
import {readNotes} from '../lib/notes.mjs'

const dbFile=(p,name)=>path.join(path.dirname(databaseFile(p)),name+'.sqlite')
const lookup=async(p,actor,diagnosticId)=>JSON.parse(await call(p,'memory_status',diagnosticId?{diagnosticId}:{},actor,
  (id='',view)=>'/'+view+'#:'+id))

for(const actor of ['codex','antigravity'])test(actor+' mismatched hooks get an independent precise link without modifying any turn',async t=>{
  const {a,b,start,hook,before}=pair(t,actor)
  const args={candidates:[result]}
  const reason=r=>r.reason??r.hookSpecificOutput.permissionDecisionReason
  const unbound=reason(actor==='codex'?before(args):hook('PreToolUse',{
    lastUserInput:'请检查图表。',toolCall:{name:'mcp_agent_memory_alpha_memory_record',args}}))
  assert.match(unbound,/AM_TURN_MISSING/)
  assert.equal(diagnostics(a).sessions,0)
  start()
  const previous=receipt(a)
  const rejected=reason(hook('PreToolUse',actor==='codex'?
    {turn_id:'prior-private-turn',tool_name:'mcp__agent_memory__memory_record',tool_input:args}:
    {lastUserInput:'请检查另一份表格的时间范围。',toolCall:{name:'mcp_agent_memory_alpha_memory_record',args}}))
  assert.match(rejected,/AM_TURN_MISMATCH/)
  const id=/"diagnosticId":"([a-f0-9-]{36})"/.exec(rejected)?.[1]
  assert.ok(id,rejected)
  assert.deepEqual(receipt(a),previous)
  const w=writebackStatus(a)
  const target=w.recent.find(r=>r.id===id)
  assert.equal(target.help.code,'TURN_MISMATCH')
  assert.equal(target.hook,actor==='codex'?'different_turn':'different_input')
  assert.equal(target.refusalStage,'preflight')
  assert.deepEqual([w.pending,w.mcpFailures,w.hookFailures,target.items],[0,0,2,[]])
  assert.deepEqual(diagnostics(a).mcpFailureReasons,{})
  assert.equal(recentFailures(a).find(r=>r.id===id).turn,null)
  assert.equal(w.recent.find(r=>r.id===previous.outcome.id).failures,undefined)
  const bytes=fs.readFileSync(dbFile(a,'diagnostics'))
  for(const value of [result.title,result.summary,'prior-private-turn','另一份表格',a.root])assert.equal(bytes.includes(value),false)
  recordFailure(a,actor,'confirm','STALE_PREVIEW')
  const focused=await lookup(a,actor,id)
  assert.ok(focused.diagnosticsLink.endsWith(':'+id+')'))
  assert.equal(focused.writeback.hookFailures,2)
  assert.ok((await lookup(a,actor)).diagnosticsLink.endsWith(':)'))
  for(const missing of [await lookup(b,actor,id),await lookup(a,actor==='codex'?'antigravity':'codex',id)]){
    assert.equal(missing.diagnosticsLink,undefined)
    assert.ok(missing.diagnosticUnavailable)
  }
  assert.deepEqual(before(args),{})
})

test('absent Codex turn ID, blocked diagnostics storage and matched refusals stay distinct',async t=>{
  const {a,start,hook,before}=pair(t,'codex')
  start()
  const event={turn_id:null,tool_name:'mcp__agent_memory__memory_record',tool_input:{...result,confirm:'placeholder'}}
  const deny=()=>hook('PreToolUse',event).hookSpecificOutput.permissionDecisionReason
  const message=deny()
  const [f]=recentFailures(a)
  assert.deepEqual([f.hook,f.stage],['missing_turn_id','confirm'])
  assert.ok(message.includes(f.id))
  const db=new DatabaseSync(dbFile(a,'diagnostics'))
  try{
    db.exec('BEGIN IMMEDIATE')
    const failure=deny()
    assert.match(failure,/AM_TURN_MISMATCH/)
    assert.match(failure,/未能保存本次诊断回执/)
    assert.ok(!failure.includes(f.id))
  }finally{db.close()}
  start('只读检查。')
  const blocked=before({candidates:[result]}).hookSpecificOutput.permissionDecisionReason
  const id=receipt(a).outcome.id
  assert.ok(blocked.includes(id),blocked)
  assert.ok((await lookup(a,'codex',id)).diagnosticsLink.endsWith(':'+id+')'))
})

function loaded(p){
  const {hooks}=codexConfig(p).hooks
  return Object.entries(hooks).flatMap(([name,rules])=>rules.map(x=>({
    source:'project',sourcePath:path.join(p.root,'.codex','hooks.json'),
    eventName:name[0].toLowerCase()+name.slice(1),matcher:x.matcher??null,
    command:x.hooks[0].command,enabled:true,trustStatus:'trusted'
  })))
}

for(const actor of ['codex','antigravity'])test(actor+' denial without hooks is visible without inventing a turn, note or draft',async t=>{
  const {a,b,send}=pair(t,actor)
  const notes=readNotes(a)
  const res=send({candidates:[result]})
  const info=res.structuredContent
  assert.equal(info.code,'HOOK_NOT_OBSERVED')
  assert.equal(info.receiptStored,true)
  assert.equal(info.retry,false)
  assert.ok(res.content[0].text.includes(info.diagnosticsLink))
  assert.equal(info.reviewLink,undefined)
  const {recent,pending,mcpFailures,insights,quality}=writebackStatus(a)
  assert.equal(recent.length,1)
  const [row]=recent
  assert.ok(info.diagnosticsLink.includes('/diagnostics#'))
  assert.ok(info.diagnosticsLink.endsWith(':'+row.id+')'))
  assert.deepEqual([row.client,row.help.code,row.refusalStage,row.items],[actor,info.code,'preflight',[]])
  assert.deepEqual([mcpFailures,pending,insights.turns,quality.falseBlock.eligible],[1,0,0,0])
  assert.equal(receipt(a).status,'no_recent_session')
  assert.equal(diagnostics(a).sessions,0)
  assert.deepEqual(diagnostics(a).mcpFailureReasons,{HOOK_NOT_OBSERVED:1})
  assert.equal(writebackStatus(b).recent.length,0)
  assert.deepEqual(readNotes(a),notes)
  const bytes=fs.readFileSync(dbFile(a,'diagnostics'))
  for(const field of [result.title,result.summary,result.source,result.ref,a.root])assert.equal(bytes.includes(field),false)
  const rpc=protocol(a,actor,a.root)
  for(const message of init)await rpc(message)
  const status=JSON.parse((await rpc(req(2,'tools/call',{name:'memory_status'}))).result.content[0].text)
  assert.equal(status.writeback.mcpFailures,1)
  assert.match(status.diagnosticsLink,/\/diagnostics#/)
  assert.equal(status.reviewLink,undefined)
})

test('a stale admission is distinct from no hook and a correlated failure appears once',t=>{
  const {a,start,before,send}=pair(t,'codex')
  start()
  before({candidates:[result]})
  const reply=send({candidates:[rootCause]})
  assert.equal(reply.structuredContent.code,'CANDIDATE_STALE')
  const current=writebackStatus(a).recent.find(r=>!r.layer)
  const id=recordFailure(a,'codex','preview','STALE_PREVIEW',current.id)
  const w=writebackStatus(a)
  assert.equal(w.mcpFailures,2)
  assert.equal(w.recent.length,2)
  assert.deepEqual(w.recent.find(r=>r.id===current.id).failures.map(f=>f.id),[id])
})

test('diagnostics reject arbitrary text, expire, cap and stay available when the turn database is damaged',async t=>{
  const {a,send}=pair(t,'codex')
  assert.equal(recordFailure(a,'codex','private','HOOK_ERROR'),null)
  assert.equal(recordFailure(a,'codex','confirm','private'),null)
  assert.equal(recordFailure(a,'private','confirm','HOOK_ERROR'),null)
  assert.equal(fs.existsSync(dbFile(a,'diagnostics')),false)
  const first=recordFailure(a,'codex','confirm','HOOK_ERROR')
  for(let n=0;n<128;n++)assert.ok(recordFailure(a,'codex','preview','BAD_ARGUMENTS'))
  const rows=recentFailures(a)
  assert.equal(rows.length,128)
  assert.ok(rows.every(r=>r.id!==first))
  assert.deepEqual(recentFailures(a,Date.now()+86400001),[])
  fs.writeFileSync(dbFile(a,'turns'),'invalid')
  const item=send({candidates:[result]}).structuredContent
  assert.equal(item.code,'STATE_UNAVAILABLE')
  assert.ok(item.receiptStored)
  const state=await (await client(t,a)).send()
  assert.ok(state.writeback.turnsUnavailable)
  assert.equal(state.writeback.recent[0].help.code,'STATE_UNAVAILABLE')
})

test('busy diagnostics never turn a denial into a success or a retry',t=>{
  const {a,send}=pair(t,'codex')
  recordFailure(a,'codex','preflight','HOOK_ERROR')
  const db=new DatabaseSync(dbFile(a,'diagnostics'))
  let r
  try{
    db.exec('BEGIN IMMEDIATE')
    r=send({candidates:[result]})
  }finally{db.close()}
  assert.equal(r.isError,true)
  const {code,receiptStored,retry,diagnosticsLink}=r.structuredContent
  assert.deepEqual([code,receiptStored,retry],['HOOK_NOT_OBSERVED',false,false])
  assert.match(r.content[0].text,/无法保存本次诊断/)
  assert.match(diagnosticsLink,/\/diagnostics#[a-f0-9]{48}:\)$/)
})

test('Codex health checks the exact hook list, handles mixed states and never grants trust',async t=>{
  const {a,b}=pair(t,'codex')
  const hooks=loaded(a),source=hooks[0].sourcePath
  const old=fs.readFileSync(source)
  assert.equal((await hookHealth(b,()=>assert.fail())).state,'missing')
  const check=async(arr,state)=>{
    const view=await hookHealth(a,async()=>arr)
    assert.equal(view.state,state)
    assert.ok(!JSON.stringify(view).includes(a.root))
    assert.ok(!JSON.stringify(view).includes('hooks.mjs'))
    return view
  }
  await check(null,'unknown')
  await check([],'unloaded')
  for(const change of [{source:'user'},{sourcePath:path.join(b.root,'.codex/hooks.json')},{command:'other'},{matcher:'other'},{eventName:'other'}])
    await check([{...hooks[0],...change},...hooks.slice(1)],'unloaded')
  await check([{...hooks[0],enabled:false},...hooks.slice(1)],'disabled')
  await check([{...hooks[0],trustStatus:null},...hooks.slice(1)],'unknown')
  const untrusted=await check(hooks.map(h=>({...h,trustStatus:'untrusted'})),'untrusted')
  assert.deepEqual([untrusted.expected,untrusted.configured,untrusted.loaded,untrusted.untrusted,untrusted.trusted],[7,7,7,7,0])
  assert.match(untrusted.message,/\/hooks/)
  const good=await check([...hooks,{...hooks[0],source:'user'}],'waiting')
  assert.equal(good.trusted,7)
  assert.deepEqual(fs.readFileSync(source),old)
  const cfg=JSON.parse(old)
  cfg.hooks.PreToolUse[0].hooks[0].enabled=false
  fs.writeFileSync(source,JSON.stringify(cfg))
  await check(hooks,'disabled')
  fs.writeFileSync(source,old)
  fs.appendFileSync(path.join(a.root,'.codex/config.toml'),'\n[other]\nactive = true\n')
  await check(hooks,'waiting')
  fs.writeFileSync(path.join(a.root,'.codex/config.toml'),'[other]\n')
  await check(hooks,'changed')
})

test('Codex health distinguishes actual callbacks, partial handoff, and a separate new session',async t=>{
  const {a,start,before,after,send}=pair(t,'codex')
  const health=async()=>(await hookHealth(a,loaded)).state
  start()
  assert.equal(await health(),'active')
  const args={candidates:[result]}
  before(args)
  assert.equal(await health(),'partial')
  const res=send(args)
  after(args,'attempt',res)
  assert.equal(await health(),'observed')
  start(undefined,'fresh')
  assert.equal(await health(),'active')
  start('只读，禁止写入。','restricted')
  assert.match(JSON.stringify(before(args)),/permissionDecision.*deny/)
  assert.equal(await health(),'denied')
  assert.deepEqual(recentFailures(a),[])
})

test('diagnostic launch is bound to a local view and never authorizes a health probe or manager action',async t=>{
  const {a}=fixture(t)
  const opened=[]
  const server=await reviewLauncher(a,url=>opened.push(url))
  t.after(server.close)
  const id=recordFailure(a,'codex','preflight','BAD_ARGUMENTS')
  const {origin,hash}=new URL(server.link(id,'diagnostics'))
  const key=hash.slice(1).split(':')[0]
  const headers={origin,authorization:'Bearer '+key,'content-type':'application/json'}
  assert.equal((await fetch(origin+'/diagnostics')).status,200)
  for(const op of ['health','state'])assert.equal((await fetch(origin+'/api/'+op,{headers})).status,403)
  const open=view=>fetch(origin+'/api/open',{method:'POST',headers,body:JSON.stringify({view,id})})
  assert.equal((await open('../other')).status,400)
  assert.throws(()=>server.link(id,'other'))
  assert.deepEqual(await (await open('diagnostics')).json(),{opened:true})
  const [manager,view,focus]=new URL(opened[0]).hash.slice(1).split(':')
  assert.deepEqual([view,focus],['diagnostics',id])
  assert.notEqual(key,manager)
  const health=await fetch(origin+'/api/health',{headers:{authorization:'Bearer '+manager}})
  assert.equal((await health.json()).state,'missing')
})
