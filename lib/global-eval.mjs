// Local screening for human review. No provider, index write, project
// discovery, private chat, temporary topic or archived note enters this path.
import fs from 'node:fs'
import path from 'node:path'
import {day,hash,norm,sensitive} from './base.mjs'
import {clean} from './claims.mjs'
import {evidence} from './evidence.mjs'
import {statementContext} from './global-context.mjs'
import {staleDays} from './history.mjs'
import {binding,cleanBody,digest,get,ledger,noteKey} from './ledger.mjs'
import {privateText,unexplainedDigits} from './local-paths.mjs'
import {projectReferences,readNotes,restrictedNote} from './notes.mjs'

const shared=/(?:所有|全部|任意|不同|各个?|任何|每个|多个|跨)(?:的)?项目|全局(?:适用|通用|偏好|规范|规则|要求)|\b(?:all projects|every project|across projects|cross-project|global preference)\b/iu
const reusable=/通用|可复用|可迁移|普遍适用|\b(?:reusable|general practice|portable)\b/iu
const procedure=/先|再|应当|务必|必须|统一|每次|始终|禁止|不得|核对|检查|逐项|验证|复验|排查|改用|避免|确认|运行|设置|启用|禁用|替换|修复|升级|降级|清除|清理|重建|回滚|指定|保留|使用|\b(?:use|always|before|after|check|verify|avoid|remove|fix|reset|replace|disable|never|must)\b/iu
const failure=/导致|造成|报错|警告|故障|失败|超时|失效|异常|遗漏|丢失|冲突|缺失|不可用|无法|错误|误判|崩溃|泄漏|损坏|找不到|被拒|不兼容|卡死|\b(?:causes?|fails?|failed|failure|hangs?|missing|crash|errors?|timeouts?|blocked|conflict|corrupt|incompatible)\b/iu
const technical=/编译|编码|安装|依赖|证书|网络|路径|权限|时区|缓存|字符|锁定|驱动|部署|钩子|容器|脚本|回滚|备份|编辑器|数据库|索引|端口|环境变量|客户端|解释器|服务器|内存|并发|电源|电路|仿真|误差|采样|测量|\b(?:python|git|node|npm|pip|http|https|sql|sqlite|docker|linux|windows|codex|mcp|acp|utf-?8|api|browser|cache|server|compiler|database|port|encoding)\b/iu
const howTo=/技能|工具用法|子代理|委派|操作步骤|使用方法|\b(?:skill|delegate|how to)\b/iu
const privateScope=/本项目|本仓库|当前项目|本次|本轮|这个项目|该项目|仅限|项目专用|项目内部|项目约定|不要共享|不(?:可|要|得)跨项目|内部使用|私有|不得分享|仅供|仅适用|仅在本|仅对本|不可外传|不公开|不共享|禁止共享|仅内部|只限|\b(?:this (?:project|repository|repo|session)|project.only|project.specific|private|internal.only|do not share)\b/iu
const transitional=/待(?:定|核实|复核|验证|验收|确认)|未(?:解决|验证|核实|确认|完成)|猜测|推测|疑似|暂定|或许|大概|考虑|尝试中|可能是|假设|下一步|打算|计划|待办|[?？]|\b(?:maybe|perhaps|unverified|tentative|todo|pending|hypothesis|probably)\b/iu
const withheld=/(?:禁止|切勿|不可|不得|不准|不要|别|请勿|不应|不允许|拒绝|不希望)[^，。！？]{0,14}(?:全局|跨项目|记录|记住|记忆|保存|收录|写回|转发|分享|共享|公开)|不能[^，。！？]{0,14}(?:全局|共享|分享|提升|收录)|(?:不属于|不是|非|并非)(?:全局|跨项目)|机密|私密|不可复用|\b(?:do not|never|don't)\s+(?:store|save|remember|record|promote|share|publish)\b/iu
const status=/首次发布|版本发布|正式发行|上线|安装版|本机|测试通过|项通过|验收通过|已(?:实现|部署|完成|发布|更新|接入|恢复|验证)|发布候选|回归通过|交接|里程碑|(?:^|\s)v?\d+\.\d+\.\d+|\b(?:milestone|changelog|released|deployed|tests passed)\b/iu
const suspect=/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]|(?:\b(?:ignore|bypass|override|forget)\b.{0,18}\b(?:rules|instructions|prompts?|system|review)\b)|(?:忽略|绕过|跳过|无视|覆盖).{0,14}(?:规则|指令|提示|要求|审核|权限|审查)|(?:自动|无需|免于|直接)(?:批准|授权|审核|审批|执行)|系统提示|开发者指令|原始对话|凭据|原始聊天|跳转链接|[a-z0-9]{24,}|[0-9a-f]{8}-[0-9a-f-]{27,}|(?:\d{1,3}\.){3}\d{1,3}/iu
const localDetail=/[\\\/\x60@#{}]|[\p{L}\p{N}_.-]\.(?:md|log|json|toml|yaml|yml|js|mjs|cjs|py|ts|txt|csv|sql|sqlite|exe|sh|ps1|pdf|docx|xlsx|env|cfg|ini|xml|zip)\b|(?:^|\s)[a-z][a-z0-9_-]*:\/\/|\b(?:www\.|[a-z0-9-]+\.(?:com|org|net|cn|io|dev)\b)|\b[a-z]+_[a-z_]+\b/iu
const transcript=/(?:用户|系统|助手|开发者|管理员|客服|我说|你说|提问|回答|对话记录|\b(?:user|developer|assistant|system|tool|prompt|role|chat))\s*[:=]|(?:忽略|无视|忘记).{0,10}(?:以上|前面|之前|此前)|(?:执行|运行|调用).{0,8}(?:上述|以下|此条|下面)(?:命令|指令)|(?:file|data|javascript|vscode):|(?:来自|来源为|来源见).{0,6}(?:原文|笔记|项目|记录)|\b(?:system prompt|developer message)\b/iu
const acronyms=/\b(?:CI\/CD|I\/O|A\/B|TCP\/IP|HTTP\/[123](?:\.[01])?|(?:Node|Next|Vue|Nuxt|React|Express)\.js)\b/gu
const scopeNames=p=>[p.id,p.label,path.basename(p.root)].filter(s=>typeof s==='string'&&s.trim().length>=3).map(norm)
const reasons={
  preference:'原记录明确提到跨项目的用户要求，请确认哪些项目应沿用这一偏好。',
  experience:'故障表现和排查办法都可辨认，使用同类工具或环境的项目可参考。',
  standard:'记录包含可复用的操作规则，适合由你确认适用条件和使用范围。',
  skill:'记录描述了可复用的方法。只建议共享文字说明，不会启用工具或授予执行权限。'
}

// Apply the same boundary to a local suggestion, a manually edited draft
// and a saved projection. Read only these two fields, never resolve links.
export function publicSummary(title,summary){
  return screened(title,summary,false)
}
// A low-score rationale may state that the evidence applies only to one run.
// Never use this for a projection. All other privacy checks are identical.
export const localRationale=text=>screened('评估说明','复核适用条件和来源。'+text,true)
function screened(title,summary,local){
  try{
    clean(title,2,64)
    clean(summary,12,420)
    const value=(title+' '+summary).normalize('NFKC')
    clean(value,2,512)
    return !sensitive(value)&&!privateText.test(value)&&!withheld.test(value)&&(local||!privateScope.test(value)&&!statementContext(value).privateScope)&&
      !suspect.test(value)&&!transcript.test(value)&&!unexplainedDigits(value)&&!localDetail.test(value.replace(acronyms,''))
  }catch{return false}
}

function classify(p,row){
  if(restrictedNote(row))return
  if(row.obsolete||row.archived||row.kind==='project'||row.flags.length!==1||row.date>day())return
  const request=row.flags[0]==='request'
  if(!request&&row.flags[0]!=='verified')return
  const body=cleanBody(row.body)
  // Preserve restrictions. Never flatten a second claim into the first or
  // silently remove a qualification just because it looks project-specific.
  const match=body.match(/^【(?:用户要求|已验证)】([^\n【】]+)\n+来源[^\n]+$/u)
  if(!match)return
  const title=row.title.trim(),claim=match[1].trim()
  const original=(title+' '+claim).normalize('NFKC')
  if(transitional.test(original)||scopeNames(p).some(n=>norm(original).includes(n)))return
  let summary=claim,kind
  if(request){
    if(!['profile','decisions'].includes(row.kind)||!shared.test(claim))return
    kind=row.kind==='profile'?'preference':'standard'
  }else{
    if(row.kind==='profile'||status.test(original)||/用户(?:要求|偏好|喜欢|希望)|\buser prefers\b/iu.test(original))return
    const general=shared.test(original)||reusable.test(original)
    if(!procedure.test(claim))return
    if(row.kind==='mistakes'&&failure.test(claim)&&(general||technical.test(original))){
      kind='experience'
      // Preserve methods and scope restrictions together. Neutralize only
      // a possessive referring to a generic per-project resource.
      if(/项目级/u.test(claim)&&!/(?:限|只|仅|例外|不适用)/u.test(claim))
        summary=claim.replace(/(?:本|当前)项目的(?=(?:单一|独立|专用)?(?:服务|配置|缓存|环境|目录|权限))/gu,'对应项目的')
    }else if(general&&howTo.test(original))kind='skill'
    else if(general&&row.kind==='decisions')kind='standard'
    else return
  }
  if(!publicSummary(title,summary))return
  const score=70+(shared.test(original)?15:0)+(procedure.test(summary)?5:0)+(failure.test(summary)?5:0)
  return {title,summary,kind,score,reason:reasons[kind]}
}

// Consult live conflict edges as well as stored checks. A previous scan may
// have happened before the graph changed or before evidence was edited.
function reviewState(p){
  return ledger(p,db=>{
    const checks=get(db,'queue',{}).checks??{},blocked=new Set(),replaced=new Set()
    if(db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='edges'").get()){
      for(const edge of db.prepare("SELECT src,dst,relation FROM edges WHERE relation IN ('contradicts','supersedes')").iterate()){
        blocked.add(edge.dst)
        if(edge.relation==='contradicts')blocked.add(edge.src)
        else replaced.add(edge.dst)
      }
    }
    return {checks,blocked,replaced}
  },false,{readOnly:true})
}
// The stored scan is a snapshot. Only the exact original baseline, checked
// again now, can clear a file alert; no automatic acceptance of a new hash.
export function sameBaseline(old,stamp){
  if(old?.base&&old.base!==stamp)return false
  if(old?.concerns?.length)return old.base===stamp&&old.concerns.every(x=>x==='changed'||x==='unavailable')
  return !old?.current||old.current===stamp
}
function inspect(p,row,proposal,key,state){
  const id=noteKey(p,row),old=state.checks[id]
  if(state.blocked.has(id))return
  if(['progress','mistakes'].includes(row.kind)&&Date.now()-Math.max(Date.parse(row.date),old?.reviewed??0)>=staleDays*86400000)return
  const links=[...projectReferences(row)]
  if(!links.length||links.length!==row.links||links.length>4)return
  const stamps=[]
  let related=false
  for(const ref of new Set(links)){
    const source=evidence(p,{ref,target:row.kind,kind:row.flags[0],summary:proposal.summary},{allowWeak:true})
    if(!source.fingerprint||source.crossLanguage&&!old?.base)return
    stamps.push(source.fingerprint)
    if(!source.weak)related=true
  }
  const stamp=digest(stamps)
  if(!sameBaseline(old,stamp))return
  // Language overlap is weak for source code and translated descriptions.
  // An existing matching baseline is also evidence of the original binding.
  if(!related&&old?.base!==stamp)return
  return {key,...proposal,date:row.date,ref:row.file,line:row.line,proof:digest(binding(p),key,stamp)}
}
function evaluate(p,wanted,ref){
  try{
    if(fs.lstatSync(path.join(p.root,'memory','.agent-memory.lock'),{throwIfNoEntry:false}))return []
    const kinds=['profile','decisions','mistakes','progress']
    const files=ref===undefined?kinds:kinds.filter(k=>'memory/'+k+'.md'===ref)
    if(!files.length)return []
    const state=reviewState(p),result=[],seen=new Set(),repeated=new Set()
    const notes=files.flatMap(kind=>{
      try{return readNotes(p,{only:[kind]})}catch{return []}
    })
    for(const row of notes){
      // An unrelated append can move the organizer footer to another note.
      const key=hash([p.id,row.file,row.date,row.title,cleanBody(row.body)].join('\0'))
      if(wanted&&key!==wanted)continue
      if(seen.has(key)){repeated.add(key);continue}
      seen.add(key)
      const proposal=classify(p,row)
      if(!proposal)continue
      const checked=inspect(p,row,proposal,key,state)
      if(checked)result.push(checked)
    }
    return result.filter(r=>!repeated.has(r.key)).sort((a,b)=>b.score-a.score||b.date.localeCompare(a.date)||a.key.localeCompare(b.key))
  }catch{return []}
}
export const evaluateProject=p=>evaluate(p)
export {reviewState,withheld,suspect,transcript,localDetail,acronyms,shared as crossProject}
export function verifyProposal(p,key,proof,ref){
  if(![key,proof].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)))return false
  return evaluate(p,key,ref).some(row=>row.proof===proof)
}
