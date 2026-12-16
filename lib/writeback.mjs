// Identical two-call contract for both hosts. Post events can only settle
// the current admitted call. A denied call must not be replayed as a retry.
import {hash} from './base.mjs'
import {writeDigest,writeRestriction,checkedResult} from './policy.mjs'
import {fields} from './record.mjs'
import {rememberRejection} from './rejections.mjs'
import {bump} from './turns.mjs'
import {isFinding} from './evidence.mjs'
import {blockTurn,candidate,quota} from './outcomes.mjs'

const pendingReview=new Set(['RESEARCH_EVIDENCE','OUTCOME_EVIDENCE','INVALID_REFERENCE','SOURCE_UNRELATED','TURN_LIMIT','RULE_FILTERED','NEEDS_MERGE'])
function fail(s,code,stage,args){
  rememberRejection(s,code,stage)
  blockTurn(s,code)
  if(!s.outcome)return code
  if(code==='DUPLICATE')candidate(s,args,'exists')
  else if(pendingReview.has(code))candidate(s,args,'review',({
    TURN_LIMIT:'limit',NEEDS_MERGE:'conflict',RULE_FILTERED:'rule'
  })[code]??'evidence')
  else if(s.expected||stage==='confirm')candidate(s,args,s.outcome.unknown?'unknown':'blocked','incomplete')
  return code
}
export function checkWrite(p,s,{sig,args,pre,id,input,plan=false,restriction=null}){
  if(!s.sig||!sig||s.sig!==sig)return pre?(s.sig?'TURN_MISMATCH':'TURN_MISSING'):null
  const valid=args&&typeof args==='object'&&!Array.isArray(args)&&fields.every(k=>typeof args[k]==='string')
  const stage=valid&&Object.hasOwn(args,'confirm')?'confirm':'preview'
  const call=id?hash(JSON.stringify([sig,s.round,id])).slice(0,32):null
  const digest=valid?writeDigest(sig,args):null
  if(pre){
    bump(s,'attempts')
    // Only an outcome can be assessed after an open-ended question.
    // A bare handoff without an active task gives no prior-session rights.
    if(valid&&call&&!plan&&!restriction&&stage==='preview'&&!s.pending&&!s.expected&&
      !s.failed&&!s.held&&!s.ended&&!s.choiceIssue&&!s.outcome?.blocked&&s.outcome?.canAssess&&
      ['QUESTION','NO_TASK'].includes(s.restriction)&&s.outcome.category===p.category&&isFinding(args))
      s.outcome.deferred=true
    const reason=s.restriction&&!s.outcome?.deferred?s.restriction:null
    const code=s.ended?'TURN_ENDED':plan?'READ_ONLY':restriction||reason||s.choiceIssue||
      (!valid||!call?'BAD_ARGUMENTS':s.failed||s.held||s.pending?'TURN_RESTRICTED':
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
  s.pending=null
  const result=checkedResult(s,p,args,input)
  if(result==='previews'||result==='saves'){
    bump(s,result)
    candidate(s,args,result==='saves'?'saved':'review',result==='saves'?'verified':'incomplete')
  }else if(result==='review'&&s.held)candidate(s,args,'review','evidence')
  else fail(s,result==='review'?'TOOL_ERROR':result,stage,args)
  return null
}
