import fs from 'node:fs'
import {explain} from './rejections.mjs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {hash,norm,day,labels,readSource,requireThat,trustedPath,safeText} from './base.mjs'
import {readNotes,parseFile,stripLinks,projectReferences} from './notes.mjs'
import {tokens} from './tokens.mjs'
import {assess,isFinding,advisory,clean,recordReference,evidence,sourceHash} from './evidence.mjs'
import {readClaims,linesOf,exactText} from './claims.mjs'
export {clean,recordReference}
import {digest,noteKey,versionedReplace,undoPlan,cleanBody,assessmentKey} from './ledger.mjs'

export const targets=['progress','decisions','mistakes','profile']
// A convention is indexed with project decisions, including on older installations.
export const recordTargets=[...targets,'convention']
export const recordTarget=target=>target==='convention'?'decisions':target
export const fields=['target','kind','title','summary','source','ref']
export const allowedFields=[...fields,'verify','claims']
function similar(a,b) {
  const A=new Set(tokens(a)),B=new Set(tokens(b))
  if(A.size<3||B.size<3)return 0
  let common=0
  for(const t of A) if(B.has(t))common++
  return common/(A.size+B.size-common)
}
function key(s) {return norm(s).replace(/[\p{P}\p{S}]/gu,'')}
function validate(project,input) {
  requireThat(input && typeof input==='object' && !Array.isArray(input)&&Object.keys(input).every(k=>allowedFields.includes(k)||k==='confirm'||k==='review'),'记录字段不匹配')
  const {target,kind,confirm}=input
  requireThat(recordTargets.includes(target)&&Object.hasOwn(labels,kind)&&
    (target!=='convention'||kind==='request'),'目标文件或证据分类无效')
  requireThat(confirm===undefined||typeof confirm==='string'&&/^[a-f0-9]{32}$/.test(confirm),'确认摘要无效')
  requireThat(input.review===undefined||confirm&&input.review==='checked','风险复核只随确认提交')
  const title=clean(input.title,2,64),summary=clean(input.summary,12,420),source=clean(input.source,3,120)
  const {ref,revision}=recordReference(project,input.ref)
  return {target:recordTarget(target),kind,title:target==='convention'?'项目约定 · '+title:title,summary,source,ref,revision,...readClaims(input)}
}
export function prepare(p,input,client,scope={}) {
  requireThat(['','antigravity','codex'].includes(client),'未知客户端来源')
  const entry=validate(p,input)
  if(input.target==='convention')requireThat(scope.confirmedConvention===true,'项目约定需要本轮明确采纳或本地人工确认')
  const {target,title,summary,source,ref}=entry
  const assessment=isFinding(entry)?assess(p,entry,scope.intent):evidence(p,entry,{allowWeak:true})
  requireThat(!assessment.code,assessment.code==='SENSITIVE_RECORD'?'疑似敏感字段，不能引用此依据':
    assessment.code==='SOURCE_UNRELATED'?'引用的行范围不足以核对这项结论':'来源必须是项目内可读取的非空文本文件')
  requireThat(!scope.fingerprint||assessment.fingerprint===scope.fingerprint,'预览已过期，来源已变化')
  entry.fingerprint=assessment.fingerprint
  entry.risks=assessment.risks
  const notes=readNotes(p)
  const lines=linesOf(entry)
  const duplicate=notes.find(r=>{
    const saved=stripLinks(r.body).split(/\n+来源/)[0].split(/\n+/u).map(exactText)
    return lines.every(line=>saved.includes(exactText(line)))
  })
  const topic=notes.find(r=>key(r.title)===key(title)||key(stripLinks(r.body)).includes(key(summary))||
    (r.kind===target && (similar(r.title,title)>=0.65||similar(r.searchable,summary)>=0.65)))
  const hit=duplicate||topic
  if(hit) return {result:{project:p.id,status:duplicate?'duplicate':'needs_merge',help:explain(duplicate?'DUPLICATE':'NEEDS_MERGE'),existing:{file:hit.file,line:hit.line,title:hit.title}}}
  const file='memory/'+target+'.md'
  const location=trustedPath(p.root,file)
  const current=readSource(location)
  const date=day()
  const confirm=hash(JSON.stringify([p.id,p.root,client,entry,date,hash(current),notes.map(r=>r.id),scope.binding??null])).slice(0,32)
  const via=client?'记录工具为 '+(client==='antigravity'?'Antigravity':'Codex')+'。':''
  const section='## '+date+' · '+title+'\n\n'+lines.join('\n\n')+'\n\n来源为'+source+'，见[项目依据](../'+ref+')。'+via
  const base=current.replace('<!-- agent-memory:empty -->','')
  const split=base.search(/^最近整理\s+\d{4}-\d\d-\d\d/m)
  const nl=current.match(/\r?\n/u)?.[0]??'\n'
  const tail=split<0?'':nl+nl+base.slice(split).trim()
  const content=(split<0?base:base.slice(0,split)).trimEnd()+nl+nl+section.replaceAll('\n',nl)+tail+nl
  safeText(content)
  requireThat(Buffer.byteLength(content)<=1024*1024,'文件过长，请先归档')
  // Older broken references belong to source review. A new append must
  // validate its own links and keep every preceding section intact.
  const row=parseFile(p,file,section,true)[0]
  requireThat(parseFile(p,file,content).at(-1)?.title===row.title,'新增小节位置无效')
  if(input.confirm)scope.captureKey?.(assessmentKey(p,row))
  const baseline=entry.fingerprint?{key:noteKey(p,row),stamp:digest([entry.fingerprint])}:undefined
  return {baseline,result:{project:p.id,status:'preview',file,section,confirm,...advisory(entry.risks)},current,content,location}
}
// The caller supplies the reviewed summary. Never infer facts from a transcript.
// The digest binds the two calls to the same source revision and project.
export function record(p,input,client='',scope) {
  const plan=()=>{
    let prepared
    try{prepared=prepare(p,input,client,scope)}
    catch(error){
      // Only before a write, with an independently verified source change.
      const result=scope?.recheckSource?.()
      if(result)return {result}
      throw error
    }
    const {result}=prepared
    if(input.confirm&&input.review!=='checked'&&result.reviewRequired){
      requireThat(result.confirm===input.confirm,'预览已过期或内容发生变化，请重新核对')
      return {result:{project:p.id,status:'review',help:explain('REVIEW_REQUIRED','review'),risks:result.risks,message:'风险尚未确认，未写入。请在写回诊断中复核，本轮不重试。'}}
    }
    return prepared
  }
  return commitSection(p,input.confirm,plan,input.title,{actor:client||'cli',op:'append'})
}
export const undo=(p,id,confirm)=>commitSection(p,confirm,()=>undoPlan(p,id),null,{op:'undo'})
// Raw Markdown edits and undo do not go through prepare(). Bind the
// affected selectors to the same complete source revisions as an append.
function bindEditedRanges(p,plan,op){
  if(!['edit','undo'].includes(op)||!/#L\d/u.test(plan.content))return plan
  const file=plan.result.file
  const prior=new Map()
  for(const row of parseFile(p,file,plan.current))prior.set(row.id,(prior.get(row.id)??0)+1)
  const stamps=[]
  for(const row of parseFile(p,file,plan.content)){
    if(prior.get(row.id)){
      prior.set(row.id,prior.get(row.id)-1)
      continue
    }
    // A second labeled finding must not borrow matching words from the
    // first. Undo preserves the original wording, including merged notes.
    const text=stripLinks(cleanBody(row.body).split(/\n+来源/u)[0])
    const [summary,...rest]=text.split(/【(?:失效|已验证|用户要求|推测|局限性|未解决)】/u).map(s=>s.trim()).filter(Boolean)
    const claims=rest.map(text=>({text}))
    const refs=[...new Set(projectReferences(row))]
    for(const ref of refs){
      if(!ref.includes('#'))continue
      requireThat(op==='undo'||summary,'请填写可以核对的结论')
      const fingerprint=op==='edit'?evidence(p,{ref,summary,claims}).fingerprint:sourceHash(p,ref)
      requireThat(fingerprint,'行范围无效、含敏感内容或不足以核对结论')
      stamps.push(fingerprint)
      if(op==='edit'&&refs.length===1)plan.baseline={key:noteKey(p,row),stamp:digest([fingerprint])}
    }
  }
  if(stamps.length)plan.result.confirm=digest(plan.result.confirm,stamps).slice(0,32)
  return plan
}
// The interactive editor and append-only MCP writer share the lock and
// recheck both the preview and original bytes immediately before replacing.
export function commitSection(p,confirm,preparePlan,title,audit={}){
  const checkedPlan=()=>bindEditedRanges(p,preparePlan(),audit.op)
  if(!confirm)return checkedPlan().result
  // A confirmation must not read through a concurrent atomic replacement.
  // Validate its digest against the current bytes only after taking the lock.
  const dir=trustedPath(p.root,'memory','directory')
  const lock=path.join(dir,'.agent-memory.lock')
  let fd
  try {fd=fs.openSync(lock,'wx',0o600)}
  catch {throw Error('记忆正在写入或不可写，请稍后重试')}
  const tmp=path.join(dir,'.am-'+randomUUID()+'.tmp')
  let staged=false
  try {
    const now=checkedPlan()
    if(now.result.status!=='preview')return now.result
    requireThat(now.result.confirm===confirm,'预览已过期或内容发生变化，请重新核对')
    // readSource strips the UTF-8 marker for Markdown parsing. Preserve
    // that marker on disk without changing the preview or section hashes.
    const original=fs.statSync(now.location)
    const marker=original.size===Buffer.byteLength(now.current)+3?'\ufeff':''
    requireThat(Buffer.byteLength(marker+now.content)<=1024*1024,'文件过长，请先归档')
    const out=fs.openSync(tmp,'wx',original.mode & 0o777)
    staged=true
    try {fs.writeFileSync(out,marker+now.content,'utf8');fs.fsyncSync(out)} finally {fs.closeSync(out)}
    requireThat(readSource(trustedPath(p.root,now.result.file))===now.current,'文件已被修改，请重新核对')
    const version=versionedReplace(p,now,tmp,{title:title||now.title,...audit})
    staged=false
    return {project:p.id,status:'saved',file:now.result.file,title:title||now.title,date:day(),version}
  } finally {
    if(staged)fs.unlinkSync(tmp)
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}
