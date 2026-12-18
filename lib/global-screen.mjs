// Read-only input to the AI bound to the source project. Nothing returned
// here is a shareable projection or an instruction to that client.
import fs from 'node:fs'
import path from 'node:path'
import {day,labels,norm,sensitiveContent,trustedPath,validDate} from './base.mjs'
import {clean} from './claims.mjs'
import {evidence} from './evidence.mjs'
import {acronyms,localDetail,reviewState,suspect,transcript,withheld} from './global-eval.mjs'
import {staleDays} from './history.mjs'
import {binding,cleanBody,digest,noteKey,assessmentKey} from './ledger.mjs'
import {hasLocalPath,maskLocalPaths,privateText,unexplainedDigits} from './local-paths.mjs'
import {parseFile,projectReferences} from './notes.mjs'

const kinds=['profile','decisions','mistakes','progress']
const codes={
  ELIGIBLE:'依据已核对，可在来源项目内评估可复用性。',
  MALFORMED:'小节的日期、标题、分类或来源格式不完整，请在来源项目核对。',
  DUPLICATE:'同一条原文出现多次，请先在来源项目去重。',
  PRIVATE:'原记录限制了使用范围或明确拒绝共享。',
  SENSITIVE:'原记录或依据含敏感信息、指令、链接或无法安全去除的本地细节。',
  UNVERIFIED:'缺少可单独核对的已验证结论或明确用户要求，不能提升推测或未决事项。',
  CONFLICT:'记录存在冲突、已被取代或仍有待处理的复核问题。',
  STALE:'记录已到复核期限或日期在未来，请先在来源项目核实。',
  INVALID_REFERENCE:'缺少有效的项目内依据，或依据已无法读取。',
  SOURCE_CHANGED:'来源文件已变化，请先在来源项目重新核实结论。',
  SOURCE_UNRELATED:'至少一条结论未匹配到可核对的依据。'
}
const restricted=/私有|内部使用|仅内部|仅供内部|项目(?:内部|专用)|不可外传|不公开|不共享|(?:仅|只)(?:供|限|适用|在|对|用于|允许|可|能|作|为|针对).{0,6}(?:项目|仓库|团队|内部|个人|本人)|\b(?:private|internal.only|project.only|project.specific|only (?:in|for) this (?:project|repository|repo))\b/iu
const tentative=/待(?:定|核实|复核|验证|验收|确认)|未(?:解决|验证|核实|确认)|猜测|推测|疑似|暂定|或许|大概|尝试中|可能是|假设|下一步|打算|待办|[?？]|\b(?:maybe|perhaps|unverified|tentative|todo|pending|hypothesis|probably)\b/iu
const types=new Map(Object.entries(labels).map(([k,v])=>[v,k]))
const blocked=(meta,code)=>({...meta,status:'blocked',code,reason:codes[code]})

// readNotes normally validates an entire file at once. Here a single bad
// section must not suppress its neighbours, nor expose their raw content.
function sections(p,category){
  const ref='memory/'+category+'.md',file=trustedPath(p.root,ref)
  if(fs.statSync(file).size>1024*1024)return []
  const text=new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(file))
  const parts=text.split(/(?=^##\s)/gmu),result=[]
  let line=1
  for(const section of parts){
    const start=line
    line+=(section.match(/\n/g)??[]).length
    if(!section.startsWith('##'))continue
    let row
    try{[row]=parseFile(p,ref,section)}catch{}
    if(row?.obsolete)continue
    const date=row?.date??section.match(/^## +(\d{4}-\d\d-\d\d)/u)?.[1]
    // Keep the exact original identity, independent of presentation, line
    // number, AI version and the moving organizer footer.
    const key=row?assessmentKey(p,row):digest(p.id,ref,section)
    const meta={key,proof:digest(binding(p),key,digest([])),ref,line:start,date:validDate(date)?date:'',category}
    result.push({row,meta})
  }
  return result
}

function projectNames(p){
  return [...new Set([p.id,p.label,path.basename(p.root)].filter(s=>typeof s==='string'&&s.trim().length>=3)
    .map(s=>s.trim().normalize('NFKC')))].sort((a,b)=>b.length-a.length)
}
function maskNames(p,field){
  for(const name of projectNames(p))field=field.replace(new RegExp(name.replace(/[.*+?^{}$()|[\]\\]/gu,'\\$&'),'giu'),'来源项目')
  return field
}
function sanitize(p,field,max){
  let s=field.trim()
  if(hasLocalPath(s.normalize('NFKC'))){
    s=maskLocalPaths(s)
    if(!s)return
  }
  s=maskNames(p,s)
  if(projectNames(p).some(name=>norm(s).includes(norm(name))))return
  const flat=s.normalize('NFKC')
  if(localDetail.test(flat.replace(acronyms,''))||suspect.test(flat)||transcript.test(flat)||unexplainedDigits(flat))return
  try{clean(flat,2,max);return clean(s,2,max)}catch{}
}
function extract(p,row){
  const body=cleanBody(row.body)
  const original=(row.title+'\n'+body).normalize('NFKC')
  const scope=original.replace(/\]\([^()\n]*\)/gu,']')
  if(withheld.test(original)||restricted.test(scope)||restricted.test(maskNames(p,scope)))return {code:'PRIVATE'}
  if(sensitiveContent(original)||privateText.test(original)||suspect.test(original.replace(/\n/gu,' ')))return {code:'SENSITIVE'}
  // Older notes put the source after prose in the same paragraph. Keep
  // unlabelled extra paragraphs as constraints, never as additional facts.
  const lines=body.replace(/。(?=来源[^\n]*\]\()/gu,'。\n').split(/\n+/u)
  const source=lines.findIndex(s=>/^来源.+/u.test(s))
  if(source<1||lines.length>8)return {code:'MALFORMED'}
  lines.splice(source,1)
  const title=sanitize(p,row.title,180)
  if(!title)return {code:'SENSITIVE'}
  const facts=[],limits=[],claims=[]
  for(const [i,line] of lines.entries()){
    const match=line.match(/^【([^【】]+)】([^【】]+)$/u)
    if(i&&!match&&!/[【】]/u.test(line)){
      const limit=sanitize(p,line,420)
      if(!limit)return {code:'SENSITIVE'}
      limits.push(limit)
      continue
    }
    const kind=types.get(match?.[1])
    if(!kind)return {code:'MALFORMED'}
    if(kind==='hypothesis'||kind==='open'||kind==='verified'&&tentative.test(match[2]))return {code:'UNVERIFIED'}
    const text=sanitize(p,match[2],420)
    if(!text)return {code:'SENSITIVE'}
    if(kind==='limitation')limits.push(text)
    else facts.push({index:i+1,kind,text})
    claims.push({kind,summary:match[2].trim()})
  }
  if(!facts.length)return {code:'UNVERIFIED'}
  return {title,facts,limits,claims}
}

function inspect(p,{row,meta},state){
  if(!row)return blocked(meta,'MALFORMED')
  const id=noteKey(p,row),old=state.checks[id]
  if(state.blocked.has(id)||old?.concerns?.length)return blocked(meta,'CONFLICT')
  if(row.date>day()||['progress','mistakes'].includes(row.kind)&&
    Date.now()-Math.max(Date.parse(row.date),old?.reviewed??0)>=staleDays*86400000)return blocked(meta,'STALE')
  const {code,title,facts,limits,claims}=extract(p,row)
  if(code)return blocked(meta,code)
  const links=[...projectReferences(row)]
  if(!links.length||links.length!==row.links||links.length>4)return blocked(meta,'INVALID_REFERENCE')
  const stamps=[],matched=new Set()
  for(const ref of new Set(links)){
    let fingerprint
    for(const claim of claims){
      const source=evidence(p,{ref,...claim},{allowWeak:true})
      if(source.code==='SOURCE_UNRELATED')continue // Another cited range may cover this fact.
      if(!source.fingerprint)return blocked(meta,source.code==='SENSITIVE_RECORD'?'SENSITIVE':'INVALID_REFERENCE')
      if(fingerprint&&source.fingerprint!==fingerprint)return blocked(meta,'SOURCE_CHANGED')
      fingerprint=source.fingerprint
      if(!source.weak)matched.add(claim)
    }
    if(!fingerprint)return blocked(meta,'SOURCE_UNRELATED')
    stamps.push(fingerprint)
  }
  const stamp=digest(stamps)
  meta={...meta,proof:digest(binding(p),meta.key,stamp)}
  if(old?.base&&old.base!==stamp||old?.current&&old.current!==stamp)return blocked(meta,'SOURCE_CHANGED')
  // An unchanged baseline can bind a translated summary to a whole file.
  // A precise line selection must always support the cited claims itself.
  const precise=links.some(x=>x.includes('#L'))
  if((precise||old?.base!==stamp)&&claims.some(c=>!matched.has(c)&&(precise||c.kind!=='limitation')))return blocked(meta,'SOURCE_UNRELATED')
  return {...meta,status:'eligible',code:'ELIGIBLE',reason:codes.ELIGIBLE,title,facts,limits}
}
function screen(p,key,ref){
  try{
    if(fs.lstatSync(path.join(p.root,'memory','.agent-memory.lock'),{throwIfNoEntry:false}))return []
    trustedPath(p.root,'memory','directory')
    const state=reviewState(p),result=[]
    for(const kind of kinds){
      if(ref!==undefined&&ref!=='memory/'+kind+'.md')continue
      let entries
      try{entries=sections(p,kind)}catch{continue}
      const seen=new Set(),repeated=new Set()
      for(const {meta} of entries){
        if(seen.has(meta.key))repeated.add(meta.key)
        seen.add(meta.key)
      }
      for(const entry of entries){
        const {meta}=entry
        if(key&&meta.key!==key)continue
        if(repeated.has(meta.key)){result.push(blocked(meta,'DUPLICATE'));continue}
        try{result.push(inspect(p,entry,state))}catch{result.push(blocked(meta,'MALFORMED'))}
      }
    }
    return result
  }catch{return []}
}
export const screenProject=p=>screen(p)
export function verifyScreen(p,key,proof,ref){
  if(![key,proof].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x))||
    !kinds.some(k=>ref==='memory/'+k+'.md'))return false
  return screen(p,key,ref).some(r=>r.status==='eligible'&&r.proof===proof)
}
