import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {trustedPath,hash,requireThat} from './base.mjs'
import {databaseFile} from './store.mjs'
import {lastRejection,rejectionReasons} from './rejections.mjs'
import {report,publicReport,overall,reviewable,quota} from './outcomes.mjs'
import {writeDigest,writeRestriction} from './policy.mjs'
import {batchInput,response,binding} from './preflight.mjs'
import {samples,ratingPlan} from './quality.mjs'

// Short-lived coordination across stateless hooks. No prompts, transcripts,
// tool inputs/outputs, paths, user IDs or model names are written here.
const ttl=24*60*60*1000,cap=128
const flags=['started','lookups','injected','previews','saves','rejected','attempts','stops','reminders']
function open(p,readOnly=false) {
  const dir=path.dirname(databaseFile(p))
  for (const folder of [path.dirname(dir),dir]) {
    if(!fs.existsSync(folder)){
      if(readOnly)return null
      fs.mkdirSync(folder,{mode:0o700})
    }
    trustedPath(p.base,folder,'directory')
  }
  const file=path.join(dir,'turns.sqlite')
  for(const suffix of ['','-journal','-wal','-shm']){
    if(fs.lstatSync(file+suffix,{throwIfNoEntry:false}))trustedPath(p.base,file+suffix)
  }
  if(readOnly&&!fs.existsSync(file))return null
  const db=new DatabaseSync(file,{timeout:800,allowExtension:false,readOnly})
  try {
    if(readOnly){
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY')
      return db
    }
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;'+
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
export function invited(p,actor,ticket){
  const db=open(p,true)
  if(!db)return false
  try{
    const now=Date.now()
    const proof=hash(ticket)
    return db.prepare('SELECT v FROM sessions WHERE t>=?').all(now-30*60000).some(row=>{
      const s=JSON.parse(row.v),entry=s.organizer
      return entry?.actor===actor&&entry.until>now&&entry.proof===proof&&s.sig===entry.sig&&!s.ended&&
        !s.restriction&&!s.readOnly&&!s.choiceIssue&&!s.failed
    })
  }finally{db.close()}
}
// The MCP transport has no hook session ID. Match an unambiguous, short-lived
// preflight by project, actor and exact fields. Consume it before entering the
// Markdown writer. No session lookup falls back to "the last active turn".
export function consumeWrite(p,actor,args){
  const now=Date.now()
  return access(p,db=>{
    const matches=[]
    for(const row of db.prepare('SELECT k,v FROM sessions WHERE t>=?').all(now-10*60000)){
      const s=JSON.parse(row.v),pending=s.pending
      if(!s.sig||s.client!==actor||s.ended||s.failed||s.held||s.outcome?.blocked||s.outcome?.category!==p.category)continue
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
    if(plan){
      s.inspect.consumed=true
      db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),key)
      return {plan}
    }
    const admitted=binding(p,s,args)
    if(!admitted||admitted.error||admitted.slot&&admitted.slot.id!==s.activeSlot)return false
    const revision=s.sourceRevision
    if(writeRestriction(p,s,args)||quota(p,s,args)||revision!==s.sourceRevision)return false
    s.pending.consumed=true
    db.prepare('UPDATE sessions SET v=? WHERE k=?').run(JSON.stringify(s),key)
    return {intent:s.restriction,fingerprint:revision,binding:admitted.binding,confirmedConvention:admitted.confirmedConvention}
  })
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
export function recentReports(p,at=Date.now()){
  const db=open(p,true)
  if(!db)return []
  try{return [...reports(db,at)].map(({safe,state})=>({...safe,samples:samples(safe,state.feedback)})).sort((a,b)=>b.at-a.at)}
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
    const result=fn(state)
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
  const report=access(p,db=>{
    const all=db.prepare('SELECT v FROM sessions').all().map(r=>JSON.parse(r.v))
    const counters=Object.fromEntries(flags.map(k=>[k,all.reduce((sum,row)=>sum+(Number(row[k])||0),0)]))
    return {sessions:all.length,...counters,rejectionReasons:rejectionReasons(all)}
  })
  return {project:p.id,windowHours:24,...(report??{unavailable:true})}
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
