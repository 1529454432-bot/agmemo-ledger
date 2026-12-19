import path from 'node:path'
import {norm,validDate,types,requireThat,safeText,day,trustedPath,readSource} from './base.mjs'
import {indexed} from './store.mjs'
import {queryPlan} from './tokens.mjs'
import {getEncoder,dot,dimension} from './embed.mjs'
import {readNotes,restrictedNote} from './notes.mjs'
import {uncertain,settled} from './claims.mjs'
import {reviewFlags,reasonText} from './history.mjs'
import {noteKey} from './ledger.mjs'
import {sharedRecall,sharedText,sessionPreferences} from './global-memory.mjs'

export function validateQuery(options) {
  const {query,limit=5,from,to,kind,mode='hybrid',archive=false}=options
  requireThat(typeof query==='string'&&query.trim().length>0&&query.length<=1500,'查询需为 1 至 1500 个字符')
  requireThat(Number.isInteger(limit)&&limit>=1&&limit<=10,'返回条数应为 1 到 10')
  requireThat((from===undefined||validDate(from))&&(to===undefined||validDate(to))&&!(from&&to&&from>to),'日期范围无效')
  requireThat(typeof archive==='boolean' && (!kind||(!archive&&types.includes(kind))),'范围或分类无效')
  requireThat(options.confidence===undefined||['all','verified','uncertain'].includes(options.confidence),'可信度筛选无效')
  requireThat(['hybrid','keyword','vector'].includes(mode),'检索方式无效')
}
function lexRanks(db,words) {
  if(!words.length)return new Map()
  const expr=words.map(w=>'"'+w+'"').join(' OR ')
  const rows=db.prepare('SELECT id, bm25(terms,0,3,1) AS s FROM terms WHERE terms MATCH ? ORDER BY s ASC,id').all(expr)
  return new Map(rows.map(r=>[r.id,-r.s]))
}
function fuse(rows,key,weight) {
  let rank=0
  for(const row of rows.filter(r=>r[key]>0).sort((a,b)=>b[key]-a[key]||b.date.localeCompare(a.date))) {
    row.score+=weight*12/(12+rank++)
  }
}
function sameScope(row,p) {
  requireThat(row.project===p.id,'索引项目不匹配')
  safeText(row.title+'\n'+row.body)
  return row
}
export async function search(p,opts) {
  validateQuery(opts)
  const {query,mode='hybrid',archive=false,kind,limit=5,from='0001-01-01',to='9999-12-31',runtime}=opts
  const plan=queryPlan(p,query)
  const result=await indexed(p,{archive,lexical:mode==='keyword',runtime},async(db,state)=>{
    let qvec,encode
    if(mode!=='keyword' && state.embedded) {
      try {
        encode=await getEncoder(runtime??path.join(p.base,'runtime'),p,archive)
        qvec=await encode(query.trim())
      }
      catch { state.reason='本地向量计算不可用，已回退到关键词与同义词' }
    }
    if(mode==='vector')requireThat(qvec,'向量模型不可用，请核对安装')
    const names=mode==='vector'?[]:[...new Set(query.match(/[a-z0-9_-]+\.[a-z][a-z0-9]{0,8}\b/gi)??[])].slice(0,8)
    const flagsById=archive?new Map():reviewFlags(p)
    if(!flagsById)state.reason=[state.reason,'复核状态暂不可用，请核对原文。'].filter(Boolean).join(' ')
    const rows=db.prepare('SELECT id,date,kind,title,search,json_extract(detail,\'$.flags\') AS flags,vec'+(names.length||flagsById?.size?',detail':'')+' FROM notes WHERE date>=? AND date<=? AND (? IS NULL OR kind=?)').all(from,to,kind??null,kind??null)
      .filter(row=>{
        const flags=JSON.parse(row.flags)
        if(flagsById?.size)row.concerns=flagsById.get(noteKey(p,JSON.parse(row.detail)))
        row.settled=settled(flags)
        if(opts.automatic&&!row.settled)return false
        if(opts.confidence==='verified')return !!flagsById&&!row.concerns&&flags.length===1&&flags[0]==='verified'
        return opts.confidence!=='uncertain'||!!row.concerns||uncertain(flags)
      })
    const lex=mode==='vector'?new Map():lexRanks(db,plan.raw)
    const aliases=mode==='vector'?new Map():lexRanks(db,plan.expanded)
    const version=plan.exact.match(/(?:试玩版|版本|alpha)\d+(?:\.\d+)*/u)?.[0]
    // Long questions often have accidental two-character overlaps at Chinese word boundaries.
    const frequency=new Map()
    for(const word of plan.raw)frequency.set(word,rows.reduce((n,r)=>n+Number(r.search.toLowerCase().includes(word)),0))
    const ranked=rows.filter(r=>!version||norm(r.search).includes(version)).map(row=>{
      const n=norm(row.search),title=norm(row.title)
      const vec=row.vec
      const sim=qvec && vec?.byteLength===dimension*4 ? dot(qvec,new Float32Array(vec.buffer.slice(vec.byteOffset,vec.byteOffset+vec.byteLength))) : 0
      const reference=names.length>0 && names.some(name=>row.detail.toLowerCase().includes(name.toLowerCase()))
      const direct=mode!=='vector' && plan.exact.length>=2 && n.includes(plan.exact)
      const groupHits=mode==='vector'?0:plan.groups.filter(group=>group.some(w=>n.includes(w))).length
      const titleHits=mode==='vector'?0:plan.groups.filter(group=>group.some(w=>title.includes(w))).length
      const matchedTerms=plan.raw.filter(t=>n.includes(t))
      const substantial=matchedTerms.filter(t=>plan.raw.length<=3||t.length>=3||
        (plan.words.some(w=>w.includes(t)) && frequency.get(t)<=Math.max(3,rows.length*0.32)))
      const count=substantial.length
      const lexical=(direct||count>0||matchedTerms.length>=3||sim>=0.52) && (count>=2||direct||
        substantial.some(t=>title.includes(t)||t.length>=3)||groupHits||plan.raw.length<=2||sim>=0.52)?lex.get(row.id)??0:0
      const synonym=groupHits>0 ? (aliases.get(row.id)??0)+groupHits+titleHits*3:0
      const priority=mode==='vector'?0:(row.kind==='mistakes'?0.14:row.kind==='decisions'?0.10:0)
      const matched=direct||lexical||synonym
      const coverage=mode==='vector'?0:Math.min(1.7,0.13*count+0.65*Math.max(0,count-1))
      const score=matched?((direct?(title.includes(plan.exact)?1.4:0.78):0)+0.37*groupHits+0.63*titleHits+priority+coverage):0
      return {settled:row.settled&&!row.concerns,concerns:row.concerns,id:row.id,title:row.title,kind:row.kind,date:row.date,lexical,synonym,sim,direct,reference,score:score+(reference?3.4:0)}
    })
    const best=Math.max(0,...ranked.map(r=>r.sim))
    const threshold=best<0.515 ? 0.515 : Math.max(0.49,best-0.055)
    const hasFocus=ranked.some(r=>r.direct||r.synonym)
    for(const r of ranked) {
      r.semantic=r.sim>=threshold&&(!hasFocus||r.lexical||r.synonym||r.sim>=0.58)?r.sim:0
      if(r.semantic)r.score+=(r.sim-0.5)*1.9
    }
    // A close pair of passages can have very different headings. Only rerank
    // near ties so we never promote a below-threshold result by its heading.
    const close=ranked.filter(r=>r.semantic && best-r.semantic<=0.035).sort((a,b)=>b.sim-a.sim).slice(0,5)
    if(close.length>1) {
      const headings=await Promise.all(close.map(async r=>dot(qvec,await encode(r.title))))
      const refined=close.map((r,i)=>({r,score:2*r.sim+headings[i]})).sort((a,b)=>b.score-a.score)
      for(let i=0;i<refined.length;i++)refined[i].r.semantic=best+(refined.length-i)*0.0001
    }
    fuse(ranked,'lexical',1)
    fuse(ranked,'synonym',0.64)
    fuse(ranked,'semantic',hasFocus?0.87:1.12)
    for(const r of ranked)if(!r.settled)r.score*=0.85
    const ordered=ranked.filter(r=>r.score>0).sort((a,b)=>b.score-a.score || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    const chosen=[]
    const seen=new Set()
    const detail=db.prepare('SELECT detail FROM notes WHERE id=?')
    for(const item of ordered){
      if(chosen.length>=limit)break
      const row=sameScope(JSON.parse(detail.get(item.id).detail),p)
      if((opts.automatic||opts.client)&&restrictedNote(row))continue
      if(seen.has(row.canonical))continue
      if(chosen.length && item.score<ordered[0].score*0.34) continue
      seen.add(row.canonical)
      const via=[item.reference?'来源':'',item.direct?'原词':'',item.lexical?'全文':'',item.synonym?'同义':'',item.semantic?'语义':''].filter(Boolean)
      chosen.push({id:row.id,project:p.id,date:row.date,kind:row.kind,title:row.title,flags:row.flags,...item.concerns?{concerns:item.concerns}:{},
        file:row.file,line:row.line,body:row.body,obsolete:row.obsolete,via,
        score:Number(item.score.toFixed(3)),similarity:qvec?Number(item.sim.toFixed(4)):null})
    }
    return {project:p.id,archive,used:qvec?mode:'keyword',storage:state.storage,warning:state.reason,hits:chosen}
  })
  // Keep reviewed, project-authorized summaries out of the private index.
  const shared=sharedRecall(p,opts)
  if(shared.length)result.shared=shared
  return result
}
export function context(p) {
  const docs=readNotes(p,{only:['project','progress']})
  const progress=docs.some(r=>r.kind==='progress')?docs.filter(r=>r.kind==='progress').map(r=>r.body).join('\n'):readSource(trustedPath(p.root,'memory/progress.md'))
  const match=progress.match(/^最近整理\s+(\d{4}-\d\d)-\d\d/m)
  const hits=docs.filter(r=>settled(r.flags)&&!restrictedNote(r)).sort((a,b)=>a.kind!==b.kind?(a.kind==='project'?-1:1):
    a.kind==='progress'?b.date.localeCompare(a.date)||b.line-a.line:a.line-b.line)
  const flagsById=reviewFlags(p)
  if(flagsById?.size)for(const r of hits){
    const concerns=flagsById.get(noteKey(p,r))
    if(concerns)r.concerns=concerns
  }
  const shared=sessionPreferences(p)
  return {project:p.id,...shared.length?{shared}:{},...flagsById?{}:{warning:'复核状态暂不可用，请核对原文。'},reviewDue:match?.[1]!==day().slice(0,7),hits}
}
const typeTitles={project:'目标',progress:'进度',profile:'偏好',mistakes:'失败与修复',decisions:'决策',archive:'归档'}
export function render(result,budget=4000,{contextOnly=false}={}) {
  const shared=sharedText(result.shared,Math.floor(budget*(result.hits.length?0.4:0.9)))
  if(shared)budget-=shared.length+2
  const lines=['项目 '+result.project+(result.archive?' · 历史归档，须核对当前规则':'')]
  if(result.reviewDue)lines.push('本月待复核重复、失效和归档记录。')
  if(result.warning)lines.push(result.warning)
  if(!result.hits.length)lines.push(shared?'本项目未匹配到相关笔记。':'未找到足够相关的记录。')
  for(const row of result.hits) {
    const via=row.via && !contextOnly?' · '+row.via.join('+'):''
    const notice=row.concerns?.length?'【待复核】'+reasonText(row.concerns)+'。\n':''
    const prefix='\n['+typeTitles[row.kind]+' · '+row.date+via+'] '+row.title+' ('+row.file+'#L'+row.line+')\n'+notice
    const left=budget-lines.join('\n').length-prefix.length-2
    if(left<35)break
    if(row.body.length>left&&(notice||uncertain(row.flags??[]))){
      const hint='含局限或待核实内容，请查看完整记录。'
      if(hint.length<=left)lines.push(prefix+hint)
      continue
    }
    const body=row.body.length<=left?row.body:row.body.slice(0,left-1)+'…'
    lines.push(prefix+body)
  }
  return lines.join('\n').slice(0,budget)+(shared?'\n\n'+shared:'')
}
