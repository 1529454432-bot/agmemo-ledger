import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {trustedPath,hash,requireThat} from './base.mjs'
import {databaseFile} from './store.mjs'
import {known,lastRejection,rejectionReasons,explain} from './rejections.mjs'
import {report,publicReport,overall,reviewable,quota,noWriteActivity} from './outcomes.mjs'
import {writeDigest,writeRestriction} from './policy.mjs'
import {batchInput,response,binding} from './preflight.mjs'
import {samples,ratingPlan} from './quality.mjs'

// Short-lived coordination across stateless hooks. No prompts, transcripts,
// tool inputs/outputs, paths, user IDs or model names are written here.
const ttl=24*60*60*1000,cap=128
const flags=['started','lookups','injected','previews','saves','rejected','attempts','stops','reminders']
function open(p,readOnly=false,independent=false) {
  const dir=path.dirname(databaseFile(p))
  for (const folder of [path.dirname(dir),dir]) {
    if(!fs.existsSync(folder)){
      if(readOnly)return null
      fs.mkdirSync(folder,{mode:0o700})
    }
    trustedPath(p.base,folder,'directory')
  }
  const file=path.join(dir,independent?'diagnostics.sqlite':'turns.sqlite')
  for(const suffix of ['','-journal','-wal','-shm']){
    if(fs.lstatSync(file+suffix,{throwIfNoEntry:false}))trustedPath(p.base,file+suffix)
  }
  if(readOnly&&!fs.existsSync(file))return null
  const db=new DatabaseSync(file,{timeout:independent?120:800,allowExtension:false,readOnly})
  try {
    if(readOnly){
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY')
      return db
    }
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;')
    db.exec(independent?
      'CREATE TABLE IF NOT EXISTS failures(id TEXT PRIMARY KEY,at INTEGER NOT NULL,client TEXT NOT NULL,stage TEXT NOT NULL,code TEXT NOT NULL,turn TEXT) STRICT':
      'CREATE TABLE IF NOT EXISTS sessions(k TEXT PRIMARY KEY,t INTEGER NOT NULL,v TEXT NOT NULL)')
    return db
  }catch(e){db.close();throw e}
}
function access(p,fn){
  let db
  try {
    db=open(p)
    db.exec('BEGIN IMMEDIATE')
    db.prepare('DELETE FROM sessions WHERE t<?').run(Date.now()-ttl)
    const result=fn(db)
    db.prepare('DELETE FROM sessions WHERE k IN (SELECT k FROM sessions ORDER BY t DESC,rowid DESC LIMIT -1 OFFSET ?)').run(cap)
    db.exec('COMMIT')
    return result
  }catch{return null}finally{db?.close()}
}
// Delegation has no turn token. When the current project has overlapping
// sessions we cannot assume a request came from an unrestricted one.
export function allowsDelegation(p){
  const db=open(p,true)
  if(!db)return true
  try{
    return !db.prepare('SELECT v FROM sessions WHERE t>=?').all(Date.now()-ttl).some(row=>{
      const s=JSON.parse(row.v)
      return !s.ended&&s.privacy?.noExternal
    })
  }finally{db.close()}
}
export function invited(p,actor,ticket,global=false){
  const db=open(p,true)
  if(!db)return false
  try{
    const now=Date.now()
    const proof=hash(ticket)
    for(const row of db.prepare('SELECT v FROM sessions WHERE t>=?').all(now-30*60000)){
      const s=JSON.parse(row.v),entry=s.organizer
      const requested=global&&['pick','all','series'].includes(entry?.request)
      const allowed=requested&&s.restriction==='NO_TASK'||!s.restriction&&!s.readOnly
      if(!s.privacy&&s.client===actor&&entry?.actor===actor&&(global?entry.global===true:entry.ordinary!==false)&&entry.until>now&&
        entry.proof===proof&&s.sig===entry.sig&&!s.ended&&allowed&&!s.choiceIssue&&!s.failed&&!s.held&&!s.outcome?.blocked){
        if(entry.request!=='series')return {request:entry.request}
        if(!entry.cohort?.ids?.length||entry.cohort.category!==p.category)return false
        return {request:entry.request,cohort:entry.cohort}
      }
    }
    return false
  }finally{db.close()}
}
// Replace a spent ticket only after a successful, explicit all-items batch.
// Never extend its lifetime or introduce another source into the snapshot.
export function advanceAssessment(p,actor,ticket,remaining){
  const proof=hash(ticket),now=Date.now()
  return access(p,db=>{
    for(const {k,v} of db.prepare('SELECT k,v FROM sessions WHERE t>=?').all(now-30*60000)){
      const s=JSON.parse(v),entry=s.organizer
      if(entry?.proof!==proof||entry.request!=='series'||entry.actor!==actor||!entry.attempted||
        entry.sig!==s.sig||entry.until<=now||s.ended||s.privacy||s.failed||s.held||s.outcome?.blocked)continue
      const prior=new Set(entry.cohort.ids)
      if(!remaining.length||remaining.length>=prior.size||remaining.some(id=>!prior.has(id)))return
      const next=randomUUID()
      entry.proof=hash(next)
      entry.cohort.ids=remaining
      entry.attempted=false
      db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),k)
      return next
    }
  })
}
const assessmentAllowed=(s,actor)=>!s.privacy&&s.client===actor&&!!s.sig&&!s.ended&&!s.readOnly&&!s.restriction&&
  !s.choiceIssue&&!s.failed&&!s.held&&!s.outcome?.blocked
export function batchOffered(s,now=Date.now()){
  const offer=s.organizer
  return !!(offer?.global&&!offer.request&&!offer.attempted&&offer.actor===s.client&&offer.sig===s.sig&&
    offer.until>now&&assessmentAllowed(s,s.client))
}
// Bind a separate assessment ticket to the exact consumed confirmation.
// It will only work after the matching successful PostToolUse callback.
export function offerSaved(p,actor,turn,version,id){
  if(!turn||!version||!id)return
  const ticket=randomUUID(),now=Date.now()
  return access(p,db=>{
    for(const {k,v} of db.prepare('SELECT k,v FROM sessions WHERE t>=?').all(now-10*60000)){
      const s=JSON.parse(v)
      if(s.outcome?.id!==turn||!assessmentAllowed(s,actor)||!s.pending?.consumed||s.pending.stage!=='confirm')continue
      s.fresh??=[]
      s.fresh=s.fresh.filter(f=>f.until>now).slice(-31)
      s.fresh.push({id,version,proof:hash(ticket),until:now+30*60000})
      db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),k)
      return {ticket,...batchOffered(s,now)?{combine:true}:{}}
    }
  })
}
const savedEntry=(s,f)=>s.outcome?.items.some(item=>item.status==='saved'&&item.version===f.version)
export function savedGrant(p,actor,ticket){
  const db=open(p,true)
  if(!db)return
  try{
    const now=Date.now(),proof=hash(ticket)
    for(const {v} of db.prepare('SELECT v FROM sessions WHERE t>=?').all(now-30*60000)){
      const s=JSON.parse(v)
      if(!s.fresh||!assessmentAllowed(s,actor)||s.pending||s.inspect||s.expected)continue
      const index=s.fresh.findIndex(f=>f.proof===proof&&f.until>now&&savedEntry(s,f))
      if(index!==-1)return s.fresh.slice(0,index+1).filter(f=>f.until>now&&savedEntry(s,f)).map(f=>f.id)
    }
  }finally{db.close()}
}
export function noteAttempt(p,actor,ticket){
  const proof=hash(ticket)
  return access(p,db=>{
    for(const {k,v} of db.prepare('SELECT k,v FROM sessions WHERE t>=?').all(Date.now()-30*60000)){
      const s=JSON.parse(v)
      if(s.client!==actor)continue
      const i=s.fresh?.findIndex(f=>f.proof===proof)??-1
      const fresh=[]
      if(i>=0)for(const f of s.fresh.slice(0,i+1))f.attempted=true
      else if(s.organizer?.proof===proof){
        // An ordinary invitation already includes the entire source queue.
        // Prefer its confirmed arrivals without broadening a save ticket.
        if(batchOffered(s)&&!s.pending&&!s.inspect&&!s.expected)for(const f of s.fresh??[]){
          if(f.attempted||f.until<=Date.now()||!savedEntry(s,f))continue
          fresh.push(f.id)
          f.attempted=true
        }
        s.organizer.attempted=true
      }
      else continue
      db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),k)
      return fresh
    }
  })
}
// At most one reminder. Never replay a failed assessment or a write.
export function remindSaved(s){
  if(!assessmentAllowed(s,s.client)||s.pending||s.inspect||s.expected||s.assessmentReminded)return
  const f=s.fresh?.findLast(f=>!f.attempted&&f.until>Date.now()&&savedEntry(s,f))
  if(!f)return
  const ticket=randomUUID()
  f.proof=hash(ticket)
  s.assessmentReminded=true
  return ticket
}
// The MCP transport has no hook session ID. Match an unambiguous, short-lived
// preflight by project, actor and exact fields. Consume it before entering the
// Markdown writer. No session lookup falls back to "the last active turn".
export function consumeWrite(p,actor,args,observation={}){
  const now=Date.now()
  return access(p,db=>{
    const matches=[]
    for(const row of db.prepare('SELECT k,v FROM sessions WHERE t>=?').all(now-10*60000)){
      const s=JSON.parse(row.v),pending=s.pending
      if(s.client===actor&&(s.inspect?.until>now||s.pending?.until>now||
        s.lastPreAt>=now-10*60000&&s.lastPreAt<=now))observation.pre=true
      if(!s.sig||s.client!==actor||s.ended||s.failed||s.held||s.outcome?.blocked||s.outcome?.category!==p.category)continue
      if(s.outcome.pathRedacted&&p.admission?.paths==='block')continue
      if(batchInput(args)){
        const plan=response(p,s,args,now)
        if(plan)matches.push([row.k,s,plan])
        continue
      }
      if(s.inspect||
        !pending||pending.consumed||!(pending.until>now)||pending.digest!==writeDigest(s.sig,args))continue
      matches.push([row.k,s])
    }
    if(matches.length!==1)return false
    const [key,s,plan]=matches[0]
    observation.turn=s.outcome.id
    if(plan){
      s.inspect.consumed=true
      db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),key)
      return {plan,items:s.inspect.ids,pathRedacted:s.outcome.pathRedacted}
    }
    const admitted=binding(p,s,args)
    if(!admitted||admitted.slot&&admitted.slot.id!==s.activeSlot)return false
    function sourceStop(store,live,code){
      if(!admitted.slot||!['SENSITIVE_RECORD','STALE_PREVIEW'].includes(code))return false
      live.pending.consumed=true
      live.pending.sourceIssue=code
      store.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(live),key)
      const status=code==='SENSITIVE_RECORD'?'blocked':'review'
      return {item:admitted.slot.id,plan:{project:p.id,status,...explain(code,'ref',status),
        ...status==='blocked'?{isolated:true}:{},itemOnly:true}}
    }
    if(admitted.error)return sourceStop(db,s,admitted.error)
    const revision=s.sourceRevision
    if(writeRestriction(p,s,args)||revision!==s.sourceRevision)return sourceStop(db,s,binding(p,s,args)?.error)
    if(quota(p,s,args))return false
    s.pending.consumed=true
    db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),key)
    // The writer re-reads evidence under its own lock. Only the exact
    // consumed call may downgrade a last-moment source change to item-only.
    const recheckSource=()=>access(p,store=>{
      const row=store.prepare('SELECT v FROM sessions WHERE k=?').get(key)
      if(!row)return
      const live=JSON.parse(row.v)
      if(live.ended||live.failed||live.held||live.outcome?.blocked||live.outcome?.id!==s.outcome.id||
         live.activeSlot!==s.activeSlot||!live.pending?.consumed||live.pending.sourceIssue||
         live.pending.call!==s.pending.call||live.pending.digest!==s.pending.digest||!(live.pending.until>Date.now()))return
      const current=binding(p,live,args)
      if(current?.slot?.id===live.activeSlot)return sourceStop(store,live,current.error)?.plan
    })
    return {intent:s.restriction,privacy:s.privacy,fingerprint:revision,binding:admitted.binding,confirmedConvention:admitted.confirmedConvention,pathRedacted:s.outcome.pathRedacted,
      categoryChanged:s.outcome.categoryChanged,
      ...admitted.slot?{recheckSource}:{},
      item:admitted.slot?.id??s.outcome?.items.find(x=>x.status==='unknown'&&x.target===args.target)?.id}
  })
}

// A rejected call is evidence of a failure, never a synthetic hook session.
// Separate file and transaction so a broken turn store cannot hide the error.
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
const validFailure=(client,stage,code)=>['codex','antigravity'].includes(client)&&
  ['preflight','preview','confirm'].includes(stage)&&known(code)
const hookCauses=new Set(['missing_check','missing_turn_id','different_turn','different_input'])
export function recordFailure(p,client,stage,code,turn,hook){
  if(!validFailure(client,stage,code))return null
  if(hook!==undefined&&(!hookCauses.has(hook)||turn))return null
  let db
  try{
    const id=randomUUID(),now=Date.now()
    db=open(p,false,true)
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT INTO failures VALUES(?,?,?,?,?,?)').run(id,now,client,stage,code,uuid(turn)?turn:null)
    db.prepare('DELETE FROM failures WHERE at<? OR at>?').run(now-ttl,now)
    db.prepare('DELETE FROM failures WHERE rowid IN (SELECT rowid FROM failures ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET ?)').run(cap)
    // Older running MCP processes still insert six columns into failures.
    db.exec('CREATE TABLE IF NOT EXISTS hook_details(id TEXT PRIMARY KEY,cause TEXT NOT NULL) STRICT; DELETE FROM hook_details WHERE id NOT IN (SELECT id FROM failures)')
    if(hook)db.prepare('INSERT INTO hook_details VALUES(?,?)').run(id,hook)
    db.exec('COMMIT')
    return id
  }catch{return null}finally{db?.close()}
}
export function recentFailures(p,at=Date.now()){
  let db
  try{
    db=open(p,true,true)
    if(!db)return []
    const details=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hook_details'").get()
    const cause=details?',(SELECT cause FROM hook_details WHERE id=failures.id) AS hook':''
    return db.prepare('SELECT id,at,client,stage,code,turn'+cause+' FROM failures WHERE at BETWEEN ? AND ? ORDER BY at DESC,rowid DESC LIMIT ?')
      .all(at-ttl,at,cap).filter(r=>uuid(r.id)&&Number.isSafeInteger(r.at)&&validFailure(r.client,r.stage,r.code)&&
        (r.turn===null||uuid(r.turn))&&(r.hook==null||hookCauses.has(r.hook)&&r.turn===null))
      .map(({hook,...r})=>hook?{...r,hook}:r)
  }catch{return null}finally{db?.close()}
}

// Only turn-local, bounded evidence. A user prompt is not a write check.
export function callbacks(p,client,at=Date.now()){
  let db
  try{
    const out={last:null,pre:null,post:null,preDenied:false}
    db=open(p,true)
    if(!db)return out
    for(const {t,v} of db.prepare('SELECT t,v FROM sessions WHERE t BETWEEN ? AND ? ORDER BY t DESC,rowid DESC LIMIT ?').all(at-ttl,at,cap)){
      const s=JSON.parse(v)
      if(s.client!==client)continue
      out.last=t
      for(const [key,value] of [['pre',s.lastPreAt],['post',s.lastPostAt]]){
        if(Number.isSafeInteger(value)&&value>=at-ttl&&value<=at)out[key]=value
      }
      out.preDenied=!!out.pre&&s.preDenied===true
      break
    }
    return out
  }catch{return null}finally{db?.close()}
}

function* reports(db,at){
  for(const row of db.prepare('SELECT k,v FROM sessions WHERE t>=? ORDER BY t DESC,rowid DESC LIMIT ?').all(at-ttl,cap)){
    const state=JSON.parse(row.v)
    for(const current of [state.outcome,...(state.past??[]).slice(0,12)]){
      const safe=publicReport(current===state.outcome?report(state):current)
      if(safe&&safe.at>=at-ttl&&safe.at<=at)yield {safe,state,current,key:row.k}
    }
  }
}
// Only the current turn has a baseline for its counters. A past report
// without a Stop event is not evidence that its task is still running.
function reportActivity(s,current,row){
  if(row.activity||current!==s.outcome||row.status!=='unknown'||!noWriteActivity(s))return
  if(s.ended===false&&!current.unknown)return 'open'
  // Older versions had no Interrupt marker. Stop increments a session-wide
  // counter even on error, so only infer interruption if no Stop was seen.
  if(row.client==='codex'&&row.closed&&current.unknown===true&&!s.task&&!s.stops)return 'interrupted'
}
export function recentReports(p,at=Date.now()){
  const db=open(p,true)
  if(!db)return []
  try{return [...reports(db,at)].map(({safe,state,current})=>{
    const activity=reportActivity(state,current,safe)
    return {...safe,...activity?{activity}:{},samples:samples(safe,state.feedback)}
  }).sort((a,b)=>b.at-a.at)}
  finally{db.close()}
}

export function rateReport(p,request,confirm){
  const db=open(p,!confirm)
  requireThat(db,'找不到近期回执')
  try{
    if(confirm)db.exec('BEGIN IMMEDIATE')
    for(const {state,safe,key} of reports(db,Date.now())){
      if(request.id!==safe.id&&!safe.items.some(x=>x.id===request.id))continue
      const result=ratingPlan(p,state,safe,request,confirm)
      if(confirm){
        db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(state),key)
        db.exec('COMMIT')
      }
      return result
    }
    throw Error('回执已过期或不属于本项目')
  }finally{db.close()}
}

// Each ID is looked up afresh under the turn lock. Never accept a client-
// supplied status, target or project. Updating an old turn does not reset TTL.
export function resolveReport(p,rowId,id,fn){
  const db=open(p)
  try{
    db.exec('BEGIN IMMEDIATE')
    for(const {safe,state,current,key} of reports(db,Date.now())){
      if(safe.id!==rowId)continue
      const item=safe.items.find(x=>x.id===id)
      requireThat(reviewable(safe,item),'这条线索已处理或不可复核')
      const result=fn(safe,item)
      if(result.status==='saved'){
        const original=current.items.find(x=>x.id===id)
        original.status=result.version?'saved':'skipped'
        original.reason='manual'
        if(result.scopeChoice)original.scopeChoice=result.scopeChoice
        if(result.version)original.version=result.version
        if(current!==state.outcome)current.status=overall(current.items)
        db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(state),key)
      }
      db.exec('COMMIT')
      return result
    }
    return null
  }finally{db.close()}
}
export function update(p,conversation,fn,inspect=false) {
  if(typeof conversation!=='string'||!conversation||conversation.length>220)return null
  const key=hash(p.id+'\0'+conversation).slice(0,32)
  return access(p,db=>{
    const row=db.prepare('SELECT v FROM sessions WHERE k=?').get(key)
    if(inspect)return row?fn(JSON.parse(row.v)):null
    const state=row?JSON.parse(row.v):{}
    let discard=false
    const result=fn(state,()=>{discard=true})
    // A stray tool event must neither create a session nor refresh the
    // active turn's timestamp (also used for most-recent-session selection).
    if(discard)return result
    db.prepare('INSERT OR REPLACE INTO sessions(k,t,v) VALUES(?,?,?)').run(key,Date.now(),JSON.stringify(state))
    return result
  })
}
// Compare a fresh IDE reply with the precise reference actually injected for
// that session. Do not expose session keys, question fingerprints or notes.
export function verifyTurn(p,sid,query,reply,expectedIds) {
  return update(p,'antigravity:'+sid,s=>({
    startMatched:!!s.startCode&&reply.includes('AM-START-'+s.startCode),
    recallMatched:!!s.recallCode&&reply.includes('AM-RECALL-'+s.recallCode),
    sourceMatched:!!s.sources?.some(id=>expectedIds.includes(id)),
    sameInput:s.sig===hash(sid+'\0'+query).slice(0,24),
    stopped:!!s.ended&&s.stops>0,
    attemptedWrites:s.attempts??0
  }),true)
}
export function bump(s,key) {
  if(flags.includes(key))s[key]=1+(s[key]??0)
}
// Aggregate counts are intentionally bounded by lifetime and number of sessions.
// They are diagnostics, not an audit log. The database can be discarded at will.
export function diagnostics(p) {
  const failures=recentFailures(p)
  const errors=failures?.filter(f=>!f.hook)
  const mcpFailureReasons={}
  for(const {code} of errors??[])mcpFailureReasons[code]=(mcpFailureReasons[code]??0)+1
  const report=access(p,db=>{
    const all=db.prepare('SELECT v FROM sessions').all().map(r=>JSON.parse(r.v))
    const counters=Object.fromEntries(flags.map(k=>[k,all.reduce((sum,row)=>sum+(Number(row[k])||0),0)]))
    return {sessions:all.length,...counters,rejectionReasons:rejectionReasons(all)}
  })
  return {project:p.id,windowHours:24,...(report??{unavailable:true}),mcpFailures:errors?.length??null,mcpFailureReasons,
    hookFailures:failures?failures.length-errors.length:null}
}

// For a human testing a new, single-question session. Read only the most
// recently touched session. Never return identifiers, input hashes or text.
export function receipt(p){
  const empty={project:p.id,status:'no_recent_session'}
  const db=open(p,true)
  if(!db)return empty
  try{
    const row=db.prepare('SELECT t,v FROM sessions WHERE t>=? ORDER BY t DESC,rowid DESC LIMIT 1').get(Date.now()-ttl)
    if(!row)return empty
    const s=JSON.parse(row.v)
    const marker=(tag,value)=>typeof value==='string'&&/^[a-f0-9]{10}$/.test(value)?'AM-'+tag+'-'+value:null
    const count=key=>Number.isSafeInteger(s[key])&&s[key]>0?s[key]:0
    const delta=key=>Math.max(0,count(key)-(Number.isSafeInteger(s.startCounts?.[key])?s.startCounts[key]:0))
    const difference=delta('attempts')-delta('previews')-delta('saves')-delta('rejected')-Number(!!s.held)-(s.reviewCount??0)+Number(!!s.inspect)
    const currentTurn=s.startCounts?{recordAttempts:delta('attempts'),previews:delta('previews'),saves:delta('saves'),
      rejected:delta('rejected'),unreported:Math.max(0,difference)}:null
    let resultNotice=s.inspect?{code:'RESULT_UNREPORTED',reason:'未收到预检回执。请先核对客户端，不要重复提交。'}:s.held?{code:'REVIEW_REQUIRED',reason:'已收到风险复核回执，证据仍待核实，未写入。'}:currentTurn?.unreported?{
      code:'RESULT_UNREPORTED',reason:'写回检查已放行，尚未收到匹配的工具结果。请核对客户端审批和执行进度，目前无法判断是否已取消或完成。'
    }:null
    if(!resultNotice&&s.client==='codex'&&s.ended&&currentTurn&&!currentTurn.rejected&&!currentTurn.saves){
      if(currentTurn.previews)resultNotice={code:'PREVIEW_ONLY',reason:'本轮只收到预览，未收到已保存的回执。'}
      else if(s.reminded)resultNotice={code:'NO_ATTEMPT',reason:'收尾提醒后未观察到写回调用。可能没有可核实的新内容，或工具不可用。'}
    }
    return {project:p.id,client:s.client==='codex'?'codex':'antigravity',status:'latest_session',currentTurn,resultNotice,outcome:report(s),updatedAt:new Date(row.t).toISOString(),
      start:marker('START',s.startCode),lastRecall:marker('RECALL',s.recallCode),lookups:count('lookups'),
      injections:count('injected'),recordAttempts:count('attempts'),previews:count('previews'),
      saves:count('saves'),rejected:count('rejected'),stopped:s.ended===true,lastRejection:lastRejection(s,Date.now()-ttl)}
  }finally{db.close()}
}
