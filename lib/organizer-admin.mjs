import {requireThat} from './base.mjs'
import {historyAction} from './history.mjs'
import {binding,digest} from './ledger.mjs'
import {snapshot,settings,schedule,withQueue,exact} from './organize.mjs'
import {review,suggest} from './review.mjs'
import {graph,handoff,relation,organizerStatus} from './knowledge.mjs'
import {providerStatus} from './provider.mjs'
import {antiToolState,enableOrganizer} from './setup.mjs'

const descriptions={
  queue:'将未整理的条目加入队列，等待当前项目的执行端领取。',
  deep:'重新核对所有有效条目，包括已经整理过的内容。分批处理并遵守每日限额。',
  cancel:'取消未完成的批次，已领取的凭据失效。保留未整理条目、待审建议和已用额度。',
  suggest:'仅在本机比较最近 400 条长期笔记，生成重复和冲突建议。无需模型调用。'
}
export function admin(p,request,confirm){
  const action=request?.action
  requireThat(typeof action==='string'&&(confirm===undefined||typeof confirm==='string'&&/^[a-f0-9]{32}$/.test(confirm)),'请检查整理操作与确认值')
  if(action==='inspect'||action==='acknowledge'){
    exact(request,action==='inspect'?['action']:['action','id'])
    return withQueue(p,ctx=>historyAction(ctx,request,confirm),Date.now(),{create:!!confirm,readOnly:!confirm})
  }
  if(action==='settings'){
    exact(request,['action','values'])
    return settings(p,request.values,confirm)
  }
  if(action==='accept'||action==='reject')return review(p,request,confirm)
  if(action==='relate'||action==='unlink')return relation(p,request,confirm)
  exact(request,['action'])
  const at=Date.now()
  if(action==='status')return {...organizerStatus(p,snapshot(p,at),at),provider:providerStatus(p),antigravity:antiToolState(p)}
  if(action==='antigravity')return enableOrganizer(p,confirm)
  if(action==='graph')return graph(p)
  if(action==='handoff')return handoff(p)
  requireThat(Object.hasOwn(descriptions,action),'不支持此整理操作')
  const check=({s,rows,prefs})=>digest(binding(p),action,prefs,s.job,s.seen,[...rows.keys()]).slice(0,32)
  if(!confirm)return {status:'preview',preview:descriptions[action],confirm:withQueue(p,check,at,{readOnly:true})}
  // Check and act under the same project transaction. A concurrent claim
  // must never be cancelled by confirmation of an earlier queue snapshot.
  const guard=ctx=>requireThat(confirm===check(ctx),'整理状态已变化，请刷新后重试')
  if(action==='suggest')return suggest(p,at,guard)
  return {status:'saved',queue:schedule(p,action,at,guard)}
}
