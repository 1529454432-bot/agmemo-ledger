// Keep the organizer's local evidence baselines separate from Markdown and
// from the search index. No file content, file name or prompt is persisted.
import {requireThat} from './base.mjs'
import {binding,digest,ledger,get} from './ledger.mjs'
import {sourceHash} from './evidence.mjs'
import {projectReferences} from './notes.mjs'
const day=86400000
export const staleDays=90
const reasons={changed:'依据文件已变化',unavailable:'缺少可安全读取的本地依据',
  conflict:'存在已标记的冲突',superseded:'存在更新的替代记录',stale:'已到复核时间'}
const entries=rows=>[...rows.values()].filter(r=>r.kind!=='topic')

function observe(p,row,cache){
  if(row.kind==='topic')return row.id
  const refs=new Set()
  for(const ref of projectReferences(row)){
    refs.add(ref)
    if(refs.size>4)return null
  }
  if(!refs.size)return null
  const stamps=[]
  for(const ref of refs){
    if(!cache.has(ref))cache.set(ref,sourceHash(p,ref))
    const hash=cache.get(ref)
    if(!hash)return null
    stamps.push(hash)
  }
  return digest(stamps)
}
export function sourceStamp({p,rows},ids){
  const cache=new Map()
  return digest(binding(p),ids.map(id=>[id,observe(p,rows.get(id),cache)]))
}
function links({db,rows}){
  const map=new Map()
  if(!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='edges'").get())return map
  const mark=(id,key)=>{
    if(!map.has(id))map.set(id,new Set())
    map.get(id).add(key)
  }
  for(const {src,dst,relation} of db.prepare("SELECT src,dst,relation FROM edges WHERE relation IN ('contradicts','supersedes')").all()){
    if(!rows.has(src)||!rows.has(dst))continue
    if(relation==='contradicts'){mark(src,'conflict');mark(dst,'conflict')}
    else mark(dst,'superseded')
  }
  return map
}
function inspect(ctx,only){
  const {s,rows,prefs,p,at}=ctx
  const every=prefs.intervalHours*3600000
  const checked=id=>s.checks?.[id]?.checked||0
  // Automatic work is staggered. An explicit scan takes the least recently
  // inspected notes first. Repeated scans advance through large libraries.
  const candidates=entries(rows).filter(r=>only==='auto'?at-checked(r.id)>=every:only==='manual'||r.id===only)
    .sort((a,b)=>checked(a.id)-checked(b.id)).slice(0,only==='auto'?12:48)
  if(!candidates.length)return []
  const cache=new Map(),relations=links(ctx)
  return candidates.map(row=>{
    const id=row.id,old=s.checks?.[id],current=observe(p,row,cache)
    const base=old?.base??current
    const concerns=[]
    if(!current)concerns.push('unavailable')
    else if(base&&current!==base)concerns.push('changed')
    if(['progress','mistakes'].includes(row.kind)&&at-Math.max(Date.parse(row.date),old?.reviewed??0)>=staleDays*day)concerns.push('stale')
    concerns.push(...[...relations.get(id)??[]].sort())
    return {id,current,base,concerns}
  })
}
function applyChecks(ctx,list,acknowledged=false){
  const {s,at,rows}=ctx
  const changes=new Set()
  s.checks??={}
  for(const id of Object.keys(s.checks))if(!rows.has(id))delete s.checks[id]
  for(const item of list){
    const {id,current,concerns}=item,old=s.checks[id]
    const drift=old&&old.current!==current
    if(!acknowledged&&(drift||digest(old?.concerns??[])!==digest(concerns)))changes.add(id)
    if(drift){
      s.drafts=s.drafts.filter(x=>!x.sources.includes(id))
      if(s.report?.sources.includes(id))delete s.report
    }
    s.checks[id]={base:item.base,current,concerns,checked:at,reviewed:item.reviewed??old?.reviewed}
    rows.get(id).concerns=concerns
  }
  s.seen=s.seen.filter(id=>!changes.has(id))
  ctx.changes=[...new Set([...ctx.changes,...changes])]
}
export function checkDue(ctx){
  const list=inspect(ctx,'auto')
  if(list.length)applyChecks(ctx,list)
}
export const reasonText=codes=>codes.map(k=>reasons[k]).join('、')
export const caution=row=>row.concerns?.some(k=>k!=='stale')
export function reviewFlags(p){
  // Do not start scans, take the writer lock, or create a database on recall.
  try{
    return ledger(p,db=>{
      const state=get(db,'queue',{}),issues=new Map()
      for(const [id,check] of Object.entries(state.checks??{})){
        const concerns=check.concerns.filter(k=>Object.hasOwn(reasons,k))
        if(concerns.length)issues.set(id,concerns)
      }
      return issues
    },false,{readOnly:true})
  }catch{return null}
}
export function historyStatus({rows,s}){
  const all=entries(rows)
  const items=[]
  let checked=0
  for(const row of all){
    const state=s.checks?.[row.id]
    if(!state?.checked)continue
    checked++
    if(state.concerns.length){
      const {id,noteId,title,kind,date,file,line}=row
      items.push({id,noteId,title,kind,date,file,line,checked:state.checked,concerns:state.concerns,
        canAcknowledge:!!state.current&&state.concerns.some(c=>c==='changed'||c==='stale')})
    }
  }
  return {items,checked,total:all.length,staleDays,reasons}
}
export function historyAction(ctx,request,confirm){
  const {s,p,rows,at}=ctx
  const {action,id}=request
  const accept=action==='acknowledge'
  requireThat(!accept||typeof id==='string'&&/^[a-f0-9]{24}$/u.test(id)&&rows.has(id),'找不到本项目中的记录')
  const list=inspect(ctx,accept?id:'manual')
  const before=list.map(x=>s.checks?.[x.id])
  const check=digest(binding(p),action,list,before).slice(0,32)
  let preview='在本机检查 '+list.length+' 条长期记忆的依据和关联，其中 '+list.filter(x=>x.concerns.length).length+
    ' 条需复核。只保留来源摘要值和复核状态，不修改笔记或调用模型。'
  if(accept){
    const [item]=list,old=s.checks?.[id]
    requireThat(old?.checked&&item?.current&&item.current===old.current&&item.concerns.some(k=>k==='changed'||k==='stale'),
      '依据不可用、已变化或没有待确认项，请重新检查')
    preview='确认已核对「'+rows.get(id).title+'」的当前依据及适用范围。将当前文件设为新的比对基准。冲突和替代关系仍需单独处理。'
  }
  if(!confirm)return {status:'preview',preview,confirm:check}
  requireThat(confirm===check,'依据或复核状态已变更，请重新预览')
  if(accept){
    const [item]=list
    item.base=item.current
    item.reviewed=at
    item.concerns=item.concerns.filter(k=>k!=='changed'&&k!=='stale')
  }
  applyChecks(ctx,list,accept)
  return {status:'saved',checked:list.length}
}
