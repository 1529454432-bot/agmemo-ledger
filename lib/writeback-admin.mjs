// Only the local manager and CLI expose these actions. The memory server
// cannot approve a backfill, dismiss a finding or alter the project's rules.
import {requireThat,privacyStatus} from './base.mjs'
import {binding,digest,registered} from './ledger.mjs'
import {commitSection,allowedFields,prepare} from './record.mjs'
import {isFinding} from './claims.mjs'
import {riskLabels,evidence} from './evidence.mjs'
import {exact} from './organize.mjs'
import {writeRestriction} from './policy.mjs'
import {deny,explain} from './rejections.mjs'
import {capability,reviewable,rulesFor,overall} from './outcomes.mjs'
import {recentReports,resolveReport,rateReport} from './turns.mjs'
import {quality,insights} from './quality.mjs'
import {cachedReports,resolveCached} from './recent.mjs'
import {projectWriteback,projectPrivacy} from './setup.mjs'

export function writebackStatus(p,at=Date.now()){
  const rows=new Map(recentReports(p,at).map(r=>[r.id,r]))
  let cacheUnavailable=false
  try{
    for(const r of cachedReports(p,at)){
      const live=rows.get(r.id)
      if(!live)rows.set(r.id,r)
      else{
        live.topicId=r.topicId
        if(live.closed&&['saved','skipped'].includes(live.status)){
          const added=r.items.filter(x=>x.reason==='retrospective'&&reviewable(r,x)&&!live.items.some(i=>i.id===x.id))
          if(added.length){
            live.items.push(...added)
            live.status=overall(live.items)
          }
        }
      }
    }
  }catch{cacheUnavailable=true}
  const all=[...rows.values()].sort((a,b)=>b.at-a.at)
  const pending=all.reduce((n,r)=>n+r.items.filter(i=>reviewable(r,i)).length,0)
  // Keep all actionable findings visible even if many newer chats were skipped.
  const recent=all.filter((r,i)=>i<128||r.items.some(x=>reviewable(r,x)))
  const metrics=quality(recent)
  for(const row of recent){
    if(row.refusal)row.help=explain(row.refusal,row.refusalField)
    for(const item of row.items){
      if(item.code)item.help=explain(item.code,item.field,item.preflight)
      if(item.limit)item.limitHelp=explain(item.limit,'settings')
      if(item.trail)item.steps=item.trail.map(t=>explain(t.code,t.field,'revise'))
    }
  }
  return {pending,recent,cacheUnavailable,riskLabels,quality:metrics,insights:insights(recent,at),privacy:privacyStatus(p),settings:rulesFor(p),capabilities:{
    codex:capability(p,'codex'),antigravity:capability(p,'antigravity')}}
}

function resolve(p,request,confirm,row,item){
  const {action,choice}=request
  const rules=privacyStatus(p).effective
  const scope=action==='scope'
  if(scope){
    requireThat(row.closed&&!row.refusal&&item.preflight==='scope'&&item.reason==='scope'&&
      ['task','profile','convention'].includes(choice),'仅可为本项目尚未确认的线索选择范围')
    requireThat(choice==='task'||rules.ambiguous==='ask'&&(choice!=='convention'||rules.conventions),'当前设置不允许保留此类约定')
    requireThat(choice!=='task'||request.entry===undefined,'仅本次任务无需填写内容')
  }
  const guard=digest(binding(p),p.category,action,row?.id,item,choice,rules,rulesFor(p))
  if(action==='dismiss'||scope&&choice==='task'){
    const key=guard.slice(0,32)
    if(!confirm)return {status:'preview',preview:'将这项线索标为无需记录。已有项目笔记保持不变。',confirm:key}
    requireThat(confirm===key,'预览已过期，请重新核对')
    return {status:'saved',...scope?{scopeChoice:'task'}:{}}
  }
  const entry=request.entry
  if(scope){
    exact(entry,['target','kind','title','summary','source','ref'])
    requireThat(entry.target===choice&&entry.kind==='request','请确认本次选择的适用范围')
    const result=commitSection(p,confirm,()=>{
      const source=evidence(p,entry,{allowWeak:true})
      requireThat(source.fingerprint&&!source.code,'请提供本项目内可复核且不含敏感信息的依据')
      const planned=prepare(p,entry,'',{confirmedConvention:choice==='convention',binding:digest(guard,source.fingerprint)})
      const r=planned.result
      requireThat(r.status==='preview',r.status==='duplicate'?'已有相同内容，未重复写入':'已有相近的记录，请先复核合并')
      r.preview=(choice==='convention'?'项目约定':'本项目的个人偏好')+' · '+r.file+'。仅确认以下内容，不授权后续任务。'+
        (source.weak?'请先核实来源与内容的相关性。':'')+'\n\n'+r.section
      return planned
    },entry.title,{actor:'manager',op:'append'})
    return {...result,scopeChoice:choice}
  }
  requireThat(item?.preflight!=='scope','请先选择适用范围或跳过')
  exact(entry,allowedFields)
  requireThat(isFinding(entry)&&(!item||item.target===entry.target),
    '补录只接受与线索类别一致且有依据的进展或问题')
  const plan=()=>{
    const session={outcome:{deferred:true}}
    const code=writeRestriction(p,session,entry)
    requireThat(!code,code?deny(code).reason:'')
    const prepared=prepare(p,entry,'')
    const result=prepared.result
    requireThat(result.status==='preview',result.status==='duplicate'?'已有相同内容，未重复写入':'已有相近的记录，请先复核合并')
    result.confirm=digest(guard,session.sourceRevision,result.confirm).slice(0,32)
    const risks=(result.risks??[]).map(r=>r.code+' · '+r.message).join('\n')
    result.preview='补录到 '+result.file+'。请核实依据、结论与适用范围。'+
      (risks?'确认表示已逐项核实以下风险。\n'+risks:'')+'\n\n'+result.section
    return prepared
  }
  return commitSection(p,confirm,plan,entry.title,{actor:'manager',op:'append'})
}
export function writeback(project,request,confirm,{allowDefaults=true}={}){
  const p=registered(project)
  requireThat(confirm===undefined||typeof confirm==='string'&&/^[a-f0-9]{32}$/u.test(confirm),'确认摘要无效')
  const action=request?.action
  if(action==='status'){
    exact(request,['action'])
    return writebackStatus(p)
  }
  if(action==='rate'){
    exact(request,['action','metric','id','value'])
    return rateReport(p,request,confirm)
  }
  if(action==='privacy'){
    exact(request,['action','scope','values'])
    requireThat(allowDefaults||request.scope==='project','请从记忆中心进入项目页面管理本机默认设置')
    return projectPrivacy(p,request.scope,request.values,confirm)
  }
  if(action==='settings'){
    exact(request,['action','values'])
    requireThat(request.values,'需要新的写回规则')
    return projectWriteback(p,request.values,confirm)
  }
  requireThat(['record','dismiss','scope'].includes(action),'不支持此写回操作')
  exact(request,action==='record'?['action','entry','id']:action==='scope'?['action','id','choice','entry']:['action','id'])
  const id=request.id
  if(action==='record'&&id===undefined)return resolve(p,request,confirm)
  requireThat(typeof id==='string'&&id.length===36,'请指定待复核的线索')
  const status=writebackStatus(p)
  // Without the cache, a live item cannot be reconciled with a potential
  // second copy. Do not acknowledge a resolution that could reappear later.
  requireThat(!status.cacheUnavailable,'临时缓存不可用，恢复访问后再处理这条线索')
  const live=status.recent.find(r=>r.items.some(x=>x.id===id&&reviewable(r,x)))
  requireThat(live,'线索已处理、过期或不属于此项目')
  const fn=(row,item)=>resolve(p,request,confirm,row,item)
  if(live.layer||live.items.some(x=>x.id===id&&x.reason==='retrospective')){
    const result=resolveCached(p,live.id,id,fn)
    requireThat(result,'线索已过期，请刷新')
    return result
  }
  const result=resolveReport(p,live.id,id,(row,item)=>{
    if(live.topicId){
      const cached=resolveCached(p,row.id,id,fn)
      requireThat(cached,'线索已变化，请重新核对')
      return cached
    }
    return fn(row,item)
  })
  requireThat(result,'回执已过期，请刷新')
  return result
}
