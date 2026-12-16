// Identical two-call contract for both hosts. Post events can only settle
// the current admitted call. A denied call must not be replayed as a retry.
import {hash} from './base.mjs'
import {writeDigest,writeRestriction,checkedResult} from './policy.mjs'
import {fields} from './record.mjs'
import {batchInput,preflight,binding,sensitiveField,intentField,inputKey,stamp} from './preflight.mjs'
import {rememberRejection,classifyResult} from './rejections.mjs'
import {bump} from './turns.mjs'
import {isFinding} from './evidence.mjs'
import {blockTurn,candidate,quota} from './outcomes.mjs'

const pendingReview=new Set(['RESEARCH_EVIDENCE','OUTCOME_EVIDENCE','INVALID_REFERENCE','SOURCE_UNRELATED','TURN_LIMIT','RULE_FILTERED','NEEDS_MERGE'])
function fail(s,code,stage,args){
  const field=s.rejectField??(code==='SENSITIVE_RECORD'?sensitiveField(args):code==='UNCONFIRMED_REQUEST'?intentField(args):
    code==='INVALID_REFERENCE'?'ref':code==='SENSITIVE_INPUT'?'input':undefined)
  delete s.rejectField
  rememberRejection(s,code,stage,field)
  if(s.batch&&s.activeSlot&&!s.outcome?.blocked&&['DUPLICATE','NEEDS_MERGE','RULE_FILTERED','TURN_LIMIT','INVALID_REFERENCE','STALE_PREVIEW'].includes(code)){
    const slot=s.batch.slots.find(x=>x.id===s.activeSlot)
    const item=s.outcome.items.find(x=>x.id===s.activeSlot)
    if(slot&&item){
      slot.state='closed'
      Object.assign(item,{status:code==='DUPLICATE'?'exists':'review',reason:code==='TURN_LIMIT'?'limit':code==='RULE_FILTERED'?'rule':'conflict',code})
      s.expected=null;s.failed=false;s.activeSlot=null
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
  const code=checkWrite(p,s,event)
  if(!code||!event.pre)return false
  const current=s.lastRejection?.code===code&&s.lastRejection.turn===s.round
  return {code,field:current?s.lastRejection.field:undefined,item:!!(current&&s.batch&&!s.failed&&!s.pending)}
}
export function checkWrite(p,s,{sig,args,pre,id,input,plan=false,restriction=null}){
  if(!s.sig||!sig||s.sig!==sig)return pre?(s.sig?'TURN_MISMATCH':'TURN_MISSING'):null
  const valid=args&&typeof args==='object'&&!Array.isArray(args)&&fields.every(k=>typeof args[k]==='string')
  const stage=valid&&Object.hasOwn(args,'confirm')?'confirm':'preview'
  const call=id?hash(JSON.stringify([sig,s.round,id])).slice(0,32):null
  const digest=valid?writeDigest(sig,args):null
  if(batchInput(args)){
    if(pre){
      const reason=s.restriction&&!['QUESTION','NO_TASK'].includes(s.restriction)?s.restriction:null
      const code=s.ended?'TURN_ENDED':plan?'READ_ONLY':restriction||reason||s.choiceIssue||
        (s.failed||s.held||s.pending||s.inspect||s.expected||s.outcome?.blocked?'TURN_RESTRICTED':preflight(p,s,args,call))
      if(code)return fail(s,code,'preflight',args)
      return null
    }
    if(s.ended||!call||call!==s.inspect?.call||s.inspect.key!==inputKey(args))return null
    const details={},result=classifyResult(input,p.id,details)
    const matched=result==='preflight'&&s.inspect.consumed&&details.inspection===stamp(s)
    s.inspect=null
    if(!matched)return fail(s,result==='CLIENT_DENIED'?result:'TOOL_ERROR','preflight',args)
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
    if(code)return fail(s,code,stage,args)
    if(!isFinding(args))s.risks=[]
    s.pending={stage,call,digest,until:Date.now()+10*60000}
    candidate(s,args,'unknown','incomplete')
    return null
  }
  if(s.ended||!call||call!==s.pending?.call||stage!==s.pending.stage||digest!==s.pending.digest)return null
  const consumed=s.pending.consumed
  s.pending=null
  if(s.batch&&!consumed){
    const result=classifyResult(input,p.id)
    return fail(s,result==='CLIENT_DENIED'?result:'TOOL_ERROR',stage,args)
  }
  const result=checkedResult(s,p,args,input)
  if(result==='previews'||result==='saves'){
    bump(s,result)
    candidate(s,args,result==='saves'?'saved':'review',result==='saves'?'verified':'incomplete')
    if(result==='saves'&&s.activeSlot){
      s.batch.slots.find(x=>x.id===s.activeSlot).state='saved'
      s.activeSlot=null
    }
  }else if(result==='review'&&s.held){
    candidate(s,args,'review','evidence')
    if(s.activeSlot){
      s.batch.slots.find(x=>x.id===s.activeSlot).state='closed'
      s.held=false;s.activeSlot=null;s.reviewCount=(s.reviewCount??0)+1
    }
  }
  else fail(s,result==='review'?'TOOL_ERROR':result,stage,args)
  return null
}
