// Store bounded labels and fingerprints, never a transcript, tool arguments,
// response text or a copy of the project evidence. A hint cannot grant access.
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {claimData} from './claims.mjs'
import {safeField} from './feedback.mjs'
import {known,inputReasonText,isInputBlock} from './rejections.mjs'
import {hash,sensitive,sensitiveContent,trustedPath,categoryNames,writeRules,turnFull} from './base.mjs'
import {failedAttempt,riskLabels} from './evidence.mjs'
import {sourceRisk} from './source-range.mjs'
import {safeScores,findingScope} from './evidence-score.mjs'

const hour=3600000
export const dispositions=['saved','exists','skipped','blocked','review','missed','unknown']
export const rulesFor=p=>writeRules(p.writeback,p.category)
const targets=['progress','mistakes','decisions','profile','convention']
const reasons=['verified','test','testFailure','rootCause','choice','milestone','evidence','conflict','limit','interrupted','manual','incomplete','rule','retrospective','scope','pending','preflight']
const hard=code=>isInputBlock(code)||code==='CLIENT_DENIED'||code==='SENSITIVE_RECORD'
function inputBlock(code,reason){
  if(!isInputBlock(code))return {}
  return {inputBlocked:code,...code==='SENSITIVE_INPUT'&&inputReasonText(reason)?{inputReason:reason}:{}}
}
const eligible=s=>s.outcome&&!s.outcome.blocked&&!s.failed&&!s.choiceIssue&&!s.ended&&(!s.restriction||s.outcome.deferred)
const idFor=args=>hash(JSON.stringify([args.target,args.kind,args.title,args.summary,args.ref,...claimData(args)])).slice(0,24)
const fresh=(target,reason,status)=>({id:randomUUID(),target,reason,status})

export function capability(p,actor){
  const name=actor==='codex'?'.codex/hooks.json':'.agents/hooks.json'
  if(!fs.existsSync(p.root+'/'+name))return 'unverified'
  try{
    const file=trustedPath(p.root,name)
    if(fs.statSync(file).size>1048576)return 'unknown'
    const cfg=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
    const hooks=actor==='codex'?cfg.hooks:cfg['agent-memory']
    const has=(event,part)=>hooks?.[event]?.some(x=>x.enabled!==false&&x.matcher?.includes(part)&&x.hooks?.some(h=>
      h.enabled!==false&&h.command?.includes(actor==='codex'?'hooks.mjs':'antigravity.mjs')))
    if(!hooks||hooks.enabled===false||!has('PreToolUse','memory_record')||!has('PostToolUse','memory_record'))return 'legacy'
    return has('PostToolUse',actor==='codex'?'exec_command':'run_command')?'signals':'receipts'
  }catch{return 'unknown'}
}

// Task state is scoped to a single client session in a single project DB.
// No previous claim, invitation, preference or permission is carried forward.
export function beginOutcome(p,s,info,actor,now=Date.now()){
  delete s.fresh
  delete s.assessmentReminded
  const old=s.outcome
  if(old){
    const last=report(s)
    if(!s.ended&&last.status!=='blocked')last.status='unknown'
    s.past=[last,...(s.past??[])].filter(x=>x.at>=now-24*hour).slice(0,12)
    if(s.feedback){
      const kept=new Set(s.past.flatMap(r=>[r.id,...r.items.map(x=>x.id)]))
      for(const key of Object.keys(s.feedback))if(!kept.has(key.slice(-36)))delete s.feedback[key]
    }
  }
  // Archive the preceding receipt with its own scope before resetting it.
  delete s.privacy
  s.cacheBlocked=!!info.privacy
  if(info.privacy)s.privacy=info.privacy
  const cfg=rulesFor(p)
  const blocked=hard(info.code)
  const valid=s.task?.actor===actor&&s.task.category===p.category&&s.task.at<=now&&
    now-s.task.at<cfg.taskMinutes*60000
  const continued=!!((info.follow||info.related||info.studyLink&&s.task?.type==='research')&&valid&&!blocked)
  const deferred=continued||!!info.deferred&&!blocked
  const type=continued?s.task.type:info.researchResult||info.study?'research':info.deferred?'diagnosis':
    !info.readOnly&&!info.explicit&&!info.choiceIssue?'work':null
  if(!blocked&&type)s.task={type,category:p.category,actor,at:now,step:continued?Math.min(999,s.task.step+1):1,
    id:continued&&s.task.id?s.task.id:randomUUID()}
  else delete s.task
  s.outcome={id:randomUUID(),actor,category:p.category,at:now,continued,deferred,blocked,
    step:s.task?.step??0,task:s.task?.id,type:s.task?.type,capability:capability(p,actor),items:[],limit:cfg.maxEntries,
    reviewOnly:cfg.reviewOnly,canAssess:!!(info.query||info.privacy&&!info.readOnly)&&!blocked,potential:!!info.potential&&!blocked}
  if(blocked)Object.assign(s.outcome,inputBlock(info.code,info.inputReason))
  if(info.pathRedacted&&!blocked)s.outcome.pathRedacted=true
  if(!blocked&&s.outcome.canAssess&&!info.follow&&!info.related&&!continued&&!info.pathRedacted&&!info.privacy&&
     (info.potential||info.deferred)&&['QUESTION','NO_TASK'].includes(info.code)){
    s.outcome.findingScope=findingScope(p)
    s.outcome.assessUntil=now+cfg.taskMinutes*60000
  }
  s.client=actor
  s.ended=false
  s.expected=null
  s.held=false
  s.risks=[]
  delete s.sourceRevision
  s.done=false
  delete s.savedVersion
  s.failed=false
  s.reminded=false
  s.pending=null
  s.inspect=null;s.batch=null;s.activeSlot=null;s.reviewCount=0
  s.explicit=!!info.explicit&&!blocked&&!deferred
  s.scopes=s.explicit?info.scopes??[]:[]
  s.preferences=blocked?[]:info.preferences??[]
  delete s.preferenceReplies
  s.durable=!!info.durable&&!blocked&&!deferred
  s.choiceIssue=info.choiceIssue??null
  s.researchResult=!!info.researchResult||continued&&type==='research'
  s.restriction=info.code||s.choiceIssue||null
  s.readOnly=!!info.readOnly
  return deferred
}

export function noWriteActivity(s){
  const r=s.outcome
  return !!(s.sig&&r&&['signals','receipts'].includes(r.capability)&&!r.items?.length&&!r.refusal&&
    !s.failed&&!s.held&&!s.pending&&!s.inspect&&!s.batch&&!s.expected&&
    !(s.lastPreAt>=r.at||s.lastPostAt>=r.at)&&
    ['attempts','previews','saves','rejected'].every(key=>(s[key]??0)===s.startCounts?.[key]))
}
export function interrupt(s,clientEvent=false){
  if(clientEvent&&s.outcome?.actor==='codex'&&!s.outcome.unknown&&noWriteActivity(s))s.outcome.interrupted=true
  if(s.outcome)s.outcome.unknown=true
  delete s.task
  s.ended=true
}
export function blockTurn(s,code,inputReason){
  s.failed=true
  delete s.task
  if(!s.outcome)return
  if(['NO_TASK','QUESTION'].includes(code)&&!s.outcome.blocked)s.outcome.softRefusal=true
  else if(hard(code))delete s.outcome.pathOnly
  if(hard(code)){
    s.outcome.blocked=true
    if(!s.outcome.inputBlocked)Object.assign(s.outcome,inputBlock(code,inputReason))
  }
  if(['TOOL_ERROR','STALE_PREVIEW','STATE_UNAVAILABLE','HOOK_ERROR'].includes(code))s.outcome.unknown=true
}

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(x)
function safeItems(items){
  return items.filter(x=>uuid(x?.id)&&targets.includes(x.target)&&dispositions.includes(x.status)&&reasons.includes(x.reason))
    .map(({id,target,status,reason,version,risks,preflight,corrections,code,firstCode,field,trail,scopeChoice,limit,isolated,exposure,value,relevance,match})=>{
      const safe=Array.isArray(risks)?risks.filter(x=>typeof x==='string'&&Object.hasOwn(riskLabels,x)).slice(0,8):[]
      const audit=['ready','scope','revise','review','exists','blocked'].includes(preflight)?
      {preflight,corrections:[1,2].includes(corrections)?corrections:0,...known(code)?{code}:{},
        ...isolated===true&&status==='blocked'&&code==='SENSITIVE_RECORD'?{isolated:true}:{},
        ...sourceRisk(exposure)?{exposure}:{},
        ...!isolated?safeScores({value,relevance,match}):{},
        ...known(firstCode)?{firstCode}:{},...safeField(field)?{field}:{},
        ...['CORRECTION_DISABLED','CORRECTION_LIMIT'].includes(limit)?{limit}:{},
        ...['task','profile','sharedProfile','convention'].includes(scopeChoice)?{scopeChoice}:{},
        ...Array.isArray(trail)?{trail:trail.slice(0,2).filter(t=>known(t?.code)).map(t=>({code:t.code,...safeField(t.field)?{field:t.field}:{}}))}:{}}:{}
    return {id,target,status,reason,...audit,...uuid(version)?{version}:{},...safe.length?{risks:safe}:{}}
    })
}
export function overall(items,fallback='skipped'){
  return ['missed','review','unknown','saved','exists','blocked'].find(status=>items.some(x=>x.status===status))??fallback
}
const refusalInfo=r=>known(r.refusal)?{refusal:r.refusal,...safeField(r.refusalField)?{refusalField:r.refusalField}:{},
  ...['preflight','preview','confirm'].includes(r.refusalStage)?{refusalStage:r.refusalStage}:{}}:{}
export function publicReport(r){
  if(!uuid(r?.id)||!['codex','antigravity'].includes(r.client)||!Number.isSafeInteger(r.at)||!Array.isArray(r.items)||
    !dispositions.includes(r.status)||!Object.hasOwn(categoryNames,r.category)||
    !['unverified','unknown','signals','receipts','legacy'].includes(r.capability))return null
  const {id,at,client,status,category,capability}=r
  const interrupted=r.activity==='interrupted'&&client==='codex'&&status==='unknown'&&r.closed===true&&
    !r.items.length&&!r.refusal&&['signals','receipts'].includes(capability)
  return {id,at,client,status,items:safeItems(r.items),continued:r.continued===true,step:Number.isSafeInteger(r.step)?r.step:0,
    ...interrupted?{activity:'interrupted'}:{},
    ...r.localOnly===true?{localOnly:true}:{},
    capability,...inputBlock(r.inputBlocked,r.inputReason),...refusalInfo(r),...r.pathRedacted===true?{pathRedacted:true}:{},reminded:r.reminded===true,closed:r.closed===true,category}
}
export function reviewable(row,item){
  return !!row?.closed&&['missed','review'].includes(row.status)&&['missed','review'].includes(item?.status)
}
export function report(s){
  const r=s.outcome
  if(!r)return null
  const items=safeItems(r.items)
  const status=r.blocked?'blocked':r.unknown||s.pending||s.inspect?'unknown':overall(items,s.failed?'blocked':s.ended?'skipped':'unknown')
  return {id:r.id,at:r.at,client:r.actor,status,items,continued:r.continued,step:r.step,capability:r.capability,
    ...r.interrupted===true&&s.ended&&status==='unknown'&&noWriteActivity(s)?{activity:'interrupted'}:{},
    ...s.privacy?.noShare?{localOnly:true}:{},
    ...inputBlock(r.inputBlocked,r.inputReason),...refusalInfo(r),...r.pathRedacted?{pathRedacted:true}:{},reminded:!!s.reminded,closed:!!s.ended,category:r.category}
}

// A provenance label describes what was observed. Only a matching write
// receipt can say "saved". A successful command alone cannot prove a claim.
export function taskContext(s){
  const r=s.outcome
  if((r?.pathOnly||r?.pathRedacted)&&!s.cacheBlocked)return {localOnly:true}
  if(!r||r.blocked||s.cacheBlocked)return null
  return {task:r.task,type:r.type,step:r.step,continued:r.continued}
}
export function cacheResult(s){
  const r=s.outcome,row=report(s)
  if(!row||!row.closed||s.cacheBlocked||r.private||r.unknown&&r.blocked)return null
  if(row.status==='blocked'){
    if(!r.blocked&&r.softRefusal||r.pathOnly)return {localOnly:true}
    return null
  }
  const saved=row.items.some(x=>x.status==='saved')
  const found=row.items.some(x=>['rootCause','milestone'].includes(x.reason))
  const phase=saved?'completed':found?'finding':r.failure||r.testFailure?'failed':r.finished?'finished':r.test?'tested':'active'
  const verification=saved?'receipt':r.test?'test':found?'reported':'unverified'
  const restricted=row.items.some(i=>i.preflight&&['scope','review','blocked','revise'].includes(i.preflight))
  const eligibleForLater=!restricted&&(r.task||r.potential)&&!s.failed&&!s.held&&!s.pending&&!s.expected&&!s.choiceIssue&&!r.unknown&&
    ['saved','skipped'].includes(row.status)&&(!s.restriction||r.deferred||r.potential)
  const noOffer=!!(restricted||s.failed||s.held||s.pending||s.expected||r.unknown||row.status==='unknown')
  return {phase,verification,coverage:row.status,noOffer,trace:row.items.some(i=>reviewable(row,i))?row:undefined,
    basis:eligibleForLater?row:undefined}
}

// Windows Codex can emit only the Node spec reporter text in a Bash event.
// Count a single complete footer. Failed runs may append failure details.
function nodeTestExit(cmd,result){
  if(typeof result!=='string'||result.length>64000||!/^\s*node(?:\.exe)?\s+--test(?:\s+[\w./\\:*?=-]+)*\s*$/i.test(cmd))return
  const lines=result.trimEnd().split(/\r?\n/)
  const index=lines.findIndex(x=>x.startsWith('ℹ tests '))
  if(index<0||lines.some((x,i)=>i!==index&&x.startsWith('ℹ tests ')))return
  const counts=['tests','suites','pass','fail','cancelled','skipped','todo'].map((label,i)=>{
    const m=/^ℹ ([a-z]+) (\d{1,9})$/u.exec(lines[index+i])
    return m?.[1]===label?Number(m[2]):NaN
  })
  const [total,,pass,fail,cancelled,skipped,todo]=counts
  if(counts.some(Number.isNaN)||total!==pass+fail+cancelled+skipped+todo||
    !/^ℹ duration_ms \d+(?:\.\d+)?$/u.test(lines[index+7]))return
  if(lines.length!==index+8&&!(fail&&lines[index+8]===''&&lines[index+9]==='✖ failing tests:'))return
  if(fail||cancelled)return 1
  if(pass)return 0
}
// Untrusted execution results can request a review, never a write.
// Do not persist executable names, commands, paths, standard output or errors.
export function awaitingEvidence(s){
  return s.outcome?.potential&&!s.failed&&!s.ended&&!s.choiceIssue&&!s.outcome.blocked&&['QUESTION','NO_TASK'].includes(s.restriction)
}
export function observeTool(s,name,input,result){
  const pending=awaitingEvidence(s)
  if(!eligible(s)&&!pending||!['exec_command','shell_command','Bash','run_command','run_in_terminal'].includes(name))return
  const cmd=input?.cmd??input?.command??input?.CommandLine
  if(typeof cmd!=='string'||cmd.length>4096||sensitive(cmd)||
    /[;&|\r\n]/u.test(cmd)||!/^\s*(?:node(?:\.exe)?\s+--test|(?:npm|pnpm|yarn|cargo|go|dotnet)\s+(?:run\s+)?test|pytest|vitest|jest|python\s+-m\s+(?:pytest|unittest))(?=\s|$)/i.test(cmd))return
  const exit=result?.exit_code??result?.exitCode??result?.ExitCode??result?.metadata?.exit_code??nodeTestExit(cmd,result)
  if(!Number.isSafeInteger(exit))return
  if(pending)s.outcome.deferred=true
  if(exit===0)s.outcome.test=true
  else s.outcome.testFailure=true
}
function hint(r,target,reason,status='missed'){
  if(r.items.some(x=>x.target===target))return
  r.items.push(fresh(target,reason,status))
}
export function candidate(s,args,status,reason='verified'){
  const r=s.outcome
  if(!r||!targets.includes(args?.target)||r.blocked)return
  const key=idFor(args)
  let entry=r.items.find(x=>x.id===s.activeSlot)??r.items.find(x=>x.key===key)??r.items.find(x=>!x.key&&x.target===args.target)
  if(!entry){
    entry=fresh(args.target,reason,status)
    r.items.push(entry)
  }
  if(entry.status==='saved'||entry.status==='exists')return
  Object.assign(entry,{key,status,reason})
  if(s.risks?.length&&['incomplete','evidence','verified'].includes(reason))entry.risks=s.risks
  if(status==='saved'&&uuid(s.savedVersion))entry.version=s.savedVersion
  return entry
}
export function quota(p,s,args){
  const r=s.outcome
  if(!r||r.category!==p.category)return 'TURN_RESTRICTED'
  if(r.reviewOnly?.includes(args.target)||rulesFor(p).reviewOnly.includes(args.target))return 'RULE_FILTERED'
  if(r.items.some(x=>x.status==='saved'&&x.key===idFor(args)))return 'DUPLICATE'
  if(turnFull(r.items.filter(x=>x.status==='saved').length,r.limit,rulesFor(p).maxEntries))return 'TURN_LIMIT'
}
const cause=/(?:复现(?:了|出)?[^。\n]{0,60}(?:失败|错误|故障|异常|崩溃|缺陷|报错)|(?:已|成功|精准|复核后|测试后)?定位(?:到|出|了|为)?[^。\n]{0,32}(?:原因|根因|故障|缺陷|错误|分支)|根因(?:是|为|已确认)|反例.{0,26}(?:证伪|排除|推翻)|\b(?:reproduced (?:the )?(?:failure|bug)|root cause (?:identified|confirmed|is)))/iu
const uncertain=/(?:尚未|暂未|未能|不能|没能|没有|无法|未|疑似|可能|计划|拟|待)(?:成功|确认|完全|确定|再次|稳定|复核)?(?:复现|定位|修复|验证|确认|查明)|(?:测试|验证|回归)(?:仍|尚)?未通过|not (?:yet )?(?:reproduced|fixed|verified)|cannot reproduce/iu
const success=/(?:测试通过|验证通过|回归通过|已修复|验收通过|复算.{0,40}(?:一致|得到|证实)|仿真.{0,40}(?:证实|确认|一致|排除)|(?:证明|推导).{0,20}(?:成立|得到|得出)|tests? passed|verified fix)/iu
export function closeReview(s,answer,{canAsk=true,cancelled=false}={}){
  const r=s.outcome
  if(cancelled){interrupt(s);return false}
  const text=typeof answer==='string'&&answer.length<=64000?answer:''
  if(/(?:全部|所有|本次|当前).{0,12}(?:任务|研究|实验|工作)(?:均|已|全部|都){0,3}(?:完成|结束|终止)|\ball tasks (?:done|completed)\b/iu.test(text)){
    delete s.task
    if(r)r.finished=true
  }
  if(!r)return false
  if(sensitiveContent(text)||/取消任务|用户拒绝|不记录|未获授权|permission denied|cancelled/iu.test(text)){
    r.private=true
    return false
  }
  if(sensitive(text))return false
  // A report alone may suggest manual review for a soft question. It cannot
  // release the original restriction or trigger a client retry.
  const manual=!eligible(s)
  if(manual&&!awaitingEvidence(s)||s.pending||s.inspect||s.expected||s.held||s.batch)return false
  if(/失败|未通过|无法复现|尚未定位|未找到原因|\bfailed\b/iu.test(text))r.failure=true
  // A failed task can still contain independently confirmed findings.
  const clauses=text.split(/[。！!；;\n]|[，,]\s*(?=但|不过|同时|另外|已(?:确认|定位|复现)|however\b|but\b)/iu)
    .filter(x=>!uncertain.test(x)&&!failedAttempt.test(x)&&!/(?:假设|如果|例如|举例|预计|也许|尚待|计划|可能|[?？]|(?:未|没有|不能|无法)(?:严格|完全)?(?:证明|证实|确定|推导))|\b(?:if|suppose|example|might|maybe)\b/iu.test(x))
  const diagnosed=clauses.some(x=>cause.test(x))
  const passed=clauses.some(x=>success.test(x))
  if(diagnosed)hint(r,'mistakes','rootCause',manual?'review':'missed')
  if(r.testFailure&&!diagnosed)hint(r,'mistakes','testFailure','review')
  if(passed||r.test)hint(r,'progress',r.test?'test':'milestone',manual?'review':'missed')
  if(s.durable&&!r.items.length&&!/取消|失败|未完成|未通过|未能|拒绝|无权|无法|failed|cannot|not (?:done|completed)/iu.test(text))
    hint(r,s.explicit?'decisions':'progress',s.explicit?'choice':'milestone')
  if(!r.items.length&&s.researchResult&&s.client==='antigravity'&&!text)hint(r,'progress','evidence','review')
  if(['legacy','unknown'].includes(r.capability)&&!r.items.some(x=>x.key)){
    r.unknown=true
    for(const x of r.items)x.status='unknown'
    return false
  }
  for(const x of r.items)if(r.reviewOnly?.includes(x.target)&&['missed','review'].includes(x.status)){
    x.status='review'
    x.reason='rule'
  }
  if(!canAsk||s.reminded)return false
  if(turnFull(r.items.filter(x=>x.status==='saved').length,r.limit)){
    for(const x of r.items)if(x.status==='missed'){x.status='review';x.reason='limit'}
    return false
  }
  const ask=r.items.some(x=>x.status==='missed'||x.status==='review'&&x.reason==='evidence'&&!x.key)
  if(ask)s.reminded=true
  return ask
}
export const deferredGuide='本轮只允许复核本项目新产生的可验证成果。仅有项目依据的 progress 或 mistakes 可进入预览。用 memory_record 的 candidates 逐项预检，实测结果用 verified，按项标出局限、推测及未解决问题。仅解释、没有新成果或缺少依据时跳过。不得继承选择或写入权限。\n'
export const completionGuide='请只复核一次尚未处理的独立成果。已确认的失败原因和反例也可记录。无依据、已存在、未获许可或工具失败时立即停止，不重复写入。'
