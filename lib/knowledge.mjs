import {sourceStamp,caution,reasonText} from './history.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {labels,requireThat} from './base.mjs'
import {uncertain} from './claims.mjs'
import {readNotes,stripLinks,projectReferences,restrictedNote} from './notes.mjs'
import {binding,cleanBody,digest,get,ledger} from './ledger.mjs'
import {prioritize} from './aging.mjs'
import {clean,recordReference} from './record.mjs'
import {exact,noteKey,withQueue,logEvent} from './organize.mjs'

export const relations=['related','supports','depends','resolves','contradicts','causes','supersedes']
const names={related:'关联',supports:'支持',depends:'依赖',resolves:'解决',contradicts:'冲突',causes:'导致',supersedes:'替代'}
const edgeId=({src,dst,relation})=>digest(src,dst,relation)
function table(db){
  return db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='edges'").get()
}
export function saveEdge(db,{src,dst,relation},at){
  requireThat(relations.includes(relation)&&src!==dst,'请检查关系及两条不同的来源')
  db.exec('CREATE TABLE IF NOT EXISTS edges(src TEXT,dst TEXT,relation TEXT,at INTEGER,PRIMARY KEY(src,dst,relation))')
  db.prepare('INSERT OR IGNORE INTO edges VALUES(?,?,?,?)').run(src,dst,relation,at)
}
// Show the evolution of superseded rules from their explicit, reversible
// marker. No guesses from similar text and no attachment to a renamed rule.
const marker=/\n\n【失效】已由「([^\r\n]+)」的 (\d{4}-\d\d-\d\d) 记录替代。$/u
function describe(p,db){
  const notes=readNotes(p,{includeObsolete:true,only:['project','progress','decisions','mistakes']})
  const nodes=new Map(),replacements=[]
  for(const r of notes){
    if(restrictedNote(r))continue
    const body=cleanBody(r.body),m=body.match(marker)
    const id=noteKey(p,m?{...r,body:body.slice(0,m.index)}:r)
    if(nodes.has(id)){nodes.set(id,null);continue}
    const {kind,title,date,obsolete,flags}=r
    nodes.set(id,{id,noteId:r.id,kind,title,date,obsolete,flags})
    if(m)replacements.push({dst:id,kind,title:m[1],date:m[2]})
  }
  for(const [id,r] of nodes)if(!r)nodes.delete(id)
  const edges=table(db)?db.prepare('SELECT src,dst,relation,at FROM edges ORDER BY at DESC').all()
    .filter(e=>nodes.has(e.src)&&nodes.has(e.dst)&&relations.includes(e.relation)):[]
  const known=new Set(edges.map(edgeId))
  for(const {dst,title,date,kind} of replacements){
    if(!nodes.has(dst))continue
    const source=[...nodes.values()].filter(x=>x.kind===kind&&x.title===title&&x.date===date&&x.id!==dst)
    if(source.length!==1)continue
    const edge={src:source[0].id,dst,relation:'supersedes',derived:true}
    if(!known.has(edgeId(edge)))edges.push(edge)
  }
  return {nodes:[...nodes.values()],edges}
}
export function graph(p){
  return ledger(p,db=>describe(p,db),false)
}
export function organizerStatus(p,status,at){
  return ledger(p,db=>prioritize(status,describe(p,db),get(db,'queue',{}).checks??{},at),false,{readOnly:true})
}
export function relation(p,request,confirm,at=Date.now()){
  exact(request,['action','src','dst','relation'])
  const {action,src,dst,relation}=request,add=action==='relate'
  requireThat((add||action==='unlink')&&relations.includes(relation)&&src!==dst,'请检查操作与关联类型')
  return withQueue(p,({db,s})=>{
    const {nodes,edges}=describe(p,db)
    const a=nodes.find(n=>n.id===src),b=nodes.find(n=>n.id===dst)
    requireThat(a&&b,'找不到本项目中的来源，请刷新')
    const match=edges.find(e=>edgeId(e)===edgeId(request))
    requireThat(add?!match&&!(a.obsolete||b.obsolete):match&&!match.derived,'关系已变化、条目失效或来自历史')
    const check=digest(binding(p),action,src,dst,relation,match?.at,a.noteId,b.noteId).slice(0,32)
    if(!confirm)return {status:'preview',confirm:check,preview:(add?'添加':'移除')+'关系，笔记原文不变。\n\n'+a.title+' → '+names[relation]+' → '+b.title}
    requireThat(confirm===check&&!fs.existsSync(path.join(p.root,'memory','.agent-memory.lock')),'来源或关系有变化，请刷新')
    if(add)saveEdge(db,request,at)
    else db.prepare('DELETE FROM edges WHERE src=? AND dst=? AND relation=?').run(src,dst,relation)
    logEvent(s,{at,actor:'manager',status:action,reason:'link'})
    return {status:'saved'}
  },at,{create:!!confirm})
}

const areas={progress:'完成事项',decisions:'决策与约定',issues:'问题与修复',risks:'风险与推测',next:'下一步'}
const keys=Object.keys(areas)
export function stageReport(ctx,report){
  const {rows,s,actor,at,lease}=ctx
  exact(report,keys)
  const sections={},sources=new Set()
  let count=0
  for(const [key,lines] of Object.entries(report)){
    requireThat(Array.isArray(lines)&&lines.length<=4,'交接内容超出每组四条的上限')
    sections[key]=lines.map(line=>{
      exact(line,['text','sources'])
      const text=clean(line.text,2,200),ids=line.sources
      requireThat(Array.isArray(ids)&&ids.length>=1&&ids.length<=3&&new Set(ids).size===ids.length&&
        ids.every(id=>lease.keys.includes(id)&&rows.get(id)?.kind!=='topic')&&ids.some(id=>lease.focus.includes(id)),'交接引用不属于本批长期笔记')
      requireThat(['risks','next'].includes(key)||ids.every(id=>!caution(rows.get(id))&&!uncertain(rows.get(id).flags)),'有局限、推测或未解决问题的记录只能列为风险或下一步')
      for(const id of ids)sources.add(id)
      count++
      return {text,sources:ids}
    })
  }
  requireThat(count>=1&&count<=12,'交接草案须为一至十二条')
  s.report={actor,at,sources:[...sources],sections,stamp:sourceStamp(ctx,[...sources])}
}
function references(p,row){
  const refs=[]
  for(const ref of projectReferences(row)){
    if(refs.length>=4)break
    try{refs.push(recordReference(p,ref,{nonempty:true}).ref)}catch{}
  }
  return [...new Set(refs)]
}
function localLines(rows){
  const sections=Object.fromEntries(keys.map(k=>[k,[]]))
  for(const r of [...rows.values()].filter(x=>x.kind!=='topic').sort((a,b)=>b.date.localeCompare(a.date)||b.line-a.line)){
    const key=caution(r)||uncertain(r.flags)?'risks':r.kind==='mistakes'?'issues':r.kind==='progress'?'progress':r.kind==='decisions'?'decisions':null
    if(!key||sections[key].length>=4)continue
    const text=stripLinks(cleanBody(r.body)).split(/\n+来源/)[0].replace(/\s+/gu,' ').trim()
    const sources=[r.id]
    const excerpt=text.length<=200?text:key==='risks'?'含局限或待核实内容，请查看完整记录。':text.slice(0,200)+'…'
    const warning=r.concerns?.length?'【待复核】'+reasonText(r.concerns)+'。':''
    sections[key].push({text:r.title+' · '+warning+excerpt,sources})
    if(key==='risks')sections.next.push({text:'复核「'+r.title+'」的验证办法和依据。',sources})
  }
  return sections
}
export function handoff(p){
  return withQueue(p,({rows,s})=>{
    const report=s.report&&(s.report.sources.some(id=>caution(rows.get(id)))||
      s.report.stamp&&sourceStamp({p,rows},s.report.sources)!==s.report.stamp)?null:s.report
    const sections={},md=['# '+p.id+' · 阶段交接草案','',report?'模型建议待复核，引用仅作依据。':'从当前项目笔记提取，保留证据分类。']
    const local=localLines(rows)
    for(const [key,title] of Object.entries(areas)){
      md.push('','## '+title,'')
      const lines=report?.sections[key]?.length?report.sections[key]:local[key]
      sections[key]=lines.map(line=>{
        const refs=line.sources.map(id=>{
          const r=rows.get(id)
          return {id,noteId:r.noteId,title:r.title,file:r.file+'#L'+r.line,flags:r.flags,refs:references(p,r)}
        })
        const model=!!report?.sections[key]?.length
        const evidence=refs.map(x=>[x.flags.map(f=>labels[f]).join('、'),x.file,...x.refs].join(' · ')).join(' / ')
        md.push('- '+(model?'【待复核】':'')+line.text+'（'+evidence+'）')
        return {...line,refs,model}
      })
      if(!lines.length)md.push('暂无依据')
    }
    return {actor:report?.actor??'rules',at:report?.at,sections,markdown:md.join('\n')}
  },Date.now(),{readOnly:true})
}
