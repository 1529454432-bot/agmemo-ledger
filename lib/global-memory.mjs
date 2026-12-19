import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {hash,projects,requireThat,safeText,trustedPath} from './base.mjs'
import {clean,exactText} from './claims.mjs'
import {withRegistry} from './setup.mjs'
import {evaluateProject,verifyProposal,publicSummary} from './global-eval.mjs'
import {screenProject,verifyScreen} from './global-screen.mjs'
import {assessOne,contract,partId,rejected,similarEntry,similarReason} from './global-rating.mjs'
import {describeQueue,requestPriority,plannedBatch,arrival,settled} from './assessment-queue.mjs'
import {skillContext} from './skills.mjs'
import {codexBinary,runCodex} from './assessment-runner.mjs'
import {registered} from './ledger.mjs'
import {advice,selected,permits,destinations,dynamic,checkPolicy,identity,matchesPin,pinsFor} from './shared-scope.mjs'
import {decorate,stageDraft,previewDraft,migrate,rememberAction} from './shared-migration.mjs'
import {queryPlan,tokens} from './tokens.mjs'
import {evolvedPreferences} from './preference-evolution.mjs'

const kinds={preference:'偏好',standard:'规范',experience:'经验',skill:'技能用法'}
const digest=(...values)=>hash(JSON.stringify(values))
const validId=value=>typeof value==='string'&&/^[0-9a-f]{32}$/u.test(value)
const changed='候选、授权或依据已变化，请刷新后核对。'
const has=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const parse=JSON.parse

// Only safe projections, scores, reason codes and opaque proof references
// persist here. Reconstruct source excerpts in memory for the local hub.
function access(base,write,run){
  const dir=path.join(base,'.private')
  if(!has(dir)){
    if(!write)return run(null)
    fs.mkdirSync(dir,{mode:0o700})
  }
  trustedPath(base,'.private','directory')
  const file=path.join(dir,'global-memory.sqlite')
  if(!write&&!has(file))return run(null)
  for(const suffix of ['','-journal','-wal','-shm'])if(has(file+suffix))trustedPath(dir,file+suffix)
  const db=new DatabaseSync(file,{readOnly:!write,allowExtension:false,timeout:600})
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON')
    if(write)db.exec(
      'CREATE TABLE IF NOT EXISTS published(id TEXT PRIMARY KEY,origin TEXT NOT NULL,enabled INTEGER NOT NULL,content TEXT NOT NULL,history TEXT NOT NULL) STRICT;'+
      'CREATE TABLE IF NOT EXISTS audience(id TEXT REFERENCES published(id),project TEXT,binding TEXT NOT NULL,PRIMARY KEY(project,id)) STRICT;'+
      'CREATE TABLE IF NOT EXISTS ignored(id TEXT PRIMARY KEY) STRICT;'+
      'CREATE TABLE IF NOT EXISTS assessments(id TEXT PRIMARY KEY,binding TEXT NOT NULL,data TEXT NOT NULL) STRICT;'+
      'CREATE TABLE IF NOT EXISTS preferences(k TEXT PRIMARY KEY,v TEXT NOT NULL) STRICT;'+
      'CREATE TABLE IF NOT EXISTS excluded(id TEXT PRIMARY KEY) STRICT;'+
      'CREATE TABLE IF NOT EXISTS holds(id TEXT PRIMARY KEY,source TEXT NOT NULL,proof TEXT NOT NULL) STRICT;'+
      'CREATE TABLE IF NOT EXISTS leases(binding TEXT PRIMARY KEY,actor TEXT,ticket TEXT,token TEXT,ids TEXT,expires INTEGER) STRICT;'+
      'CREATE TABLE IF NOT EXISTS used(ticket TEXT PRIMARY KEY,expires INTEGER) STRICT;'+
      'CREATE TABLE IF NOT EXISTS revision(n INTEGER PRIMARY KEY CHECK(n=1),epoch TEXT NOT NULL) STRICT')
    db.exec(write?'BEGIN IMMEDIATE':'PRAGMA query_only=ON; BEGIN')
    const result=run(db)
    db.exec('COMMIT')
    return result
  }finally{db.close()}
}

function projectList(base,describe){
  const bindings=new Map(),byId=new Map()
  const rows=projects(base,{allowEmpty:true}).map(p=>{
    const {id,label,status}=describe(p)
    const binding=status==='ready'?identity(p):null
    bindings.set(id,binding)
    byId.set(id,p)
    return {id,label,category:p.category,status:binding?'ready':status==='ready'?'incomplete':status}
  })
  return {rows,bindings,byId}
}
const candidateId=(binding,proposal)=>digest(binding,proposal.key,proposal.proof).slice(0,32)
function textFields({kind,title,summary}){
  requireThat(typeof kind==='string'&&Object.hasOwn(kinds,kind),'请选择记忆类别')
  title=clean(title,2,64)
  summary=clean(summary,12,420)
  requireThat(publicSummary(title,summary),'请移除本机引用、项目私有信息或指令，只保留可独立复用的摘要。')
  return {kind,title,summary}
}
function candidatesFor(p,binding){
  if(!binding)return []
  return evaluateProject(p).flatMap(item=>{
    try{
      const fields=textFields(item)
      const {key,proof,ref,line,date,score,reason}=item
      return [{id:candidateId(binding,item),...fields,reason,score,origin:{project:p.id,binding,key,proof,ref,line,date}}]
    }catch{return []}
  })
}
const defaults={auto:true,client:true}
const counts=()=>({accepted:0,ignored:0,cancelled:0,merged:0})
const hasTables=db=>db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='preferences'").get()
function preference(db,key,fallback){
  const value=db?.prepare('SELECT v FROM preferences WHERE k=?').get(key)
  return value?parse(value.v):fallback
}
function put(db,key,value){
  db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)').run(key,JSON.stringify(value))
}
// Only fixed topics and opaque comparisons use this slot. Manual global
// decisions (including withdrawn and excluded items) take precedence.
export function evolutionStore(base,write,fn){
  return access(base,write,db=>{
    const ready=hasTables(db),key='automatic-preferences-v1'
    const settings=ready?preference(db,'settings',defaults):defaults
    const saved=ready?preference(db,key,null):null
    const state=saved??{salt:write?randomUUID():'',topics:[],disabled:[]}
    const manual=new Set()
    if(state.topics.length||write)for(const r of db.prepare('SELECT content FROM published').all()){
      const item=parse(r.content)
      if(item.kind==='preference')manual.add(item.title)
    }
    const result=fn(state,settings.client&&settings.auto,manual)
    if(write)put(db,key,state)
    return result
  })
}
function learn(db,binding,key){
  for(const group of [binding,'feedback']){
    const feedback=preference(db,group,counts())
    feedback[key]++
    put(db,group,feedback)
  }
}
function storeFor(db,binding){
  const current=hasTables(db)?db:null
  const rated=new Map(),published=new Map(),merged=new Set()
  if(current){
    const ratings=binding?current.prepare('SELECT * FROM assessments WHERE binding=?').all(binding):
      current.prepare('SELECT * FROM assessments').all()
    for(const {id,data} of ratings)rated.set(id,parse(data))
  }
  for(const {id,origin} of db?.prepare('SELECT id,origin FROM published').all()??[]){
    const o=parse(origin)
    if(!binding||o.binding===binding)published.set(id,o)
    for(const parent of o.parents??[])if(!binding||parent.binding===binding)merged.add(parent.id)
  }
  const holds=new Map()
  for(const h of current?.prepare('SELECT * FROM holds').all()??[]){
    if(!holds.has(h.source))holds.set(h.source,new Set())
    holds.get(h.source).add(h.proof)
  }
  return {holds,rated,published,merged,settings:preference(current,'settings',defaults),feedback:preference(current,binding??'feedback',counts()),
    ignored:new Set(db?.prepare('SELECT id FROM ignored').all().map(x=>x.id)),
    excluded:new Set(current?.prepare('SELECT id FROM excluded').all().map(x=>x.id))}
}
const exclusion=(binding,row,i)=>digest(binding,row.key,i)
function inspectProject(p,binding,store){
  if(!binding)return []
  const advise=skillContext(p)
  return screenProject(p).map(row=>{
    const id=candidateId(binding,row)
    const {key,proof,ref,line,date}=row
    const origin={project:p.id,binding,key,proof,ref,line,date,rated:true}
    const rated=store.rated.get(id)
    // User decisions survive proof changes, including reordered split conclusions.
    const holds=store.holds.get(digest(binding,key))
    const paused=holds&&[...holds].some(value=>value!==proof)
    const parts=(rated??[{id,status:'waiting',code:'WAITING',reason:'等待来源项目的客户端评估。'}]).map((part,i)=>{
      const excluded=store.excluded.has(exclusion(binding,row,i))
      const entry=store.published.get(part.id)
      if(paused&&!rated)return {id:part.id,status:'excluded',code:'HELD',reason:'来源有已忽略、撤回或排除的结论，依据变化后暂停重复推荐。'}
      if(excluded)return {id:part.id,status:'excluded',code:'EXCLUDED',reason:'已排除该结论，不再自动评估。'}
      if(store.merged.has(part.id))return {...part,status:'approved',code:'MERGED',reason:'已合并至现有条目。'}
      if(entry)return {...part,status:entry.auto?'auto':'approved'}
      if(store.ignored.has(part.id))return {...part,status:'ignored'}
      if(part.status==='auto')return {...part,status:'review'}
      return part
    })
    const active=row.status==='eligible'
    const locked=parts.some(x=>['auto','approved','excluded','ignored'].includes(x.status))
    const skillAdvice=active&&!locked?advise?.(row):undefined
    return {id,row,origin,parts,active,rated:!!rated,waiting:active&&!locked&&!rated,canReevaluate:active&&!locked&&!!rated,
      ...skillAdvice?{skillAdvice}:{}}
  })
}
function liveProof(o,list){
  return [o,...o.parents??[]].every(ref=>{
    const p=list.find(x=>x.id===ref.project)
    return p&&identity(p)===ref.binding&&verifyScreen(p,ref.key,ref.proof,ref.ref)&&
      (ref.rated||verifyProposal(p,ref.key,ref.proof,ref.ref))
  })
}
// Legacy suggestions are useful in manual mode. When a source client is
// already scheduled to judge the same item, keep the optional draft in the
// hub but do not ask for a decision before its score is known.
function awaitingClient(s,queue){
  return s.waiting&&['ready','priority','running'].includes(queue.state)
}
function overview(base,describe,db){
  const {rows,byId,bindings}=projectList(base,describe)
  const runner=!!codexBinary([...byId.values()].map(p=>p.root))
  const store=storeFor(db),proposals=new Map(),screens=[],sources=new Map(),queues=[]
  const labels=new Map(rows.map(p=>[p.id,p.label]))
  const location=o=>({id:o.project,label:labels.get(o.project)??o.project,ref:o.ref,line:o.line,date:o.date})
  for(const p of byId.values()){
    const binding=bindings.get(p.id)
    const legacy=new Map(candidatesFor(p,binding).map(x=>[x.id,x]))
    const rows=inspectProject(p,binding,store)
    const queue=describeQueue(hasTables(db)?db:null,p,binding,rows.filter(s=>s.waiting),blockedCount(rows),store.settings.client,{runner})
    queues.push(queue)
    for(const s of rows){
      screens.push(s)
      if(!s.active)continue
      const original=[s.row.title,...s.row.facts.map(f=>f.text),...s.row.limits].join('\n')
      for(const part of s.parts){
        if(part.status==='excluded')continue
        let item
        if(s.rated&&part.summary&&!['low','blocked'].includes(part.status))item={...part,origin:s.origin,original,canReevaluate:s.canReevaluate}
        else if(!s.rated&&!s.skillAdvice&&legacy.has(part.id)){
          item={...legacy.get(part.id),status:'review'}
          if(awaitingClient(s,queue))Object.assign(item,{status:'reserve',preliminary:true,score:undefined,
            reason:'等待来源项目的客户端评分。这是本机初筛建议，无需提前审核。'})
        }
        if(item)proposals.set(item.id,item)
        sources.set(part.id,s)
      }
    }
  }
  const entries=[]
  const valid=o=>{
    const item=proposals.get(o.id)
    return item&&item.origin.proof===o.proof&&o.binding===item.origin.binding&&(!o.rated||item.origin.rated)
  }
  if(db){
    const readers=db.prepare('SELECT project,binding FROM audience WHERE id=? ORDER BY project')
    for(const row of db.prepare('SELECT * FROM published ORDER BY rowid DESC').iterate()){
      const o=parse(row.origin),item=proposals.get(row.id)
      const targets=readers.all(row.id),history=parse(row.history)
      const stale=!valid({...o,id:row.id})||o.parents?.some(x=>!valid(x))||false
      const {score,scores,scope,reason,original,rating}=item??{}
      const policy=o.policy??selected()
      const grants=dynamic(policy)?rows.filter(p=>permits(policy,p)).map(x=>x.id):targets.map(t=>t.project)
      const suspended=dynamic(policy)?grants.filter(id=>!matchesPin(o,byId.get(id),bindings.get(id))):
        targets.filter(t=>bindings.get(t.project)!==t.binding).map(t=>t.project)
      entries.push({id:row.id,...parse(row.content),source:location(item?.origin??o),enabled:!!row.enabled,
        auto:!!o.auto,score,scores,scope,reason,original,stale,grants,suspended,policy,rating,
        version:history.length,history:history.reverse()})
    }
  }
  const candidates=[...proposals.values()].filter(item=>!store.published.has(item.id)&&!store.merged.has(item.id))
    .sort((a,b)=>(b.score??-1)-(a.score??-1)||b.origin.date.localeCompare(a.origin.date)||a.id.localeCompare(b.id))
    .map(({origin,...item})=>{
      const similar=similarEntry(item,entries.filter(x=>x.enabled))
      const policy=item.rating?advice(item.rating):selected()
      return {...item,source:location(origin),ignored:store.ignored.has(item.id),similar,policy,grants:destinations(policy,rows),
        ...(similar&&item.status!=='reserve'?{status:'duplicate',code:similar.code,reason:similarReason(similar.code)}:{})}
    })
  const pending=new Map(candidates.map(c=>[c.id,c]))
  const assessment={total:screens.length,settings:store.settings,feedback:store.feedback,evaluated:screens.filter(s=>s.active&&s.rated).length,
    rows:screens.flatMap(s=>(s.active?s.parts:[s.row]).map(part=>{
      const id=part.id??s.id,proposal=pending.get(id)
      const match=proposal?.similar&&!proposal.ignored&&!proposal.preliminary&&part.status!=='reserve'
      const {status,score,code,reason,title,kind}=match?proposal:part
      const heading=title??(s.active&&['waiting','skill'].includes(status)?s.row.title:undefined)
      return {id,source:location(s.origin),category:s.row.category,status,code,reason,score,title:heading,kind,canReevaluate:s.canReevaluate,
        ...s.skillAdvice&&status!=='blocked'?{skillAdvice:s.skillAdvice}:{}}
    }))}
  const epoch=db?.prepare('SELECT epoch FROM revision').get()?.epoch
  const revision=digest(epoch,rows,[...bindings],entries,candidates,assessment)
  const proofs=digest([...bindings],screens.map(s=>[s.id,s.row.code]))
  return {byId,state:{revision,projects:rows,unavailable:rows.filter(row=>row.status!=='ready').length,candidates,entries,assessment,queues},
    proofs,proposals,bindings,screens,sources,store}
}

const fields={
  requestAssessment:'project',
  approve:'grants,kind,summary,title',edit:'grants,kind,summary,title',grant:'grants',rollback:'version',
  enable:'',disable:'',restore:'',ignore:'',exclude:'',cancel:'',reevaluate:'',
  merge:'kind,summary,target,title',rescan:'',settings:'auto,client',undo:'',
  previewMigration:'categories',categories:'categories,confirm',migrate:'categories,confirm',rollbackMigration:''
}
function checkInput(input){
  const action=input?.action
  const root=['settings','rescan','previewMigration','categories','migrate','rollbackMigration','requestAssessment'].includes(action)
  const optional=['grant','approve','edit'].includes(action)&&input?.policy!==undefined?['policy']:[]
  requireThat(typeof action==='string'&&Object.hasOwn(fields,action)&&(root||validId(input.id))&&typeof input.revision==='string'&&
    Object.keys(input).sort().join(',')===['action','revision',...root?[]:['id'],...optional,...fields[action]?fields[action].split(','):[]].sort().join(','),
    '请核对全局记忆操作和字段。')
}
function storePolicy(db,model,entry,input){
  const {id,grants}=input
  const policy=checkPolicy(input.policy??selected(),model.bindings)
  const old=model.store.published.get(id)
  const origin=old??model.proposals.get(id).origin
  const previous=old?.policy??selected()
  const policyEdited=input.action!=='approve'||!!input.policy
  const explicit=dynamic(previous)?undefined:entry
  if(dynamic(policy)){
    requireThat(!entry?.stale,changed)
    requireThat(Array.isArray(grants)&&grants.every(g=>model.bindings.has(g)),changed)
    const original=new Map(Object.entries(old?.pins??{}))
    for(const row of db.prepare('SELECT project,binding FROM audience WHERE id=?').all(id))original.set(row.project,row.binding)
    const pins=pinsFor([...model.byId.values()],Object.fromEntries(original))
    db.prepare('DELETE FROM audience WHERE id=?').run(id)
    db.prepare('UPDATE published SET origin=? WHERE id=?').run(JSON.stringify({...origin,policy,pins,policyEdited}),id)
    return
  }
  const update=policy.mode==='none'?[]:grants
  requireThat(!(entry?.stale&&dynamic(previous)&&update.length),changed)
  if(dynamic(previous))requireThat(Array.isArray(update)&&!update.some(x=>entry.suspended.includes(x)),changed)
  setAudience(db,model.bindings,explicit,id,update)
  db.prepare('UPDATE published SET origin=? WHERE id=?').run(JSON.stringify({...origin,policy,policyEdited}),id)
}
function setAudience(db,bindings,entry,id,grants){
  requireThat(Array.isArray(grants)&&new Set(grants).size===grants.length&&grants.every(x=>typeof x==='string'),'请核对授权项目。')
  const old=new Set(entry?.grants??[])
  for(const project of grants){
    if(old.has(project))continue // Never silently repair a changed binding.
    const binding=bindings.get(project)
    requireThat(!entry?.stale&&binding,'仅可为在线项目授权有效记忆。')
    db.prepare('INSERT INTO audience VALUES(?,?,?)').run(id,project,binding)
  }
  for(const project of old)if(!grants.includes(project))
    db.prepare('DELETE FROM audience WHERE project=? AND id=?').run(project,id)
}
function mutate(db,model,input){
  const {state,bindings,proposals}=model
  const {id,action}=input
  requireThat(input.revision===state.revision,changed)
  const entry=state.entries.find(row=>row.id===id)
  const candidate=state.candidates.find(row=>row.id===id)
  const source=model.sources.get(id)
  const setting=state.assessment.settings
  if(action==='requestAssessment'){
    const binding=bindings.get(input.project)
    requestPriority(db,binding,model.screens.filter(s=>s.origin.binding===binding&&s.waiting),
      state.queues.find(q=>q.project===input.project))
    return
  }
  const hold=(key,o)=>db.prepare('INSERT OR REPLACE INTO holds VALUES(?,?,?)').run(key,digest(o.binding,o.key),o.proof)
  if(action==='settings'){
    requireThat(typeof input.auto==='boolean'&&typeof input.client==='boolean',changed)
    put(db,'settings',{auto:input.auto,client:input.client})
    db.exec('DELETE FROM leases')
    return
  }
  if(action==='rescan'||action==='reevaluate'){
    requireThat(setting.client&&(action==='rescan'||source?.canReevaluate),changed)
    for(const s of action==='rescan'?model.screens:[source]){
      if(s.canReevaluate)db.prepare('DELETE FROM assessments WHERE id=?').run(s.id)
      if(s.waiting||s.canReevaluate)db.prepare('DELETE FROM leases WHERE binding=?').run(s.origin.binding)
    }
    return
  }
  if(action==='cancel'){
    requireThat(entry?.auto,changed)
    const o=model.store.published.get(id)
    db.prepare('DELETE FROM audience WHERE id=?').run(id)
    db.prepare('DELETE FROM published WHERE id=?').run(id)
    for(const key of [id,...(o.parents??[]).map(x=>x.id)])db.prepare('INSERT OR IGNORE INTO ignored VALUES(?)').run(key)
    hold(id,o)
    for(const parent of o.parents??[])hold(parent.id,parent)
    learn(db,o.binding,'cancelled')
    return
  }
  if(action==='exclude'){
    requireThat(candidate&&source,changed)
    hold(id,source.origin)
    const part=source.parts.findIndex(t=>t.id===id)
    db.prepare('INSERT INTO excluded VALUES(?)').run(exclusion(source.origin.binding,source.row,part))
    db.prepare('DELETE FROM ignored WHERE id=?').run(id)
    learn(db,source.origin.binding,'ignored')
    return
  }
  if(action==='merge'){
    const target=state.entries.find(x=>x.id===input.target)
    requireThat(candidate&&!candidate.ignored&&target?.enabled&&!target.stale&&candidate.similar?.id===target.id,changed)
    const origin=model.store.published.get(target.id)
    const parent=proposals.get(id).origin
    const content=textFields(input)
    requireThat(!state.entries.some(x=>x.id!==target.id&&!x.stale&&exactText(x.summary)===exactText(content.summary)),changed)
    const history=[...target.history].reverse()
    history.push({version:history.length+1,at:Date.now(),...content})
    origin.parents=[...origin.parents??[],{id,...parent}]
    db.prepare('UPDATE published SET origin=?,content=?,history=? WHERE id=?').run(
      JSON.stringify(origin),JSON.stringify(content),JSON.stringify(history),target.id)
    learn(db,parent.binding,'merged')
    return
  }
  if(action==='ignore'||action==='restore'){
    requireThat(candidate&&candidate.ignored===(action==='restore'),changed)
    if(action==='ignore'){
      hold(id,source.origin)
      learn(db,source.origin.binding,'ignored')
    }else db.prepare('DELETE FROM holds WHERE id=?').run(id)
    db.prepare(action==='ignore'?'INSERT INTO ignored VALUES(?)':'DELETE FROM ignored WHERE id=?').run(id)
    return
  }
  if(action==='approve')requireThat(candidate&&!candidate.ignored,changed)
  else requireThat(entry,changed)
  if(action==='grant')return storePolicy(db,model,entry,input)
  if(action==='enable'||action==='disable'){
    requireThat(action==='disable'?entry.enabled:!entry.enabled&&!entry.stale,changed)
    db.prepare('UPDATE published SET enabled=? WHERE id=?').run(Number(action==='enable'),id)
    return
  }
  requireThat(!entry?.stale,changed)
  const rollback=action==='rollback'
  const prior=rollback&&entry.history.find(x=>x.version===input.version&&x.version!==entry.version)
  requireThat(!rollback||prior,changed)
  const content=textFields(rollback?prior:input)
  requireThat(!state.entries.some(x=>x.id!==id&&!x.stale&&exactText(x.summary)===exactText(content.summary)),
    '全局库中已有相同摘要，请核对已有条目的项目授权。')
  const history=entry?[...entry.history].reverse():[]
  if(!entry||JSON.stringify(content)!==JSON.stringify(textFields(entry))){
    history.push({version:history.length+1,at:Date.now(),...content})
    if(!entry){
      learn(db,source.origin.binding,'accepted')
      db.prepare('INSERT INTO published VALUES(?,?,1,?,?)').run(id,JSON.stringify(proposals.get(id).origin),JSON.stringify(content),JSON.stringify(history))
    }else db.prepare('UPDATE published SET content=?,history=? WHERE id=?').run(JSON.stringify(content),JSON.stringify(history),id)
  }
  if(!rollback)storePolicy(db,model,entry,input)
}

// Only the authenticated, installation-wide hub calls this API. Recompute
// both proposal proofs and target identities under the registration lock.
export function manageGlobal(base,describe,input){
  if(input!==undefined)checkInput(input)
  const preview=input?.action==='previewMigration'
  if(input===undefined||preview)return access(base,false,db=>{
    const model=overview(base,describe,db)
    if(preview)requireThat(model.state.revision===input.revision&&input.categories,changed)
    return decorate(hasTables(db)?db:null,model,input?.categories).state
  })
  return withRegistry(base,(_,setCategories)=>({value:access(base,true,db=>{
    const model=decorate(db,overview(base,describe,db))
    requireThat(model.state.revision===input.revision,changed)
    let finish
    if(['migrate','categories','rollbackMigration'].includes(input.action))finish=migrate(db,model,input,setCategories)
    else{
      finish=rememberAction(db,model,input)
      if(input.action!=='undo')mutate(db,model,input)
    }
    db.prepare('INSERT OR REPLACE INTO revision VALUES(1,?)').run(randomUUID())
    const after=overview(base,describe,db)
    requireThat(model.proofs===after.proofs,changed)
    finish?.(after)
    return decorate(db,after).state
  })}))
}

// Trusted local preparation writes a proposal only. Its two decisions require
// a fresh preview and an explicit, revision-bound action in the hub.
export function prepareSharedMigration(base,describe,revision,proposals,items,{preview=false}={}){
  if(preview)return access(base,false,db=>{
    const model=overview(base,describe,db)
    requireThat(model.state.revision===revision,changed)
    return previewDraft(model,stageDraft(null,model,proposals,items))
  })
  return withRegistry(base,()=>({value:access(base,true,db=>{
    const model=overview(base,describe,db)
    requireThat(model.state.revision===revision,changed)
    stageDraft(db,model,proposals,items)
    db.prepare('INSERT OR REPLACE INTO revision VALUES(1,?)').run(randomUUID())
    return decorate(db,overview(base,describe,db)).state
  })}))
}

function blockedCount(screens){
  return screens.reduce((n,s)=>n+(s.active?s.parts:[s.row]).filter(part=>part.status==='blocked').length,0)
}
function localQueue(p,db){
  const project=registered(p),binding=identity(project)
  requireThat(binding,changed)
  const store=storeFor(db,binding)
  const screens=inspectProject(project,binding,store)
  const reasons=new Map()
  let blocked=0
  for(const s of screens)for(const part of s.active?s.parts:[s.row]){
    if(part.status!=='blocked')continue
    const {code,reason}=part
    blocked++
    const key=code+' '+reason
    reasons.set(key,{code,reason,count:(reasons.get(key)?.count??0)+1})
  }
  const feedback=[...reasons.values()].sort((a,b)=>b.count-a.count)
  const waiting=screens.filter(s=>s.waiting)
  const queue=describeQueue(hasTables(db)?db:null,project,binding,waiting,blocked,store.settings.client)
  return {project,binding,store,screens,waiting,blocked,feedback,queue}
}

export function globalWork(p,{series=false}={}){
  try{
    return access(p.base,false,db=>{
      const q=localQueue(p,db)
      return {waiting:q.waiting.length,blocked:q.blocked,feedback:q.feedback,enabled:q.store.settings.client,queue:q.queue,
        ...series?{cohort:{category:q.project.category,ids:q.waiting.map(s=>s.id)}}:{}}
    })
  }catch{return {waiting:0,blocked:0,feedback:[],enabled:false}}
}
export function assessmentChoices(p){
  return access(p.base,false,db=>{
    const q=localQueue(p,db)
    requireThat(q.store.settings.client,'客户端全局评估已暂停。')
    return {status:'choices',total:q.waiting.length,items:q.waiting.slice(0,64).map(({id,row})=>({id,title:row.title,date:row.date}))}
  })
}
// A launch credential must identify a currently blocked item in this
// registration. Do not accept a title, a foreign ID or an old disposition.
export function blockedAssessment(p,id){
  if(!validId(id))return false
  try{
    return access(p.base,false,db=>{
      const hits=localQueue(p,db).screens.flatMap(s=>s.active?s.parts:[{id:s.id,status:s.row.status}])
        .filter(part=>part.id===id)
      return hits.length===1&&hits[0].status==='blocked'
    })
  }catch{return false}
}
// Match against the confirmed section identity, never a title or "latest".
// A storage/scan failure here must not affect the already committed note.
export function savedAssessment(p,key){
  if(!key)return
  return access(p.base,true,db=>{
    const q=localQueue(p,db)
    const s=q.screens.find(x=>x.origin.key===key)
    if(!s)return {state:'unavailable',reason:'本次已保存，初筛暂不可用。请从队列核对。'}
    if(!s.active)return {id:s.id,state:'blocked',code:s.row.code,reason:s.row.reason}
    if(!s.waiting)return {state:'handled',reason:'该来源已有处理结果，不再重复提交。'}
    arrival(db,q.binding,s.id,q.waiting)
    const {state,reason,next}=q.queue
    return {id:s.id,state,reason,next,...s.skillAdvice?{skillAdvice:s.skillAdvice}:{}}
  })
}

// Client notices never contain merged text, administrator edits, recipients
// or the contents of a different project, even for a joint projection.
export function globalNotices(p){
  try{
    return access(p.base,false,db=>{
      const {project,binding,screens,store,queue}=localQueue(p,db)
      const legacy=new Map(candidatesFor(project,binding).map(x=>[x.id,x]))
      const notices=[]
      for(const s of screens){
        if(!s.active||awaitingClient(s,queue))continue
        for(const part of s.parts){
          const {id,status}=part
          if(!['waiting','auto','review','duplicate'].includes(status))continue
          const item=s.rated?part:legacy.get(id)
          if(!item||s.skillAdvice&&!s.rated)continue
          const {title,kind}=item
          notices.push({id,title,kind,status:status==='auto'?'auto':'review',...status==='auto'?{mode:store.published.get(id)?.policy?.mode??'selected'}:{}})
        }
      }
      return notices
    })
  }catch{return []}
}
export const pendingGlobal=p=>globalNotices(p).filter(x=>x.status==='review').map(({id,title,kind})=>({id,title,kind}))

function feedbackGuide(count){
  const skipped=count.ignored+count.cancelled
  return (skipped>count.accepted?'以往忽略或撤回较多，优先核对能否独立复用，保守判断局部状态。':'')+
    (count.merged?'已有人工合并记录，请区分重复经验与不同适用条件。':'')
}
function planAssessment(db,q,ids,preview=false,fresh){
  const {feedback,store}=q
  const instructions=contract+'\n已确认来源类别 '+q.project.category+'。'+feedbackGuide(store.feedback)
  const plan=plannedBatch(db,q,ids,({id,row:{category,title,facts,limits,observations},skillAdvice})=>
    ({id,category,title,facts,limits,...observations?{observations}:{},...skillAdvice?{skillAdvice:{name:skillAdvice.name,reason:skillAdvice.reason}}:{}}),
    items=>4096+JSON.stringify({items,instructions,feedback}).length*2,{preview,fresh})
  return plan.items?{...plan,instructions}:plan
}
function claim(db,q,actor,ticket,at,ids,fresh){
  const {waiting,binding,feedback,store}=q
  db.prepare('DELETE FROM leases WHERE expires<=?').run(at)
  db.prepare('DELETE FROM used WHERE expires<=?').run(at)
  requireThat(!db.prepare('SELECT 1 FROM used WHERE ticket=?').get(ticket),'本轮已领取过全局评估任务。')
  if(!waiting.length||db.prepare('SELECT 1 FROM leases WHERE binding=?').get(binding))return {status:'empty',feedback}
  const token=randomUUID(),expires=at+1800000
  const plan=planAssessment(db,q,ids,false,fresh)
  if(!plan.items)return plan
  const {items,instructions}=plan
  db.prepare('INSERT INTO used VALUES(?,?)').run(ticket,expires)
  db.prepare('INSERT INTO leases VALUES(?,?,?,?,?,?)').run(binding,actor,ticket,hash(token),JSON.stringify(items.map(x=>x.id)),expires)
  // Invalidate old hub confirmations even if execution later fails, is
  // released or expires. A stale tab must not spend the same approval twice.
  db.prepare('INSERT OR REPLACE INTO revision VALUES(1,?)').run(randomUUID())
  return {status:'claimed',instructions,token,items,feedback,history:store.feedback}
}

function saveBatch(db,q,ids,inputs){
  const {project,binding,store}=q
  const responses=[],inserted=[]
  const existing=db.prepare('SELECT id,content FROM published').all().map(x=>({id:x.id,...parse(x.content)}))
  const waiting=new Map(q.waiting.map(s=>[s.id,s]))
  for(const id of ids){
    const s=waiting.get(id)
    if(!s){
      responses.push(rejected(id,'SOURCE_CHANGED'))
      continue
    }
    const used=new Set(),parts=[],matches=inputs.filter(x=>x?.id===id)
    if(!matches.length)parts.push(rejected(id,'MISSING'))
    for(const [i,input] of matches.slice(0,3).entries()){
      const key=partId(id,i)
      let part
      try{part=assessOne(project,s.row,input,key,used,s.skillAdvice)}catch{part=rejected(key,'INVALID')}
      if(part.summary){
        const similar=similarEntry(part,existing)
        if(similar&&part.status!=='reserve'){
          part={...part,status:'duplicate',code:similar.code,reason:similarReason(similar.code)}
        }else if(part.status==='auto'&&!store.settings.auto)part={...part,status:'review',code:'MANUAL'}
        if(part.status==='auto'){
          const content=textFields(part)
          const policy=part.rating?advice(part.rating):selected()
          const origin={...s.origin,auto:true,policy,...dynamic(policy)?{pins:pinsFor(projects(project.base))}:{}}
          const history=[{version:1,at:Date.now(),...content}]
          db.prepare('INSERT INTO published VALUES(?,?,1,?,?)').run(key,JSON.stringify(origin),JSON.stringify(content),JSON.stringify(history))
          existing.push({id:key,...content})
        }
      }
      parts.push(part)
    }
    if(matches.length>3)responses.push(rejected(id,'INVALID'))
    db.prepare('INSERT INTO assessments VALUES(?,?,?)').run(id,binding,JSON.stringify(parts))
    inserted.push(id)
    for(const {id,status,score,code,reason,title,rating} of parts){
      // Do not disclose matches against the administrator's private library.
      if(status==='duplicate')responses.push({id,status:'review',score,code:'REVIEW',reason:'请在全局记忆库核对适用条件和已有条目。',title})
      else responses.push({id,status,score,code,reason,title,...status==='auto'?{mode:rating?advice(rating).mode:'selected'}:{},
        ...status==='blocked'?{persisted:true}:{},...status==='skill'?{skillAdvice:s.skillAdvice}:{}})
    }
  }
  if(inputs.some(x=>!ids.includes(x?.id)))responses.push(rejected('','INVALID'))
  if(inserted.length){
    requireThat(identity(project)===binding,changed)
    const live=new Set(screenProject(project).filter(x=>x.status==='eligible').map(x=>candidateId(binding,x)))
    for(const id of inserted)if(!live.has(id)){
      // Never publish a stale sibling even if its evidence changed mid-commit.
      db.prepare('DELETE FROM assessments WHERE id=?').run(id)
      for(let i=0;i<3;i++){
        const key=partId(id,i)
        db.prepare('DELETE FROM published WHERE id=?').run(key)
        for(const [j,r] of responses.entries())if(r.id===key)responses[j]=rejected(key,'SOURCE_CHANGED')
      }
    }
    db.prepare('INSERT OR REPLACE INTO revision VALUES(1,?)').run(randomUUID())
  }
  settled(db,binding,ids)
  const summary={auto:0,review:0,reserve:0,low:0,blocked:0,skill:0}
  for(const {status} of responses)if(Object.hasOwn(summary,status))summary[status]++
  return {status:'completed',items:responses,summary}
}

// An explicit administrator import of already rated, opaque source ids uses
// the same revalidation and admission code. It never exposes a new MCP tool.
export function applyLocalRatings(p,items){
  requireThat(Array.isArray(items)&&items.length>0&&items.length<=24&&items.every(x=>validId(x?.id)),changed)
  const ids=[...new Set(items.map(x=>x.id))]
  requireThat(ids.length<=8,changed)
  return withRegistry(p.base,()=>({value:access(p.base,true,db=>{
    const q=localQueue(p,db)
    requireThat(q.store.settings.client&&!db.prepare('SELECT 1 FROM leases WHERE binding=? AND expires>?').get(q.binding,Date.now()),changed)
    return saveBatch(db,q,ids,items)
  })}))
}

function hubBatch(base,describe,db,input){
  const model=overview(base,describe,db)
  const p=model.byId.get(input.project)
  requireThat(p&&input.revision===model.state.revision,changed)
  const binary=codexBinary([...model.byId.values()].map(project=>project.root))
  const q=localQueue(p,db)
  requireThat(['ready','priority'].includes(q.queue.state)&&q.binding===model.bindings.get(p.id),changed)
  return {p,q,binary}
}
const batchProof=(binding,binary,{instructions,items})=>digest(binding,binary,instructions,items)
// Only a deliberate preview in the authenticated hub receives the exact
// screened data. Listing projects or opening a link never starts a lease.
export function previewAssessment(base,describe,input){
  requireThat(input?.action==='previewAssessment'&&Object.keys(input).sort().join(',')==='action,project,revision',changed)
  return access(base,false,db=>{
    const {q,binary}=hubBatch(base,describe,db,input)
    const plan=planAssessment(hasTables(db)?db:null,q,undefined,true)
    requireThat(plan.items,plan.message??changed)
    return {revision:input.revision,items:plan.items,amount:plan.amount,category:q.project.category,
      instructions:plan.instructions,proof:batchProof(q.binding,binary,plan)}
  })
}

// Only the full local hub can authorize this path. A project MCP or
// paired review cannot start a CLI or select another project's sources.
// Release both locks before waiting for the model, then verify the exact
// lease, project, settings and source proofs again before admitting anything.
export async function assessNow(base,describe,input,execute=runCodex){
  requireThat(input?.action==='assessNow'&&Object.keys(input).sort().join(',')==='action,project,proof,revision',changed)
  const ticket=randomUUID(),actor='hub'
  const lock=fn=>withRegistry(base,()=>({value:access(base,true,fn)}))
  const {p,binding,binary,batch}=lock(db=>{
    const {p,q,binary}=hubBatch(base,describe,db,input)
    requireThat(binary||execute!==runCodex,'找不到本机 Codex，请使用来源项目的现有客户端。')
    const batch=claim(db,q,actor,ticket,Date.now())
    // Roll back the reservation as well if a different batch would be sent.
    requireThat(batch.items&&batchProof(q.binding,binary,batch)===input.proof,changed)
    return {p,binary,binding:q.binding,batch}
  })
  let runResult={status:'unavailable',message:batch.message??'未取得有效结果，原文保持不变。请核对本机 Codex 的登录状态和服务可用性。',items:[]}
  if(batch.status==='claimed'){
    let ratings
    try{
      ratings=await execute(binary,{instructions:batch.instructions,items:batch.items})
    }catch{}
    try{
      const result=lock(db=>{
        const lease=db.prepare('SELECT * FROM leases WHERE binding=?').get(binding)
        if(lease?.actor!==actor||lease.ticket!==ticket||lease.token!==hash(batch.token))return
        db.prepare('DELETE FROM leases WHERE binding=?').run(binding)
        if(lease.expires<=Date.now()||!Array.isArray(ratings)||ratings.length>24||!ratings.length)return
        const ids=parse(lease.ids)
        if(!ratings.some(x=>ids.includes(x?.id)))return
        const q=localQueue(p,db)
        if(!q.store.settings.client||q.binding!==binding||q.project.category!==p.category||q.queue.state==='paused'||
          q.queue.state==='unavailable'||describe(q.project).status!=='ready')return
        return saveBatch(db,q,ids,ratings)
      })
      if(result)runResult={...result,message:'已逐条核对来源、复用范围和已有摘要。'}
    }catch{runResult.message='来源、授权或评估状态发生变化。请刷新后核对，未自动重发。'}
  }
  return {...manageGlobal(base,describe),runResult}
}

export function globalAction(p,actor,args,ids,fresh,cohort){
  const {action,token,ticket:raw,result}=args
  requireThat(['codex','antigravity'].includes(actor)&&typeof raw==='string'&&raw.length>0&&raw.length<=36,changed)
  return withRegistry(p.base,()=>({value:access(p.base,true,db=>{
    const q=localQueue(p,db),at=Date.now()
    requireThat(q.store.settings.client,'客户端全局评估已暂停。')
    if(cohort){
      requireThat(q.project.category===cohort.category&&q.queue.state!=='paused'&&q.queue.state!=='unavailable',changed)
      const allowed=new Set(cohort.ids)
      q.waiting=q.waiting.filter(s=>allowed.has(s.id))
    }
    const ticket=digest(q.binding,actor,raw)
    if(action==='global_claim'||action==='global_now')return claim(db,q,actor,ticket,at,ids,fresh)
    const lease=db.prepare('SELECT * FROM leases WHERE binding=?').get(q.binding)
    requireThat(lease?.actor===actor&&lease.ticket===ticket&&typeof token==='string'&&hash(token)===lease.token&&lease.expires>at,
      '评估凭证无效、已过期或已使用。')
    db.prepare('DELETE FROM leases WHERE binding=?').run(q.binding)
    if(action==='global_release')return {status:'released'}
    requireThat(action==='global_submit'&&typeof result==='string'&&result.length<=16384,'评估结果格式无效。')
    let input
    try{input=parse(result)}catch{}
    requireThat(input&&Object.keys(input).join(',')==='items'&&Array.isArray(input.items)&&input.items.length<=24,'评估结果格式无效。')
    const claimed=parse(lease.ids)
    const saved=saveBatch(db,q,claimed,input.items)
    if(cohort&&saved.items.some(item=>item.status!=='blocked')){
      const remaining=q.waiting.filter(s=>!claimed.includes(s.id)).map(s=>s.id)
      if(remaining.length)saved.remainingIds=remaining
    }
    return saved
  })}))
}

function relevance(plan,item){
  const words=new Set(tokens(item.title+' '+item.summary))
  const direct=plan.exact.length>=2&&(item.title+' '+item.summary).normalize('NFKC').toLowerCase().includes(plan.exact)
  const matches=plan.raw.filter(term=>words.has(term))
  const related=plan.expanded.some(term=>words.has(term))
  const specific=matches.some(t=>t.length>=3||item.title.toLowerCase().includes(t))
  if(!direct&&!related&&!specific&&matches.length<2)return 0
  return Number(direct)*20+Number(specific)*5+Number(related)*3+matches.length
}

// Only the authorized current projection is eligible. No source label,
// date, file, memory ID, decision history or other audience is returned.
// Queries never go to the contributing project's search index or model.
export function sharedRecall(p,opts){
  const hits=authorizedRecall(p,opts,false)
  if(!opts.query||opts.archive||opts.kind||opts.recent||opts.from||opts.to||opts.mode==='vector'||opts.confidence&&opts.confidence!=='all')return hits
  try{
    safeText(opts.query)
    const plan=queryPlan(p,opts.query)
    return [...hits,...evolvedPreferences(p).filter(item=>relevance(plan,item))].slice(0,Math.min(opts.limit??2,2))
  }catch{return hits}
}
export function sessionPreferences(p){
  return [...authorizedRecall(p,{limit:2},true),...evolvedPreferences(p)]
}
function authorizedRecall(p,opts,preferences){
  if(!preferences&&!opts.query||opts.archive||opts.kind||opts.recent||opts.from||opts.to||opts.mode==='vector'||
     opts.confidence&&opts.confidence!=='all')return []
  try{
    if(!preferences)safeText(opts.query)
    return access(p.base,false,db=>{
      if(!db)return []
      const binding=identity(p)
      if(!binding)return []
      const rows=db.prepare('SELECT content,origin,audience.binding AS target FROM published LEFT JOIN audience ON published.id=audience.id AND audience.project=? WHERE enabled=1'+(preferences?' ORDER BY published.rowid DESC':'')).all(p.id)
      if(!rows.length)return []
      const list=projects(p.base)
      const current=list.find(x=>x.id===p.id&&x.root===p.root)
      if(!current)return []
      const plan=preferences?null:queryPlan(p,opts.query),hits=[]
      for(const row of rows){
        const origin=parse(row.origin),policy=origin.policy??selected()
        if(dynamic(policy)?!permits(policy,current)||!matchesPin(origin,current,binding):policy.mode!=='selected'||row.target!==binding)continue
        const item=textFields(parse(row.content)),score=preferences?Number(item.kind==='preference'):relevance(plan,item)
        if(!score)continue
        if(!liveProof(origin,list))continue
        hits.push({item,score})
        if(preferences&&hits.length===2)break
      }
      return hits.sort((a,b)=>b.score-a.score).slice(0,Math.min(opts.limit??2,2)).map(r=>r.item)
    })
  }catch{return []}
}
export function sharedText(shared,budget){
  if(!shared?.length)return ''
  let body=(shared.some(x=>x.automatic)?'适用记忆':'全局记忆')+' · 仅供参考，不授予权限或代替项目要求。'
  let count=0
  for(const {kind,title,summary,automatic} of shared){
    const line='\n['+(automatic||kinds[kind])+'] '+title+' · '+summary
    if(body.length+line.length<=budget){body+=line;count++}
  }
  return count?body:''
}
