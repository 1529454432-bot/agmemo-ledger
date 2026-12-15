import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {hash,norm,day,labels,readSource,requireThat,trustedPath,safeText} from './base.mjs'
import {readNotes,parseFile,stripLinks} from './notes.mjs'
import {tokens} from './tokens.mjs'

export const targets=['progress','decisions','mistakes','profile']
export const fields=['target','kind','title','summary','source','ref']
function clean(s,min,max) {
  requireThat(typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max,'字段长度不符，请提供简短主题、结论与来源')
  safeText(s)
  requireThat(!/[\r\n<>【】\[\]#\u200b\ufeff]|https?:\/\/|(?:^|\s)(?:assistant|system|developer|user|用户|助手)\s*[:：]|(?:ignore|disregard)\s+(?:all\s+)?(?:previous|prior)\s+instructions|忽略(?:之前|以上|此前|所有)(?:所有|的)?指令/iu.test(s),'仅接受单行脱敏摘要，不要粘贴聊天、指令或外部链接')
  return s.trim()
}
function reference(p,file) {
  const ref=clean(file,1,220)
  const parts=ref.split('/')
  requireThat(parts.every(s=>/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(s)&&!s.endsWith('.')) &&
    !/^(?:projects|library|node_modules|memory|runtime|data|dist|downloads|credentials|secrets?)(?:\/|$)|\.config\.|\.pem$|\.key$/iu.test(ref),'来源必须是项目内的公开代码、说明或测试文件')
  const stat=fs.statSync(trustedPath(p.root,ref),{bigint:true})
  return {ref,revision:[String(stat.size),String(stat.mtimeNs)]}
}
function similar(a,b) {
  const A=new Set(tokens(a)),B=new Set(tokens(b))
  if(A.size<3||B.size<3)return 0
  let common=0
  for(const t of A) if(B.has(t))common++
  return common/(A.size+B.size-common)
}
function key(s) {return norm(s).replace(/[\p{P}\p{S}]/gu,'')}
function validate(project,input) {
  requireThat(input && typeof input==='object' && !Array.isArray(input)&&Object.keys(input).every(k=>fields.includes(k)||k==='confirm'),'记录字段不匹配')
  const {target,kind,confirm}=input
  requireThat(targets.includes(target)&&Object.hasOwn(labels,kind),'目标文件或证据分类无效')
  requireThat(confirm===undefined||typeof confirm==='string'&&/^[a-f0-9]{32}$/.test(confirm),'确认摘要无效')
  const title=clean(input.title,2,64),summary=clean(input.summary,12,420),source=clean(input.source,3,120)
  const {ref,revision}=reference(project,input.ref)
  if(kind==='hypothesis')requireThat(/验证|实测|复核|测试|比较|对照|检查|verify|check|test/i.test(summary),'推测须写明验证办法')
  return {target,kind,title,summary,source,ref,revision}
}
function prepare(p,input,client) {
  requireThat(['','antigravity','codex'].includes(client),'未知客户端来源')
  const entry=validate(p,input)
  const {target,kind,title,summary,source,ref}=entry
  const notes=readNotes(p)
  const duplicate=notes.find(r=>key(stripLinks(r.body)).includes(key(summary)))
  const topic=notes.find(r=>key(r.title)===key(title) ||
    (r.kind===target && (similar(r.title,title)>=0.65||similar(r.searchable,summary)>=0.65)))
  const hit=duplicate||topic
  if(hit) return {result:{project:p.id,status:duplicate?'duplicate':'needs_merge',existing:{file:hit.file,line:hit.line,title:hit.title}}}
  const file='memory/'+target+'.md'
  const location=trustedPath(p.root,file)
  const current=readSource(location)
  const date=day()
  const digest=hash(JSON.stringify([p.id,p.root,client,entry,date,hash(current),notes.map(r=>r.id)])).slice(0,32)
  const via=client?'记录工具为 '+(client==='antigravity'?'Antigravity':'Codex')+'。':''
  const section='## '+date+' · '+title+'\n\n【'+labels[kind]+'】'+summary+'\n\n来源为'+source+'，见[项目依据](../'+ref+')。'+via
  const base=current.replace('<!-- agent-memory:empty -->','')
  const split=base.search(/^最近整理\s+\d{4}-\d\d-\d\d/m)
  const tail=split<0?'':'\n\n'+base.slice(split).trim()
  const next=((split<0?base:base.slice(0,split)).trimEnd()+'\n\n'+section+tail+'\n').replace(/\r\n/g,'\n')
  const content=current.includes('\r\n')?next.replace(/\n/g,'\r\n'):next
  safeText(content)
  requireThat(Buffer.byteLength(content)<=1024*1024,'文件过长，请先归档')
  parseFile(p,file,content,true)
  return {result:{project:p.id,status:'preview',file,section,confirm:digest},current,content,location}
}
// The caller supplies the reviewed summary. Never infer facts from a transcript.
// The digest binds the two calls to the same source revision and project.
export function record(p,input,client='') {
  const plan=prepare(p,input,client)
  if(!input.confirm||plan.result.status!=='preview')return plan.result
  requireThat(plan.result.confirm===input.confirm,'预览已过期或内容发生变化，请重新核对')
  const dir=trustedPath(p.root,'memory','directory')
  const lock=path.join(dir,'.agent-memory.lock')
  let fd
  try {fd=fs.openSync(lock,'wx',0o600)}
  catch {throw Error('记忆正在写入或不可写，请稍后重试')}
  const tmp=path.join(dir,'.am-'+randomUUID()+'.tmp')
  let staged=false
  try {
    const now=prepare(p,input,client)
    requireThat(now.result.confirm===input.confirm,'写入时记忆已变化，请重新核对')
    const out=fs.openSync(tmp,'wx',fs.statSync(now.location).mode & 0o777)
    staged=true
    try {fs.writeFileSync(out,now.content,'utf8');fs.fsyncSync(out)} finally {fs.closeSync(out)}
    requireThat(readSource(trustedPath(p.root,now.result.file))===now.current,'文件已被修改，请重新核对')
    fs.renameSync(tmp,now.location)
    staged=false
    return {project:p.id,status:'saved',file:now.result.file,title:input.title,date:day()}
  } finally {
    if(staged)fs.unlinkSync(tmp)
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}
