import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {trustedPath,hash} from './base.mjs'
import {databaseFile} from './store.mjs'
import {lastRejection,rejectionReasons} from './rejections.mjs'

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
export function update(p,conversation,fn,inspect=false) {
  if(typeof conversation!=='string'||!conversation||conversation.length>200)return null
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
  return update(p,sid,s=>({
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
    const difference=delta('attempts')-delta('previews')-delta('saves')-delta('rejected')
    const currentTurn=s.startCounts?{recordAttempts:delta('attempts'),previews:delta('previews'),saves:delta('saves'),
      rejected:delta('rejected'),unreported:Math.max(0,difference)}:null
    const resultNotice=currentTurn?.unreported?{
      code:'RESULT_UNREPORTED',reason:'写回检查已放行，尚未收到匹配的工具结果。请核对客户端审批和执行进度，目前无法判断是否已取消或完成。'
    }:null
    return {project:p.id,status:'latest_session',currentTurn,resultNotice,updatedAt:new Date(row.t).toISOString(),
      start:marker('START',s.startCode),lastRecall:marker('RECALL',s.recallCode),lookups:count('lookups'),
      injections:count('injected'),recordAttempts:count('attempts'),previews:count('previews'),
      saves:count('saves'),rejected:count('rejected'),stopped:s.ended===true,lastRejection:lastRejection(s,Date.now()-ttl)}
  }finally{db.close()}
}
