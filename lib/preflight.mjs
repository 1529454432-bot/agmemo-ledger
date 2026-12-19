// Preflight has no commit path. Persist finite decisions and fingerprints only.
// The bearer returned to the client is derived, never stored in the turn DB.
import {randomUUID} from 'node:crypto'
import {hash,sensitive,credentialContent,personalContact,labels,writeRules,admissionRules,turnFull} from './base.mjs'
import {allowedFields,recordTargets,prepare} from './record.mjs'
import {claimData,isFinding,exactText} from './claims.mjs'
import {evidence,excludedReference} from './evidence.mjs'
import {writeRestriction} from './policy.mjs'
import {acceptsPreference,preferenceFields,preferenceGuide} from './preference-choice.mjs'
import {activePreferenceDraft} from './recent.mjs'
import {sourceRisk} from './source-range.mjs'
import {safeScores,findingScope} from './evidence-score.mjs'
import {claimsDecision,explain} from './rejections.mjs'

const settingsFor=p=>admissionRules(p.admission)
const digest=x=>hash(JSON.stringify(x))
const config=p=>digest([p.id,p.root,p.category,writeRules(p.writeback,p.category),settingsFor(p)])
const itemFields=['title','summary','source','ref','verify','claims']
const schemaKeys=['target','kind',...itemFields]
const idFor=a=>digest([a.target,a.kind,a.title,a.summary,a.source,a.ref,...claimData(a)])
const token=(s,row)=>digest([s.sig,s.round,s.batch.nonce,row.id,row.count,row.key]).slice(0,32)
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const envelope=args=>object(args)&&Array.isArray(args.candidates)&&args.candidates.length>0&&args.candidates.length<=8&&
  Object.keys(args).every(k=>k==='candidates'||k==='revise')&&
  (args.revise===undefined||args.candidates.length===1&&typeof args.revise==='string'&&/^[a-f0-9]{32}$/.test(args.revise))&&
  args.candidates.every(a=>object(a)&&Object.keys(a).every(k=>allowedFields.includes(k))&&recordTargets.includes(a.target)&&
    Object.hasOwn(labels,a.kind)&&schemaKeys.every(k=>a[k]===undefined||(k==='claims'?Array.isArray(a.claims)&&a.claims.length<=5&&
      a.claims.every(c=>object(c)&&Object.keys(c).every(x=>['text','verify','kind'].includes(x)&&typeof c[x]==='string')):typeof a[k]==='string')))
export const batchInput=args=>object(args)&&('candidates'in args||'revise'in args)
export const inputKey=args=>!envelope(args)?null:digest([args.revise,args.candidates.map(idFor)])
export function singleInput(args){
  if(!object(args))return false
  const {candidate,confirm,review,...entry}=args
  return envelope({candidates:[entry]})&&
    [candidate,confirm].every(x=>x===undefined||typeof x==='string'&&/^[a-f0-9]{32}$/u.test(x))&&
    (review===undefined||review==='checked')
}
const tag=(a,k)=>digest([k==='claims'?claimData(a)[1]:a[k]])
const values=(a,k)=>k==='claims'?(Array.isArray(a.claims)?a.claims.flatMap(x=>[x?.kind,x?.text,x?.verify]):[]):[a[k]]
const matchField=(a,test)=>itemFields.find(k=>values(a,k).some(v=>typeof v==='string'&&test(v)))
export const sensitiveField=a=>a&&matchField(a,sensitive)
export const intentField=a=>a?.kind==='request'?'kind':a&&matchField(a,s=>claimsDecision({summary:s}))||'target'

function checkItem(p,s,a,opts) {
  const scope=(code,field)=>({state:opts.ambiguous==='ask'?'scope':'blocked',code,field})
  const change=(code,field)=>({state:'revise',code,field})
  const manual=(code,field)=>({state:'review',code,field})
  if(s.restriction&&!s.outcome.deferred&&!s.outcome.canAssess)return {state:'blocked',code:s.restriction,field:'input'}
  if(s.outcome.categoryChanged&&(!isFinding(a)||a.kind!=='verified'))return {state:'blocked',code:'TURN_RESTRICTED',field:'target'}
  if(excludedReference(p,a.ref))return {state:'blocked',code:'REFERENCE_SCOPE',field:'ref'}
  const contact=matchField(a,personalContact)
  if(contact)return {state:opts.contacts==='review'?'review':'blocked',code:'PERSONAL_DATA',field:contact}
  const local=sensitiveField(a)
  if(local)return opts.paths==='redact'&&isFinding(a)?change('LOCAL_PATH',local):{state:'blocked',code:'LOCAL_PATH',field:local}
  // Do not offer a scope choice or repair token for private evidence.
  let exposure
  const source=evidence(p,a,{allowWeak:true,audit:value=>{exposure=value}})
  if(source.code==='SENSITIVE_RECORD')return {state:'blocked',code:source.code,field:'ref',exposure}
  if(s.privacy&&!isFinding(a))return {state:'blocked',code:'OUTCOME_SCOPE',field:'target'}
  if(a.target==='convention'&&!opts.conventions)return {state:'blocked',code:'CONVENTIONS_DISABLED',field:'target'}
  const check={explicit:s.explicit,scopes:s.scopes,preferences:s.preferences,preferenceReplies:s.preferenceReplies,restriction:s.restriction,researchResult:s.researchResult,outcome:{deferred:s.outcome.deferred}}
  const selected=acceptsPreference(s,a)
  if(!selected&&['profile','convention'].includes(a.target)&&!s.scopes?.includes(a.target))return scope('UNCONFIRMED_REQUEST',intentField(a))
  if(!selected&&!s.explicit&&(a.target==='profile'||a.target==='convention'||a.target==='decisions'&&claimsDecision(a)))
    return scope('UNCONFIRMED_REQUEST',intentField(a))
  if(a.target==='convention'&&a.kind!=='request'||a.target==='decisions'&&s.scopes?.includes('task')&&claimsDecision(a))
    return scope('UNCONFIRMED_REQUEST','kind')
  if(s.restriction&&!check.outcome.deferred&&!isFinding(a))return scope(s.restriction,'target')
  const invalid=itemFields.slice(0,4).find((k,i)=>typeof a[k]!=='string'||a[k].trim().length<[2,12,3,1][i]||
    a[k].trim().length>[64,420,120,220][i]||/[\r\n]/.test(a[k]))
  if(invalid)return change('BAD_ARGUMENTS',invalid)
  const reason=writeRestriction(p,check,a)
  if(reason==='UNCONFIRMED_REQUEST'){
    const field=intentField(a)
    if(['progress','mistakes'].includes(a.target)){
      if(opts.semanticReview&&(isFinding(a)||a.kind==='request')&&field!=='claims'&&field!=='verify')return change(reason,field)
      return manual(reason,field)
    }
    return scope(reason,field)
  }
  if(reason==='BAD_ARGUMENTS')return a.kind==='hypothesis'&&!a.verify?change(reason,'verify'):manual(reason,'claims')
  if(reason==='INVALID_REFERENCE'||reason==='SOURCE_UNRELATED')return {...change(reason,'ref'),...safeScores(source)}
  if(reason==='SENSITIVE_RECORD')return {state:'blocked',code:reason,field:'ref'}
  if(reason)return manual(reason,'target')
  if(source.code)return change(source.code,'ref')
  if(s.outcome.reviewOnly.includes(a.target)||writeRules(p.writeback,p.category).reviewOnly.includes(a.target))return manual('RULE_FILTERED','target')
  try{
    const {result}=prepare(p,a,s.client,{confirmedConvention:!!s.explicit,intent:s.restriction,
      categoryChanged:s.outcome.categoryChanged,fingerprint:source.fingerprint})
    const scores=safeScores(result)
    if(result.status==='duplicate')return {state:'exists',code:'DUPLICATE',...scores}
    if(result.status==='needs_merge')return {...manual('NEEDS_MERGE','title'),...scores}
    const risks=result.risks?.map(x=>x.code)??[]
    const soft=['QUESTION','NO_TASK'].includes(s.restriction)
    // Require a real, independent outcome for an initially unclassified
    // task. An explanatory answer alone cannot earn a write handle.
    if(scores.value&&soft&&(scores.value.score<70||scores.relevance.score<70||
       !scores.value.verification||a.kind!=='verified'))
      return {...manual('OUTCOME_EVIDENCE','summary'),risks,...scores}
    return {state:'ready',fingerprint:source.fingerprint,risks,...scores,...exposure?{exposure}:{}}
  }catch(error){return /预览已过期/u.test(error.message)?manual('STALE_PREVIEW','ref'):manual('BAD_ARGUMENTS','summary')}
}

// Corrections are local to a rejected FIELD before a denial, never permission
// to replace another claim, source or subject, or to increase its authority.
function permittedChange(old,a){
  if(a.target!==old.target||old.key===idFor(a))return false
  if(old.kind==='request'&&old.code==='UNCONFIRMED_REQUEST'){
    if(a.kind!=='verified')return false
  }else if(a.kind!==old.kind)return false
  if(old.claimLocks&&(!a.claims||a.claims.length!==old.claimLocks.length||
     !old.claimLocks.every((lock,i)=>lock.every((value,j)=>value===null||value===digest([claimData(a)[1][i][j]])))))return false
  return itemFields.every(k=>old.repair.includes(k)||old.tags[k]===tag(a,k))
}

// New batches are for independent work. Retain the identity of earlier
// proposals across corrections, including when the reference or target changes.
const identities=a=>['title','summary'].filter(k=>a[k]?.trim()).map(k=>digest([k,exactText(a[k]).replace(/[。.!！?？]+$/u,'').trimEnd()]))
function makeSlot(p,s,a,opts,old,until,check){
  if(check.code==='SENSITIVE_RECORD')check.isolated=true
  const count=old?old.count+1:0
  // A new factual claim after removing a user attribution needs independent
  // evidence. A risk checkbox alone cannot convert a request into a fact.
  const verifyAttribution=old?.verifyAttribution||old?.code==='UNCONFIRMED_REQUEST'
  if(check.state==='ready'&&verifyAttribution&&check.risks?.includes('SOURCE_UNRELATED')){
    check.state='review';check.code='SOURCE_UNRELATED';check.field='ref'
  }
  if(check.state==='revise'&&count>=opts.maxCorrections){
    check.state='review'
    check.limit=opts.maxCorrections?'CORRECTION_LIMIT':'CORRECTION_DISABLED'
  }
  if(check.state==='ready'){
    const others=s.batch.slots.filter(x=>x.id!==old?.id)
    const key=idFor(a)
    if(others.some(x=>x.key===key)){
      check.state='exists';check.code='BATCH_DUPLICATE'
    }else if(turnFull(others.filter(x=>x.state==='saved'||x.state==='ready'&&x.until>Date.now()).length,
      s.outcome.limit,writeRules(p.writeback,p.category).maxEntries)){
      check.state='review';check.code='TURN_LIMIT'
    }
  }
  const id=old?.id??randomUUID()
  const row={id,key:idFor(a),target:a.target,kind:a.kind,count,max:opts.maxCorrections,until,...check,
    identities:[...new Set([...(old?.identities??[]),...identities(a)])],
    tags:Object.fromEntries(itemFields.map(k=>[k,tag(a,k)]))}
  if(row.state==='revise'){
    // Only fields containing the unsupported attribution may change. Lock
    // sibling observations and all classifications during path redaction.
    if(verifyAttribution)row.verifyAttribution=true
    row.repair=row.code==='UNCONFIRMED_REQUEST'?[...new Set([row.field,...['summary','source'].filter(k=>
      typeof a[k]==='string'&&claimsDecision({summary:a[k]}))])]:[row.field]
    if(row.field==='claims')row.claimLocks=claimData(a)[1].map(c=>c.map((v,i)=>
      i>0&&typeof v==='string'&&sensitiveField({summary:v})?null:digest([v])))
  }
  const record={id,target:a.target,status:row.state==='exists'?'exists':row.state==='blocked'?'blocked':'review',
    ...safeScores(row),
    reason:row.state==='scope'?'scope':row.state==='ready'?'pending':row.code==='NEEDS_MERGE'?'conflict':
      row.code==='RULE_FILTERED'?'rule':row.code==='TURN_LIMIT'?'limit':'preflight',preflight:row.state,corrections:count,
    ...row.exposure?{exposure:row.exposure}:{},...row.isolated?{isolated:true}:{},...(row.code?{code:row.code}:{}),...(row.limit?{limit:row.limit}:{}),...(row.field?{field:row.field}:{}),...(row.risks?.length?{risks:row.risks}:{})}
  if(old){
    const item=s.outcome.items.find(x=>x.id===id)
    record.firstCode=item.firstCode||item.code
    record.trail=[...item.trail??[],{code:item.code,field:item.field}]
    s.outcome.items[s.outcome.items.indexOf(item)]=record
    s.batch.slots[s.batch.slots.indexOf(old)]=row
  }else{
    s.outcome.items.push(record)
    s.batch.slots.push(row)
  }
  return row
}
export function preflight(p,s,args,call){
  const key=inputKey(args)
  if(!key||!call)return 'BAD_ARGUMENTS'
  if(!s.outcome||s.batch&&s.batch.config!==config(p))return 'TURN_RESTRICTED'
  if(p.category!==s.outcome.category){
    const r=s.outcome
    if(!['QUESTION','NO_TASK'].includes(s.restriction)||s.batch||args.revise||s.failed||s.held||s.pending||
       s.expected||s.inspect||s.ended||s.explicit||s.choiceIssue||s.privacy||r.blocked||r.continued||r.items.length||
       r.findingScope!==findingScope(p)||!(r.assessUntil>Date.now())||s.lastRejection&&s.lastRejection.turn===s.round||
       !args.candidates.every(a=>isFinding(a)&&a.kind==='verified'))return 'TURN_RESTRICTED'
    r.category=p.category
    r.categoryChanged=true
    delete r.findingScope
    delete s.task
  }
  const opts=settingsFor(p)
  const old=args.revise&&s.batch?.slots.find(row=>token(s,row)===args.revise)
  const now=Date.now()
  if(args.revise){
    if(!old||old.state!=='revise'||old.count>=old.max||!(old.until>now)||
       !permittedChange(old,args.candidates[0]))return 'CANDIDATE_STALE'
  }else if(!s.batch){
    if(s.outcome.items.some(x=>x.key))return 'TURN_RESTRICTED'
    s.batch={nonce:randomUUID(),config:config(p),slots:[]}
  }
  if(['QUESTION','NO_TASK'].includes(s.restriction)&&s.outcome.canAssess&&args.candidates.some(isFinding))s.outcome.deferred=true
  // A credential in the call itself cannot safely pass either host's
  // pre-tool boundary. Local sources are inspected separately per slot.
  for(const a of args.candidates){
    const field=matchField(a,v=>credentialContent(v.replace(/[\u200b-\u200f\ufeff]/gu,'')))
    if(field){s.rejectField=field;return 'SENSITIVE_RECORD'}
  }
  const locked=new Set(),ready=new Set(),isolated=new Set()
  for(const row of s.batch.slots){
    if(row===old||row.state==='saved'||row.state==='exists')continue
    if(!row.identities)return 'TURN_RESTRICTED'
    if(row.state==='ready'&&row.until>now)ready.add(row.key)
    for(const id of row.identities)locked.add(id)
    if(row.isolated)for(const id of row.identities)isolated.add(id)
  }
  // Exact copies of active candidates follow normal duplicate handling.
  // An attempted resubmission must not suppress unrelated new findings.
  const repeats=args.candidates.map(a=>!ready.has(idFor(a))&&identities(a).some(id=>locked.has(id)))
  if(repeats.every(Boolean)&&!args.candidates.some(a=>identities(a).some(id=>isolated.has(id))))return 'TURN_RESTRICTED'
  // Only new slots get a fresh lifetime. A correction or later batch must
  // never extend an existing review token's validity.
  const until=old?.until??now+30*60000
  // Evaluate before granting quota or handles. Moving the same claim with
  // an alternate reference to the front must not change its disposition.
  const checks=args.candidates.map((a,i)=>{
    const check=repeats[i]?{state:'blocked',code:'TURN_RESTRICTED'}:checkItem(p,s,a,opts)
    if(check.code==='SENSITIVE_RECORD')for(const id of identities(a))isolated.add(id)
    return check
  })
  const rows=args.candidates.map((a,i)=>{
    const check=checks[i]
    const conflict=check.code!=='SENSITIVE_RECORD'&&identities(a).some(id=>isolated.has(id))
    return makeSlot(p,s,a,opts,old,until,conflict?{state:'blocked',code:'TURN_RESTRICTED'}:check)
  })
  s.inspect={call,key,ids:rows.map(x=>x.id),until:Math.min(until,now+10*60000)}
  return null
}
export const stamp=s=>digest([s.batch.nonce,s.inspect.call,s.inspect.key,s.inspect.ids]).slice(0,32)
// Resolving a scope question is not a retry of a refused write. Only the
// unconsumed scope slot may advance, with the original checks and expiry.
export function chosenPreferenceGuide(p,s,picks){
  if(!s.batch)return preferenceGuide(picks)
  const fresh=[],ready=[]
  let held=false
  for(const pick of picks){
    const fields=preferenceFields(pick),keys=identities(fields)
    const same=s.batch.slots.filter(slot=>slot.identities?.some(id=>keys.includes(id)))
    if(!same.length){fresh.push(pick);continue}
    const [slot]=same
    const canUse=same.length===1&&slot.state==='scope'&&slot.code==='UNCONFIRMED_REQUEST'&&
      slot.until>Date.now()&&s.batch.config===config(p)&&s.outcome.category===p.category&&
      slot.target==='profile'&&slot.kind==='request'&&s.outcome.items.some(x=>x.id===slot.id&&x.status==='review')
    const draft=canUse&&activePreferenceDraft(p,s.outcome.id,slot.id)
    if(!draft||slot.key!==idFor(draft.entry)||!Object.entries(fields).every(([k,v])=>draft.entry[k]===v)){
      held=true
      continue
    }
    const opts=settingsFor(p),check=checkItem(p,s,draft.entry,opts)
    if(check.state!=='ready'||check.fingerprint!==draft.fingerprint){held=true;continue}
    const result=makeSlot(p,s,draft.entry,opts,slot,slot.until,check)
    result.count=slot.count
    const item=s.outcome.items.find(x=>x.id===slot.id)
    item.corrections=slot.count
    item.scopeChoice=pick.scope==='global'?'sharedProfile':'profile'
    if(result.state==='ready')ready.push({...fields,ref:draft.entry.ref,candidate:token(s,result)})
    else held=true
  }
  return preferenceGuide(fresh)+(ready.length?'本人已在本轮选择以下个人偏好和范围。直接按原字段与 candidate 逐项预览并核对后确认，不重复提交候选或询问范围。'+JSON.stringify(ready)+'\n':'')+
    (held?'已有同主题记录或草稿不能安全续接。不要重提，核对现有回执。\n':'')
}
export function response(p,s,args,now){
  const current=s.inspect
  if(!current||current.until<=now||current.consumed||s.batch?.config!==config(p)||
    current.key!==inputKey(args)||s.failed||s.ended||s.outcome?.blocked)return null
  const items=current.ids.map((id,index)=>{
    const row=s.batch.slots.find(x=>x.id===id)
    const canFix=row.state==='revise'
    const item={index:index+1,status:row.state,remaining:canFix?row.max-row.count:0,...safeScores(row),
      ...row.code?explain(row.code,row.field,row.state):{},...row.risks?.length?{risks:row.risks}:{}}
    if(row.isolated)item.isolated=true
    if(row.exposure)item.sourceRisk=sourceRisk(row.exposure)
    if(['ready','revise'].includes(row.state))item.candidate=token(s,row)
    if(canFix){
      item.fields=row.repair
      item.action=(row.code==='LOCAL_PATH'?item.action:'')+'仅核实并修正本项的 '+row.repair.join('、')+'。'+(row.code==='UNCONFIRMED_REQUEST'?'只能提炼有证据支持的事实，不得归因于用户。':'')+'用单项 candidates 和 revise 重新预检。'
      item.actionEn=(row.code==='LOCAL_PATH'?item.actionEn+' ':'')+'Verify original evidence. Correct only '+row.repair.join(', ')+', then preflight one item with revise. Never infer permission.'
    }
    if(row.limit)item.limit=explain(row.limit,'settings')
    return item
  })
  const isolated=items.filter(item=>item.isolated).length
  return {project:p.id,status:'preflight',inspection:stamp(s),items,...isolated?{
    isolated,notice:'仅隔离命中项，未保存任何内容。不要重提隔离项。其余 ready 项可逐条预览并确认，只有 saved 表示已保存。'}:{}}
}
export function binding(p,s,args){
  if(!s.batch&&!args.candidate&&args.target!=='convention')return {}
  const slot=s.batch?.slots.find(x=>token(s,x)===args.candidate)
  if(!slot||slot.state!=='ready'||!(slot.until>Date.now())||s.batch.config!==config(p)||
     slot.key!==idFor(args))return null
  const source=evidence(p,args,{allowWeak:true})
  if(slot.fingerprint!==source.fingerprint)return {slot,error:source.code==='SENSITIVE_RECORD'?source.code:'STALE_PREVIEW'}
  return {slot,binding:args.candidate,confirmedConvention:!!s.explicit&&slot.target==='convention'}
}
