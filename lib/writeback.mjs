// Identical two-call contract for both hosts. Post events can only settle
// the current admitted call. A denied call must not be replayed as a retry.
import {hash} from './base.mjs'
import {writeDigest,writeRestriction,checkedResult} from './policy.mjs'
import {fields} from './record.mjs'
import {batchInput,preflight,binding,sensitiveField,intentField,inputKey,singleInput,stamp} from './preflight.mjs'
import {rememberRejection,classifyResult} from './rejections.mjs'
import {bump,recordFailure} from './turns.mjs'
import {isFinding} from './evidence.mjs'
import {blockTurn,candidate,quota} from './outcomes.mjs'
import {stageDrafts,finishDrafts} from './recent.mjs'

const pendingReview=new Set(['RESEARCH_EVIDENCE','OUTCOME_EVIDENCE','INVALID_REFERENCE','SOURCE_UNRELATED','TURN_LIMIT','RULE_FILTERED','NEEDS_MERGE'])
function fail(s,code,stage,args,sourceIssue=false){
  const field=sourceIssue?'ref':s.rejectField??(code==='SENSITIVE_RECORD'?sensitiveField(args):code==='UNCONFIRMED_REQUEST'?intentField(args):
    code==='INVALID_REFERENCE'?'ref':code==='SENSITIVE_INPUT'?'input':undefined)
  delete s.rejectField
  // The tool input itself is clean and the exact live handle has been
  // checked. Only that handle loses authority if its source turned private.
  if(sourceIssue&&code==='SENSITIVE_RECORD'&&!s.outcome?.blocked){
    const slot=s.batch?.slots.find(x=>x.id===s.activeSlot&&x.state==='ready')
    const item=slot&&s.outcome?.items.find(x=>x.id===slot.id)
    if(item){
      rememberRejection(s,code,stage,field,{isolated:true})
      Object.assign(slot,{state:'blocked',isolated:true,code,field})
      Object.assign(item,{status:'blocked',reason:'preflight',preflight:'blocked',isolated:true,code,field})
      delete slot.fingerprint
      delete item.risks
      delete s.sourceRevision
      s.risks=[];s.expected=null;s.activeSlot=null;s.failed=false
      return code
    }
  }
  rememberRejection(s,code,stage,field)
  if(s.batch&&s.activeSlot&&!s.outcome?.blocked&&['DUPLICATE','NEEDS_MERGE','RULE_FILTERED','TURN_LIMIT','INVALID_REFERENCE','STALE_PREVIEW'].includes(code)){
    const slot=s.batch.slots.find(x=>x.id===s.activeSlot)
    const item=s.outcome.items.find(x=>x.id===s.activeSlot)
    if(slot&&item){
      slot.state='closed'
      Object.assign(item,{status:code==='DUPLICATE'?'exists':'review',reason:code==='TURN_LIMIT'?'limit':code==='RULE_FILTERED'?'rule':'conflict',code})
      s.expected=null;s.failed=false;s.activeSlot=null;s.risks=[]
      delete s.sourceRevision
      return code
    }
  }
  blockTurn(s,code)
  if(!s.outcome)return code
  if(code==='DUPLICATE')candidate(s,args,'exists')
  else if(pendingReview.has(code))candidate(s,args,'review',({
    TURN_LIMIT:'limit',NEEDS_MERGE:'conflict',RULE_FILTERED:'rule'
  })[code]??'evidence')
  else if(s.expected||stage==='confirm')candidate(s,args,s.outcome.unknown?'unknown':'blocked','incomplete')
  return code
}
// The two hook hosts have different return formats. Hand back only finite
// labels, scoped to this call rather than a prior session's last rejection.
export function checkEvent(p,s,event){
  const active=s.activeSlot
  const code=checkWrite(p,s,event)
  if(!s.sig||s.sig!==event.sig){
    event.discard?.()
    if(!event.pre)return false
    const hook=!s.sig?'missing_check':!event.sig?'missing_turn_id':event.client==='codex'?'different_turn':'different_input'
    const stage=batchInput(event.args)?'preflight':Object.hasOwn(event.args??{},'confirm')?'confirm':'preview'
    const diagnosticId=recordFailure(p,event.client,stage,code,null,hook)
    return {code,hook,diagnosticId}
  }
  if(event.pre){
    s.lastPreAt=Date.now()
    s.preDenied=!!code
    delete s.lastPostAt
  }
  if(s.failed||s.outcome?.blocked)try{finishDrafts(p,s.outcome?.id)}catch{}
  else if(!event.pre&&code==='SENSITIVE_RECORD'&&s.batch){
    const item=s.outcome?.items.find(x=>x.id===active&&x.isolated)
    if(item)try{stageDrafts(p,s,[[item.id,null]])}catch{}
  }
  if(!code||!event.pre)return false
  const current=s.lastRejection?.code===code&&s.lastRejection.turn===s.round
  const item=!!(current&&s.batch&&!s.failed&&!s.pending)
  const entry=s.outcome?.items.find(x=>x.id===active&&x.code===code)
  const diagnosticId=entry?.id??(s.outcome?.refusal===code?s.outcome.id:undefined)
  return {code,field:current?s.lastRejection.field:undefined,inputReason:current?s.lastRejection.inputReason:undefined,item,diagnosticId}
}
export function checkWrite(p,s,{sig,args,pre,id,input,plan=false,restriction=null}){
  if(!s.sig||!sig||s.sig!==sig)return pre?(s.sig?'TURN_MISMATCH':'TURN_MISSING'):null
  const valid=singleInput(args)&&fields.every(k=>typeof args[k]==='string')
  const stage=valid&&Object.hasOwn(args,'confirm')?'confirm':'preview'
  if(pre&&s.organizer?.request&&s.organizer.sig===s.sig)
    return fail(s,'TURN_RESTRICTED',batchInput(args)?'preflight':stage,args)
  const call=id?hash(JSON.stringify([sig,s.round,id])).slice(0,32):null
  const digest=valid?writeDigest(sig,args):null
  if(pre&&s.outcome?.pathRedacted&&p.admission?.paths==='block'){
    s.outcome.inputReason='pathPolicy'
    return fail(s,'SENSITIVE_INPUT',batchInput(args)?'preflight':stage,args)
  }
  if(batchInput(args)){
    if(pre){
      const reason=s.restriction&&!['QUESTION','NO_TASK'].includes(s.restriction)?s.restriction:null
      const code=s.ended?'TURN_ENDED':plan?'READ_ONLY':restriction||reason||s.choiceIssue||
        (s.failed||s.held||s.pending||s.inspect||s.expected||s.outcome?.blocked?'TURN_RESTRICTED':preflight(p,s,args,call))
      if(code)return fail(s,code,'preflight',args)
      return null
    }
    if(s.ended||!call||call!==s.inspect?.call||s.inspect.key!==inputKey(args))return null
    s.lastPostAt=Date.now()
    const details={},result=classifyResult(input,p.id,details)
    const matched=result==='preflight'&&s.inspect.consumed&&details.inspection===stamp(s)
    const ids=s.inspect.ids
    s.inspect=null
    if(!matched)return fail(s,result==='CLIENT_DENIED'?result:'TOOL_ERROR','preflight',args)
    try{stageDrafts(p,s,ids.map((id,i)=>[id,args.candidates[i]]))}catch{}
    return null
  }
  if(pre){
    bump(s,'attempts')
    // Only an outcome can be assessed after an open-ended question.
    // A bare handoff without an active task gives no prior-session rights.
    if(valid&&call&&!plan&&!restriction&&stage==='preview'&&!s.pending&&!s.expected&&
      !s.failed&&!s.held&&!s.inspect&&!s.ended&&!s.choiceIssue&&!s.outcome?.blocked&&s.outcome?.canAssess&&
      ['QUESTION','NO_TASK'].includes(s.restriction)&&s.outcome.category===p.category&&isFinding(args))
      s.outcome.deferred=true
    const reason=s.restriction&&!s.outcome?.deferred?s.restriction:null
    const admission=valid&&!s.failed&&!s.ended&&!s.inspect&&!s.pending&&(!s.expected||stage==='confirm')?
      binding(p,s,args):undefined
    if(admission?.slot)s.activeSlot=admission.slot.id
    const code=s.ended?'TURN_ENDED':plan?'READ_ONLY':restriction||reason||s.choiceIssue||
      (!valid||!call?'BAD_ARGUMENTS':s.failed||s.held||s.pending||s.inspect?'TURN_RESTRICTED':
      !admission?'CANDIDATE_STALE':admission.error?admission.error:
      args.review!==undefined&&(stage!=='confirm'||args.review!=='checked')?'BAD_ARGUMENTS':
      writeRestriction(p,s,args)||quota(p,s,args)||
      (stage==='confirm'&&s.expected!==writeDigest(sig,{...args,review:undefined})?'STALE_PREVIEW':stage==='preview'&&s.expected?'TURN_RESTRICTED':null))
    if(code){
      const identified=admission?.slot&&admission.error==='SENSITIVE_RECORD'&&code===admission.error&&
        (stage==='preview'?!s.expected:s.expected===writeDigest(sig,{...args,review:undefined}))
      const result=fail(s,code,stage,args,identified)
      if(identified&&!s.failed)try{stageDrafts(p,s,[[admission.slot.id,null]])}catch{}
      return result
    }
    if(!isFinding(args))s.risks=[]
    s.pending={stage,call,digest,until:Date.now()+10*60000}
    candidate(s,args,'unknown','incomplete')
    return null
  }
  if(s.ended||!call||call!==s.pending?.call||stage!==s.pending.stage||digest!==s.pending.digest)return null
  s.lastPostAt=Date.now()
  const {consumed,sourceIssue}=s.pending
  s.pending=null
  if(s.batch&&!consumed){
    const result=classifyResult(input,p.id)
    return fail(s,result==='CLIENT_DENIED'?result:'TOOL_ERROR',stage,args)
  }
  if(consumed&&sourceIssue){
    const checked=classifyResult(input,p.id)
    if(checked!==sourceIssue)return fail(s,checked==='CLIENT_DENIED'?checked:'TOOL_ERROR',stage,args)
    return fail(s,sourceIssue,stage,args,true)
  }
  let item
  const result=checkedResult(s,p,args,input)
  if(result==='previews'||result==='saves'){
    bump(s,result)
    item=candidate(s,args,result==='saves'?'saved':'review',result==='saves'?'verified':'incomplete')
    if(result==='saves'&&s.activeSlot){
      s.batch.slots.find(x=>x.id===s.activeSlot).state='saved'
      s.activeSlot=null
    }
  }else if(result==='review'&&s.held){
    item=candidate(s,args,'review','evidence')
    if(s.activeSlot){
      s.batch.slots.find(x=>x.id===s.activeSlot).state='closed'
      s.held=false;s.activeSlot=null;s.reviewCount=(s.reviewCount??0)+1
    }
  }
  else fail(s,result==='review'?'TOOL_ERROR':result,stage,args)
  if(consumed&&item&&!s.failed)try{stageDrafts(p,s,[[item.id,args]])}catch{}
  return null
}
