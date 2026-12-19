// Only the local manager and CLI expose these actions. The memory server
// cannot approve a backfill, dismiss a finding or alter the project's rules.
import {requireThat,privacyStatus} from './base.mjs'
import {binding,digest,registered,noteKey,cleanBody} from './ledger.mjs'
import {commitSection,allowedFields,prepare} from './record.mjs'
import {isFinding,linesOf} from './claims.mjs'
import {riskLabels,evidence,evidencePreview} from './evidence.mjs'
import {sourceSpec,sourceRisk} from './source-range.mjs'
import {exact} from './organize.mjs'
import {writeRestriction} from './policy.mjs'
import {crossProject,publicSummary,reviewState} from './global-eval.mjs'
import {staleDays} from './history.mjs'
import {deny,explain} from './rejections.mjs'
import {capability,reviewable,rulesFor,overall} from './outcomes.mjs'
import {recentReports,recentFailures,resolveReport,rateReport} from './turns.mjs'
import {quality,insights} from './quality.mjs'
import {cachedReports,resolveCached,reviewData,reviewTrial,history,resolvePreference,suggestedPreferences as suggested} from './recent.mjs'
import {preferenceFields} from './preference-choice.mjs'
import {evolutionAction,evolutionStatus,pendingDirections} from './preference-evolution.mjs'
import {readNotes,restrictedNote} from './notes.mjs'
import {recoverReview} from './recover.mjs'
import {projectWriteback,projectPrivacy} from './setup.mjs'

// Legacy turns may list individual checks even when the whole call was
// refused. Only an explicit item-level disposition establishes isolation.
function isolationSummary(row){
  if(!row.items.some(x=>x.isolated&&x.status==='blocked'))return
  const counts={saved:0,isolated:0}
  for(const item of row.items){
    let key=item.status
    if(item.isolated&&key==='blocked')key='isolated'
    if(['review','missed'].includes(key)&&!reviewable(row,item))key=row.closed?'unknown':'pending'
    counts[key]=(counts[key]??0)+1
  }
  return counts
}

// A later save may already cover a draft. This is a live inbox projection,
// never an acknowledgement, a change to a receipt, or a matching by topic.
// Recalculate from the original proof on every read, including after undo.
function coveredNote(p,row,item,draft,source,{notes,at,checks}){
  const {entry,fingerprint}=draft
  if(!fingerprint||source.fingerprint!==fingerprint||source.weak||!(draft.expires>at)||
    !isFinding(entry)||entry.kind!=='verified'||entry.claims?.some(c=>c.kind!=='verified')||
    row.refusal||item.preflight==='scope'||item.isolated||item.code&&!['TURN_LIMIT','RULE_FILTERED'].includes(item.code))return
  const body=linesOf(entry).join('\n\n')+'\n\n来源为'+entry.source+'，见[项目依据](../'+entry.ref+')。'
  const matches=notes.filter(n=>n.kind===entry.target&&n.title===entry.title&&n.links===1&&
    cleanBody(n.body).replace(/记录工具为 (?:Codex|Antigravity)。$/u,'')===body)
  if(matches.length!==1)return
  const [hit]=matches,key=noteKey(p,hit),state=checks(),prior=state?.checks[key]
  if(!prior||prior.base!==digest([fingerprint])||prior.current!==prior.base||prior.concerns?.length!==0||
    state.blocked.has(key)||at-Math.max(Date.parse(hit.date),prior.reviewed??0)>=staleDays*86400000)return
  return {id:hit.id,title:hit.title,body:hit.body}
}

function reviewCard(p,row,item,draft,topic,view){
  const {notes,cards}=view
  if(row.localOnly)return {origin:'missing',protected:true,problem:'本轮仅限本项目，未保留原稿。',
    question:'只可手动补录本项目有依据的结论，请勿填写原文。'}
  if(!draft||draft.rowId!==row.id||draft.entry?.target!==item.target)
    return cards?recoverReview(row,item,topic,notes):{origin:'missing'}
  const {entry,expires,fingerprint}=draft
  const source=evidence(p,entry,{allowWeak:true})
  if(source.code==='SENSITIVE_RECORD')return {origin:'missing',expires,protected:true,
    problem:'原依据现在可能含敏感信息，已隐藏候选内容和引用位置。',
    question:'请在本机核对依据。此处不会展示或保存原稿。'}
  const card={origin:'original',entry,expires,question:'内容和适用条件是否准确，值得保留在本项目中吗？'}
  const existing=coveredNote(p,row,item,draft,source,view)
  if(existing)return {...card,covered:true,existing,question:'已有相同结论和依据，无需重复处理。'}
  if(!cards)return card
  if(item.preflight==='scope')return {...card,question:item.target==='profile'&&crossProject.test(entry.summary)?
    '这条偏好是否适用于所有项目？确认范围后仍需通过共享评估。':'仅用于本次任务，还是作为本项目的约定或个人偏好？'}
  if(!isFinding(entry))return {...card,question:'请核实原始依据和适用范围。'}
  if(item.code==='UNCONFIRMED_REQUEST')return {...card,question:'哪些是已核实的事实？请去掉未经确认的用户归因。',problem:'请先修改内容并重新预览。'}
  try{
    if(source.code)return {...card,field:'ref',problem:'原依据当前无法核实。',question:'哪份项目文件可以验证这条结论？'}
    const plan=resolve(p,{action:'record',id:item.id,entry},undefined,row,item,true,draft)
    if(plan.existing){
      const hit=notes.find(n=>n.file===plan.existing.file&&n.line===plan.existing.line)
      const same=plan.status==='duplicate'
      const problem=fingerprint!==source.fingerprint?'原依据已变化，请核实最新文件和适用范围。':
        same?'已有相同结论，尚未确认依据与适用范围完全一致。':'已有相近记忆，请对照原文。'
      return {...card,existing:hit&&{id:hit.id,title:hit.title,body:hit.body},problem,
        question:same?'已有记忆是否覆盖这次结果？':'这次新增了哪些内容？请合并到已有记忆，或只保留独立的新发现。'}
    }
    const risks=[...new Set([...(item.risks??[]).map(k=>riskLabels[k]),...(plan.risks??[]).map(x=>x.message)])]
    if(fingerprint!==source.fingerprint)return {...card,risks,recheck:true,problem:'依据已变化，请核对最新文件后重新预览。',question:'新依据仍然支持这些结论吗？'}
    if(risks.length)card.question='请核对下方提示。依据能支持所列结果及适用条件吗？'
    return {...card,risks,confirm:plan.confirm}
  }catch{return {...card,problem:'当前内容未通过写入检查，请核对依据和结论后再预览。'}}
}

function practice(p,trial,request,confirm){
  const {id,at,expires}=trial
  const entry={target:'progress',kind:'verified',title:'体验示例 · 网格加密对照实验',
    summary:'将网格步长从 0.10 减半到 0.05 后，三次复算的相对误差均低于 1%。',
    claims:[{kind:'limitation',text:'只验证了常温工况，尚未测试其他温度。'}],
    source:'模拟数据 · 常温复算三次，误差分别为 0.82%、0.76%、0.79%',ref:'example/grid.csv'}
  const key=action=>digest(binding(p),'practice-v1',id,action,entry).slice(0,32)
  if(!request)return {id,at,client:'demo',layer:'demo',category:p.category,status:'review',closed:true,
    items:[{id,target:entry.target,status:'review',reason:'rule',review:{origin:'demo',entry,expires,confirm:key('record'),
      question:'这组数据能支持常温下误差低于 1% 的结论吗？',problem:'仅供体验。数据和文件均为虚构，确认后仅移除示例，不写入项目笔记。'}}]}
  const {action}=request
  requireThat(['dismiss','record'].includes(action),'此示例仅供体验')
  const submitted=action==='record'?request.entry:entry
  exact(submitted,allowedFields)
  requireThat(isFinding(submitted)&&submitted.target==='progress','请选择进展')
  const token=digest(binding(p),'practice-v1',id,action,submitted).slice(0,32)
  if(!confirm)return {status:'preview',preview:'仅结束本次体验，不写入项目笔记。'+(action==='record'?'\n\n'+submitted.title+'\n'+submitted.summary:''),confirm:token}
  requireThat(confirm===token,'体验卡片已变化，请重新核对')
  reviewTrial(p,'finish',id)
  return {status:'saved',demo:true,warning:'体验完成。示例已移除，项目笔记没有变化。'}
}

// A human confirmation supplies the adoption evidence. The local reference
// explains the project recording convention, never the user's intent.
function reviewPreference(p,request,confirm){
  exact(request,['action','id','choice','ref'])
  const {id,choice,ref}=request
  requireThat(['project','global','dismiss'].includes(choice),'请选择保留范围或忽略。')
  return resolvePreference(p,id,row=>{
    const [item]=suggested(p,[row])
    requireThat(item,'已经保存过相同主题，请刷新。')
    const guard=digest(binding(p),p.category,p.admission,choice,item)
    if(choice==='dismiss'){
      if(!confirm)return {status:'preview',confirm:guard.slice(0,32),preview:'忽略「'+item.title+'」的现有建议。长期笔记保持不变。'}
      requireThat(confirm===guard.slice(0,32),'建议已变更，请刷新。')
      return {status:'saved',message:'已忽略，未写入偏好。'}
    }
    const fields=preferenceFields({key:item.key,scope:choice})
    const references=ref?[ref]:['docs/preferences.md','AGENTS.md']
    const source=references.find(file=>{
      const result=evidence(p,{...fields,ref:file},{allowWeak:true})
      return result.fingerprint&&!result.code&&(ref||!result.weak||/AgentMemory[\s\S]{0,4000}(?:偏好|profile)/iu.test(evidencePreview(p,file).text??''))
    })
    requireThat(source,'未找到可核对的偏好或记录约定。请指定项目内说明文件。')
    const entry={...fields,ref:source}
    return commitSection(p,confirm,()=>{
      const plan=prepare(p,entry,'',{binding:guard})
      requireThat(plan.result.status==='preview','已有相近记录，请先核对原文。')
      plan.result.preview=(choice==='project'?'仅本项目使用。':'所有项目适用。通过共享评估后可自动共享，仍可撤回。')+
        '确认仅保存以下协作偏好，不授予工具权限。\n\n'+plan.result.section
      return plan
    },entry.title,{actor:'manager',op:'append'})
  })
}
export function writebackStatus(p,at=Date.now(),{cards=true}={}){
  const rows=new Map()
  let turnsUnavailable=false
  try{for(const row of recentReports(p,at))rows.set(row.id,row)}catch{turnsUnavailable=true}
  let cacheUnavailable=false,queue
  try{
    queue=reviewData(p,at)
    for(const r of cachedReports(p,at)){
      const live=rows.get(r.id)
      if(!live)rows.set(r.id,r)
      else if(!live.localOnly){
        live.topicId=r.topicId
        if(r.layer==='draft')live.cachedDraft=true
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
  if(queue?.trial)rows.set(queue.trial.id,practice(p,queue.trial))
  const all=[...rows.values()].sort((a,b)=>b.at-a.at)
  // Keep all actionable findings visible even if many newer chats were skipped.
  const recent=all.filter((r,i)=>i<128||r.items.some(x=>reviewable(r,x)))
  const metrics=quality(recent)
  const inbox={drafts:0,clues:0,covered:0}
  const waiting=recent.some(r=>r.items.some(i=>reviewable(r,i)))
  const topics=new Map(cards&&waiting&&!cacheUnavailable&&p.admission?.research!==false?history(p,at,{review:true}).map(t=>[t.id,t]):[])
  let state
  const view={cards,at,notes:[],checks:()=>{
    if(state===undefined)try{state=reviewState(p)}catch{state=null}
    return state
  }}
  if(waiting&&(cards||queue?.drafts.size))try{
    view.notes=readNotes(p).filter(n=>!restrictedNote(n))
  }catch{} // Unreadable notes cannot silence a review.
  for(const row of recent){
    const counts=isolationSummary(row)
    if(counts)row.isolation=counts
    // A shared topic cannot distinguish safe observations from an isolated
    // one. Independent items may still display their own approved drafts.
    const topic=counts||row.refusal==='SENSITIVE_RECORD'?undefined:topics.get(row.topicId)
    if(row.refusal||row.inputBlocked)row.help=explain(row.refusal||row.inputBlocked,row.refusalField,undefined,undefined,row.inputReason)
    for(const item of row.items){
      if(reviewable(row,item)){
        const card=row.layer==='demo'?item.review:reviewCard(p,row,item,queue?.drafts.get(item.id),topic,view)
        if(cards)item.review=card
        else delete item.review
        item.inbox=card.covered?'covered':['original','demo'].includes(card.origin)?'drafts':'clues'
        inbox[item.inbox]++
      }
      if(item.code)item.help=explain(item.code,item.field,
        item.code==='SENSITIVE_RECORD'&&!item.isolated?undefined:item.preflight)
      if(item.limit)item.limitHelp=explain(item.limit,'settings')
      if(item.exposure)item.sourceRisk=sourceRisk(item.exposure)
      if(item.trail)item.steps=item.trail.map(t=>explain(t.code,t.field,'revise'))
    }
  }
  const trends=insights(recent,at)
  const failures=recentFailures(p,at)
  const hookFailures=failures?.filter(f=>f.hook).length??0
  // Link only an exact turn supplied by the admission check. Never infer it
  // from adjacent timestamps, a shared client or the most recent session.
  for(const f of failures??[]){
    const turn=f.turn&&recent.find(r=>r.id===f.turn&&r.client===f.client)
    const help=explain(f.code,undefined,undefined,f.hook)
    if(turn)(turn.failures??=[]).push({id:f.id,at:f.at,stage:f.stage,help})
    else recent.push({id:f.id,at:f.at,client:f.client,layer:'diagnostic',status:'blocked',
      closed:true,items:[],refusal:f.code,refusalStage:f.stage,help,...f.hook?{hook:f.hook}:{}})
  }
  if(failures?.length)recent.sort((a,b)=>b.at-a.at)
  const evolution=evolutionStatus(p,queue,at)
  const preferences=pendingDirections(p,suggested(p,queue?.preferences),evolution)
  return {pending:inbox.drafts+inbox.clues,inbox,recent,preferences,evolution,turnsUnavailable,failuresUnavailable:failures===null,mcpFailures:(failures?.length??0)-hookFailures,hookFailures,
    cacheUnavailable,riskLabels,quality:metrics,insights:trends,privacy:privacyStatus(p),settings:rulesFor(p),capabilities:{
    codex:capability(p,'codex'),antigravity:capability(p,'antigravity')}}
}

function resolve(p,request,confirm,row,item,comparing=false,draft){
  const {action,choice}=request
  const rules=privacyStatus(p).effective
  const scope=action==='scope'
  if(scope){
    requireThat(!row.localOnly||choice==='task','本轮仅限本项目，不能补录偏好或约定')
    requireThat(row.closed&&!row.refusal&&item.preflight==='scope'&&item.reason==='scope'&&
      (['task','profile','convention'].includes(choice)||choice==='sharedProfile'&&item.target==='profile'),'仅可为本项目尚未确认的线索选择范围')
    requireThat(choice==='task'||rules.ambiguous==='ask'&&(choice!=='convention'||rules.conventions),'当前设置不允许保留此类约定')
    requireThat(choice!=='task'||request.entry===undefined,'仅本次任务无需填写内容')
  }
  const guard=digest(binding(p),p.category,action,row?.id,item,choice,rules,rulesFor(p),draft?.entry,draft?.fingerprint)
  if(action==='dismiss'||scope&&choice==='task'){
    const key=guard.slice(0,32)
    if(!confirm)return {status:'preview',preview:'将这项线索标为无需记录。已有项目笔记保持不变。',confirm:key}
    requireThat(confirm===key,'预览已过期，请重新核对')
    return {status:'saved',...scope?{scopeChoice:'task'}:{}}
  }
  const entry=request.entry
  if(draft?.entry)requireThat(evidence(p,draft.entry,{allowWeak:true}).code!=='SENSITIVE_RECORD',
    '原依据现在可能含敏感信息，不能继续处理本项')
  if(scope){
    exact(entry,['target','kind','title','summary','source','ref'])
    const shared=choice==='sharedProfile'
    requireThat(entry.target===(shared?'profile':choice)&&entry.kind==='request','请确认本次选择的适用范围')
    if(shared)requireThat(crossProject.test(entry.summary)&&publicSummary(entry.title,entry.summary),
      '请在正文中明确跨项目适用范围，去掉敏感信息和项目细节。')
    if(choice==='profile')requireThat(!crossProject.test(entry.summary),'当前选择仅限本项目。请移除跨项目表述，或改选全局个人偏好。')
    const result=commitSection(p,confirm,()=>{
      const source=evidence(p,entry,{allowWeak:true})
      requireThat(source.fingerprint&&!source.code,'请提供本项目内可复核且不含敏感信息的依据')
      const planned=prepare(p,entry,'',{confirmedConvention:choice==='convention',binding:digest(guard,source.fingerprint)})
      const r=planned.result
      requireThat(r.status==='preview',r.status==='duplicate'?'已有相同内容，未重复写入':'已有相近的记录，请先复核合并')
      r.preview=(shared?'全局个人偏好 · 先写入来源项目，再按设置参加共享评估。安全检查与评分通过后可能自动向所有项目开放，仍可撤回。':
        choice==='convention'?'项目约定':'本项目的个人偏好')+' · '+r.file+'。仅确认以下内容，不授权后续任务。'+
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
    const session={outcome:{deferred:true},privacy:row?.localOnly?{noShare:true}:undefined}
    const code=writeRestriction(p,session,entry)
    requireThat(!code,code?deny(code).reason:'')
    const prepared=prepare(p,entry,'',session)
    const result=prepared.result
    if(comparing&&result.existing)return prepared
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
  if(action==='evolution'){
    exact(request,['action','id','choice'])
    return evolutionAction(p,request,confirm)
  }
  if(action==='preference')return reviewPreference(p,request,confirm)
  if(action==='status'){
    exact(request,['action'])
    return writebackStatus(p)
  }
  if(action==='evidence'){
    exact(request,['action','id'])
    requireThat(confirm===undefined,'查看依据不接受确认摘要')
    const current=writebackStatus(p).recent.flatMap(r=>r.items).find(x=>x.id===request.id)?.review
    requireThat(current?.origin==='original'&&current.entry?.ref&&!current.field,'当前没有可核对的项目依据')
    const {text,truncated}=evidencePreview(p,current.entry.ref)
    requireThat(text,'依据已失效或不适合显示，请从本机项目核对')
    const {first,last}=sourceSpec(current.entry.ref)
    return {text,truncated,...first?{range:{start:first,end:last}}:{}}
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
  const status=writebackStatus(p,Date.now(),{cards:false})
  // Without the cache, a live item cannot be reconciled with a potential
  // second copy. Do not acknowledge a resolution that could reappear later.
  requireThat(!status.cacheUnavailable,'临时缓存不可用，恢复访问后再处理这条线索')
  const live=status.recent.find(r=>r.items.some(x=>x.id===id&&reviewable(r,x)))
  requireThat(live,'线索已处理、过期或不属于此项目')
  if(live.layer==='demo')return practice(p,live,request,confirm)
  const fn=(row,item,draft)=>resolve(p,request,confirm,row,item,false,draft)
  if(live.layer||live.items.some(x=>x.id===id&&x.reason==='retrospective')){
    const result=resolveCached(p,live.id,id,fn)
    requireThat(result,'线索已过期，请刷新')
    return result
  }
  const result=resolveReport(p,live.id,id,(row,item)=>{
    if(live.topicId||live.cachedDraft){
      const cached=resolveCached(p,row.id,id,fn)
      requireThat(cached,'线索已变化，请重新核对')
      return cached
    }
    return fn(row,item)
  })
  requireThat(result,'回执已过期，请刷新')
  return result
}
