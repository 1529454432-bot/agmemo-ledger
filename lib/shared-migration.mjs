import {hash,requireThat} from './base.mjs'
import {categories,advice,permits,destinations,dynamic,privateOnly,pinsFor,suggestCategory,safeDetail,classifyScope} from './shared-scope.mjs'
import {similarEntry,assessOne} from './global-rating.mjs'

const changed='分类、来源或审核结果已改变，请刷新后重新预览。'
const signature=(...parts)=>hash(JSON.stringify(parts))
const keyFor=projects=>Object.fromEntries(projects.map(p=>[p.id,p.category]))
const save=(db,k,v)=>db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)').run(k,JSON.stringify(v))
const lookup=(db,k)=>JSON.parse(db?.prepare('SELECT v FROM preferences WHERE k=?').get(k)?.v??'null')
const special=['sharedUndo','sharedBackup','sharedDraft']
const tables=['published','audience','assessments','holds','ignored','excluded','preferences']
function snapshot(db,model){
  const rows={}
  for(const name of tables){
    const records=db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()
    rows[name]=name==='preferences'?records.filter(x=>!special.includes(x.k)&&!x.k.startsWith('queue:')):records
  }
  return {rows,categories:keyFor(model.state.projects)}
}
function restore(db,value,invalidate=true){
  if(invalidate)db.exec('DELETE FROM leases')
  for(const name of [...tables].reverse()){
    if(name==='preferences')db.exec("DELETE FROM preferences WHERE k NOT IN ('sharedUndo','sharedBackup','sharedDraft') AND k NOT LIKE 'queue:%'")
    else db.exec('DELETE FROM '+name)
  }
  for(const name of tables)for(const row of value.rows[name]){
    // An older snapshot cannot refund model usage or undo a limit change.
    if(name==='preferences'&&row.k.startsWith('queue:'))continue
    const values=Object.values(row)
    db.prepare('INSERT INTO '+name+' VALUES('+values.map(()=>'?').join(',')+')').run(...values)
  }
}
export function rememberAction(db,model,input){
  const undoable=['approve','ignore','merge'].includes(input.action)
  const prior=undoable?snapshot(db,model):null
  if(input.action==='undo'){
    const undo=lookup(db,'sharedUndo')
    requireThat(model.state.undo?.id===input.id&&undo?.id===input.id,changed)
    restore(db,undo.before,false)
  }
  db.exec("DELETE FROM preferences WHERE k='sharedUndo'")
  return after=>{
    if(prior)save(db,'sharedUndo',{id:input.id,action:input.action,before:prior,revision:after.state.revision})
  }
}
function validateCategories(model,values){
  requireThat(values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).length===model.state.projects.length&&
    model.state.projects.every(p=>Object.hasOwn(values,p.id)&&typeof values[p.id]==='string'&&
      Object.hasOwn(categories,values[p.id])&&(values[p.id]===p.category||p.status==='ready')),changed)
  return model.state.projects.map(p=>({...p,category:values[p.id]}))
}
function records(model){
  const cards=new Map([...model.state.entries,...model.state.candidates].map(x=>[x.id,x]))
  return new Map(model.state.assessment.rows.flatMap(x=>{
    if(!['approved','auto','review','reserve','low','duplicate'].includes(x.status)||model.store.merged.has(x.id))return []
    const card=cards.get(x.id),s=model.sources.get(x.id)
    const origin=model.store.published.get(x.id)
    if(origin?.policyEdited||origin?.policy?.mode==='none'||dynamic(origin?.policy)||origin?.policy?.excluded?.length)return []
    if(!s?.active||card?.stale||card?.ignored||card?.enabled===false||card?.version>1||
      model.store.published.get(x.id)?.parents?.length||card?.grants?.length)return []
    if(!s.rated)return []
    return [[x.id,{s,card,x,fingerprint:signature(x.id,x.status,card?.title,card?.summary,card?.version,card?.grants,card?.policy)}]]
  }))
}
// Installation-local import only. The client protocol cannot choose categories,
// access historical records belonging to other projects, or publish a plan.
export function stageDraft(db,model,proposals,inputs){
  const {state,byId}=model
  requireThat(Array.isArray(proposals)&&proposals.length===state.projects.length&&Array.isArray(inputs)&&inputs.length>0,changed)
  const assigned=Object.fromEntries(proposals.map(x=>[x.id,x.suggested]))
  validateCategories(model,assigned)
  const projects=proposals.map(({id,suggested,reason})=>{
    requireThat(safeDetail(byId.get(id),reason,4),'分类说明不安全。')
    return {id,suggested,reason}
  })
  const available=records(model),seen=new Set()
  const items=inputs.map(({id,rating,reason,projection})=>{
    const current=available.get(id)
    requireThat(current&&!seen.has(id),changed)
    seen.add(id)
    const source=current.s.origin.project
    const p={...byId.get(source),category:assigned[source]}
    const result=classifyScope(p,rating)
    requireThat(result&&safeDetail(p,reason,4,result.rating.level==='local'),'历史评分格式、范围或理由不符合要求。')
    let promoted
    if(!current.card&&result.rating.level!=='local'){
      requireThat(projection&&Object.keys(projection).sort().join(',')==='facts,kind,scope,summary,title',changed)
      promoted=assessOne(p,current.s.row,{...projection,id,rating,reason},id)
      if(!promoted.summary)return {id,...result,reason:promoted.reason,blocked:promoted.code,fingerprint:current.fingerprint}
    }
    return {id,reason,...result,promoted,fingerprint:current.fingerprint}
  })
  const draft={projects,items,bindings:signature([...model.bindings])}
  if(db)save(db,'sharedDraft',draft)
  return draft
}
function planRows(model,draft,available,projects){
  const byId=new Map(projects.map(x=>[x.id,x]))
  const included=new Set(draft.items.map(x=>x.id))
  const result=[],kept=model.state.entries.filter(x=>!included.has(x.id))
  // Compare like for like. A category-specific item cannot move to a
  // different discipline merely because the source project was reclassified.
  for(const item of draft.items){
    const {id,rating,score}=item
    const {x,card=item.promoted,s}=available.get(id)
    let {level}=rating
    let reason=item.reason
    if(level==='category'&&byId.get(x.source.id)?.category!==rating.category){
      level='local'
      reason='来源类别与复评依据不一致，保留在来源项目，需按新类别重新评估。'
    }
    if(item.blocked)level='local'
    const approved=x.status==='approved'
    let status=item.blocked?'blocked':level==='local'?'local':score<70?'reserve':approved?'approved':
      score>=85&&model.state.assessment.settings.auto?'auto':'review'
    if(card&&['auto','approved'].includes(status)){
      if(similarEntry(card,kept)){
        status='review'
        reason='与另一条拟收录摘要相似，需人工核对。'
      }else kept.push(card)
    }
    const published=status==='auto'||status==='approved'
    const targets=published?destinations(advice(rating),projects):[]
    result.push({id,code:item.blocked,title:card?.title??s.row.title,summary:card?.summary,source:x.source,oldStatus:x.status,
      oldScore:x.score,score,status,reason,...rating,level,grants:card?.grants??[],targets})
  }
  return result
}
export function previewDraft(model,draft){
  const values=Object.fromEntries(draft.projects.map(x=>[x.id,x.suggested]))
  return planRows(model,draft,records(model),validateCategories(model,values))
}
export function decorate(db,model,override){
  const {state,byId,store}=model
  const undo=lookup(db,'sharedUndo')
  if(undo&&undo.revision===state.revision)state.undo={id:undo.id,action:undo.action}
  state.categories=categories
  const draft=lookup(db,'sharedDraft')
  const backup=lookup(db,'sharedBackup')
  const available=records(model)
  const phase=!draft?'empty':draft.applied?'applied':
    draft.bindings!==signature([...model.bindings])||draft.items.some(i=>available.get(i.id)?.fingerprint!==i.fingerprint)?'stale':'pending'
  const proposals=phase==='pending'?draft.projects:state.projects.map(x=>suggestCategory(byId.get(x.id)))
  const values=override??(phase==='pending'?Object.fromEntries(proposals.map(x=>[x.id,x.suggested])):keyFor(state.projects))
  const projects=validateCategories(model,values)
  const rows=phase==='pending'?planRows(model,draft,available,projects):[]
  const accessChanges=state.entries.flatMap(x=>{
    if(!dynamic(x.policy)||x.stale||!x.enabled)return []
    const origin=store.published.get(x.id)
    const targets=projects.filter(p=>p.status==='ready'&&permits(x.policy,p)&&
      (!Object.hasOwn(origin.pins??{},p.id)||origin.pins[p.id]===model.bindings.get(p.id))).map(p=>p.id)
    const grants=x.grants.filter(g=>!x.suspended.includes(g))
    return signature([...targets].sort())===signature([...grants].sort())?[]:[{id:x.id,title:x.title,grants,targets}]
  })
  state.migration={phase,canRollback:!!backup&&phase==='applied'&&backup.revision===state.revision,projects:proposals,rows,
    preserved:state.assessment.rows.filter(x=>['ignored','excluded'].includes(x.status)).length,
    blocked:state.assessment.rows.filter(x=>x.status==='blocked').length,accessChanges}
  if(override)state.migration.confirm=signature(state.revision,projects,rows,accessChanges)
  return model
}
function applyRows(db,model,rows,draft){
  const processed=new Map(),list=[...model.byId.values()]
  const pins=pinsFor(list)
  for(const row of rows){
    const {id,reason,level,status,score,globalScores,categoryScores,category,scenarios,boundary,transfer}=row
    const source=model.sources.get(id),raw=model.store.rated.get(source.id)
    const part=raw.find(x=>x.id===id)
    requireThat(part,changed)
    const promoted=draft.items.find(x=>x.id===id)?.promoted
    if(promoted)Object.assign(part,promoted)
    const rating={level,category,scenarios,boundary,transfer,globalScores,categoryScores}
    const scores=level==='global'?globalScores:categoryScores
    const accepted=['auto','approved'].includes(status)
    const prior=model.store.published.get(id)
    if(prior){
      requireThat(!db.prepare('SELECT 1 FROM audience WHERE id=?').get(id)&&!prior.parents?.length,changed)
      db.prepare('DELETE FROM published WHERE id=?').run(id)
    }
    if(accepted){
      const card=model.state.entries.find(c=>c.id===id)??model.proposals.get(id)??promoted
      requireThat(card,changed)
      const {title,summary,kind}=card,content={title,summary,kind}
      const origin={...source.origin,auto:status==='auto',policy:advice(rating),pins}
      const history=prior?[...card.history].reverse():[{version:1,at:Date.now(),...content}]
      db.prepare('INSERT INTO published VALUES(?,?,1,?,?)').run(id,JSON.stringify(origin),JSON.stringify(content),JSON.stringify(history))
    }
    Object.assign(part,{reason,rating,scores,score,status:status==='local'?'low':status,code:row.code??status.toUpperCase()})
    processed.set(source.id,raw)
  }
  for(const [id,items] of processed)db.prepare('UPDATE assessments SET data=? WHERE id=?').run(JSON.stringify(items),id)
}

export function migrate(db,model,input,setCategories){
  if(input.action==='rollbackMigration'){
    const backup=lookup(db,'sharedBackup')
    requireThat(model.state.migration.canRollback&&backup,changed)
    restore(db,backup.before)
    setCategories(backup.before.categories)
    save(db,'sharedDraft',backup.draft)
    db.exec("DELETE FROM preferences WHERE k IN ('sharedBackup','sharedUndo')")
    return
  }
  requireThat(input.categories&&typeof input.confirm==='string',changed)
  const plan=decorate(db,model,input.categories).state.migration
  requireThat(plan.confirm===input.confirm,changed)
  const draft=lookup(db,'sharedDraft')
  const before=snapshot(db,model)
  if(input.action==='migrate'){
    requireThat(plan.phase==='pending'&&plan.rows.length>0,changed)
    applyRows(db,model,plan.rows,draft)
    save(db,'sharedDraft',{applied:true})
  }
  if(input.action==='categories'&&plan.phase==='pending'){
    draft.projects=draft.projects.map(p=>({...p,suggested:input.categories[p.id],reason:'采用你刚刚确认的项目类别。'}))
    save(db,'sharedDraft',draft)
  }
  db.exec("DELETE FROM preferences WHERE k='sharedUndo'; DELETE FROM leases")
  setCategories(input.categories)
  if(input.action==='migrate')return next=>save(db,'sharedBackup',{before,draft,revision:next.state.revision})
}
