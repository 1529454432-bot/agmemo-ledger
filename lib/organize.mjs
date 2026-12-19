import {uncertain} from './claims.mjs'
import {randomUUID} from 'node:crypto'
import {day,requireThat,safeText} from './base.mjs'
import {readNotes,stripLinks,restrictedNote} from './notes.mjs'
import {standardTopics,checkTopics} from './recent.mjs'
import {binding,cleanBody,digest,ledger,get,put,registered,noteKey} from './ledger.mjs'
import {checkDue,historyStatus,sourceStamp} from './history.mjs'
export {noteKey}
import {tokens} from './tokens.mjs'

const minute=60000,hour=60*minute,days=24*hour
const limits={intervalHours:[1,720],threshold:[1,500],expiryDays:[0,30],deepDays:[1,90],
  idleMinutes:[0,1440],dailyCalls:[1,100],dailyTokens:[4096,1000000]}
const defaults=Object.freeze({mode:'manual',intervalHours:24,threshold:20,expiryDays:2,deepDays:7,
  idleMinutes:10,dailyCalls:3,dailyTokens:48000,milestones:true,includeTopics:true})
const engines=['manual','session','independent']
const modes={manual:'仅手动',session:'现有客户端',independent:'独立模型'}
const labels={intervalHours:'间隔小时',threshold:'条数阈值',expiryDays:'临期天数',deepDays:'深度检查天数',
  idleMinutes:'空闲分钟',dailyCalls:'每日调用上限',dailyTokens:'每日估算用量上限',milestones:'里程碑触发',includeTopics:'含标准缓存话题',mode:'执行方式'}
const display=x=>typeof x==='boolean'?(x?'开':'关'):modes[x]??x
export function exact(obj,keys){
  requireThat(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k)),'字段不匹配')
}
function validate(prefs){
  exact(prefs,Object.keys(defaults))
  requireThat(engines.includes(prefs.mode)&&['milestones','includeTopics'].every(k=>typeof prefs[k]==='boolean'),'整理选项无效')
  for(const [k,[min,max]] of Object.entries(limits))
    requireThat(Number.isSafeInteger(prefs[k])&&prefs[k]>=min&&prefs[k]<=max,labels[k]+'范围为 '+min+'–'+max)
  requireThat(!prefs.includeTopics||prefs.mode!=='independent','独立模型只允许使用长期笔记')
  return prefs
}
// Called under the installation's registration lock. Publish the registration
// inside the transaction so a failed publish cannot leave an active preset.
export function registerSession(p,publish){
  return ledger(p,db=>{
    const saved=get(db,'settings',null)
    if(!saved){
      const at=Date.now()
      put(db,'settings',{...defaults,mode:'session'})
      put(db,'queue',{started:at,changedAt:at,...get(db,'queue',{})})
    }
    publish()
    return saved?validate(saved).mode:'session'
  })
}
export function settings(p,values,confirm,at=Date.now()){
  registered(p)
  exact(values,Object.keys(defaults))
  return ledger(p,db=>{
    const old=get(db,'settings',defaults)
    // A separately configured provider is never a recipient of temporary
    // material, including when switching from the default session setting.
    const next=validate({...old,...values.mode==='independent'?{includeTopics:false}:{},...values})
    const diff=Object.keys(defaults).filter(k=>old[k]!==next[k])
    requireThat(diff.length,'整理设置没有变动')
    if(next.mode==='independent')requireThat(get(db,'provider',null),'请先在本机终端配置并确认独立模型')
    const state=get(db,'queue',{})
    const check=digest(binding(p),'settings',old,next,get(db,'provider',null),state.job??null).slice(0,32)
    const info=diff.map(k=>labels[k]+'　'+display(old[k])+' → '+display(next[k]))
    if(next.includeTopics)info.push('标准缓存中的临时话题和脱敏实验摘要将对当前客户端可见，跳过原文和加密库。')
    if(next.mode==='independent')info.push('单独启动的执行器可向已确认的模型端点发送本项目笔记摘录。')
    if(!confirm)return {status:'preview',confirm:check,preview:info.join('\n')+'\n已有领取凭据将失效。已审阅进度和当日用量保留。'}
    requireThat(confirm===check,'设置已变化，请重新预览')
    state.job=null
    state.started=at
    state.changedAt=at
    if(!next.includeTopics&&state.drafts)state.drafts=state.drafts.filter(x=>x.type!=='promote')
    put(db,'queue',state)
    put(db,'settings',next)
    return {status:'saved',settings:next}
  },!!confirm)
}

// The queue contains opaque content keys, never copies of topic text. Keep
// stable identifiers across footer moves when another subsection is appended.
export function sourceRows(p,prefs,at){
  const rows=readNotes(p,{only:['project','decisions','progress','mistakes']})
    .filter(r=>!restrictedNote(r))
    .map(r=>({...r,noteId:r.id,id:noteKey(p,r)}))
  const map=new Map()
  for(const row of rows){
    if(map.has(row.id))map.set(row.id,null)
    else map.set(row.id,row)
  }
  for(const [id,r] of map)if(!r)map.delete(id)
  if(prefs.includeTopics&&prefs.mode!=='independent')for(const x of standardTopics(p,at)){
    const id=digest(binding(p),x.id,x.layer,x.summary,x.expires).slice(0,24)
    safeText(x.summary)
    const study=x.study
    const priority=study&&['reported','failed'].includes(study.status)?2:study||x.work?.source?1:0
    map.set(id,{id,kind:'topic',date:day(new Date(x.at)),title:study?'实验摘要 · 待核实':'临时话题',searchable:x.summary,
      priority,expires:x.expires,flags:[]})
  }
  return map
}
function entry(r,changed){
  const {id,kind,date,title,flags,expires}=r
  const text=kind==='topic'?r.searchable:stripLinks(cleanBody(r.body).split(/\n+来源/)[0])
    .replace(/https?:\/\/\S+|\x60{3}[\s\S]*?(?:\x60{3}|$)/gu,'…').replace(/\s+/gu,' ').trim()
  const max=uncertain(flags)?1450:r.priority?900:420
  return {id,kind,date,title,flags,changed,expires,...r.concerns?.length?{concerns:r.concerns}:{},text:text.length>max?uncertain(flags)?'请复核完整记录。':text.slice(0,max-1)+'…':text}
}
const isTopic=x=>x.kind==='topic'
const milestone=r=>r.kind==='progress'&&r.flags.includes('verified')&&/里程碑|阶段完成|验收通过|发布完成|完成验收|milestone|released\b/iu.test(r.searchable)
const usage=at=>({date:day(new Date(at)),calls:0,tokens:0})
function stateOf(db,at){
  const q=get(db,'queue',{})
  const initial={started:at,changedAt:at,seen:[],drafts:[],log:[],used:usage(at),job:null}
  const s={...initial,...q}
  if(s.used.date!==initial.used.date)s.used=initial.used
  return s
}
// Share the organizer's daily project allowance. The preview is bound to
// the current usage count, so a confirmed invocation cannot be replayed.
export function auditBudget(p,cost,accept,at=Date.now()){
  registered(p)
  return ledger(p,db=>{
    requireThat(db&&Number.isSafeInteger(cost)&&cost>=4096,'缺少模型配置或估算用量无效')
    const prefs=validate(get(db,'settings',defaults)),s=stateOf(db,at)
    requireThat(s.used.calls<prefs.dailyCalls&&s.used.tokens+cost<=prefs.dailyTokens,'项目今日模型额度不足')
    if(accept({...s.used,dailyCalls:prefs.dailyCalls,dailyTokens:prefs.dailyTokens})){
      s.used.calls++
      s.used.tokens+=cost
      put(db,'queue',s)
    }
  },false)
}
function reconcile(s,rows,at){
  const ids=[...rows.keys()],stamp=digest(ids)
  if(s.stamp&&s.stamp!==stamp)s.changedAt=at
  s.stamp=stamp
  s.seen=s.seen.filter(id=>rows.has(id))
  const seen=new Set(s.seen)
  const changes=ids.filter(id=>!seen.has(id))
  s.drafts=s.drafts.filter(x=>x.sources.every(id=>rows.has(id)))
  if(s.report&&!s.report.sources.every(id=>rows.has(id)))delete s.report
  if(s.job){
    const j=s.job
    const expired=j.lease?.until<=at
    if(expired)delete j.lease
    if(!j.lease){
      if(expired||j.attempts||j.ids.some(id=>!rows.has(id)))j.ids=[...new Set([...j.ids,...changes])]
      j.ids=j.ids.filter(id=>rows.has(id))
      if(!j.ids.length)s.job=null
    }
  }
  return changes
}
// No process-wide project cache or cross-project index. Compare current
// source hashes while reserving work, and again on every submission.
export function withQueue(p,fn,at=Date.now(),{create=false,passive=false,readOnly=false}={}){
  registered(p)
  return ledger(p,db=>{
    const prefs=validate(get(db,'settings',defaults))
    const s=stateOf(db,at)
    if(passive&&!s.job&&prefs.mode==='manual')return {status:'idle'}
    const before=JSON.stringify(s)
    const rows=sourceRows(p,prefs,at)
    for(const r of rows.values())if(s.checks?.[r.id]?.concerns.length)r.concerns=s.checks[r.id].concerns
    const changes=reconcile(s,rows,at)
    const out=fn({p,db,prefs,s,rows,changes,at})
    if(db&&!readOnly&&before!==JSON.stringify(s))put(db,'queue',s)
    return out
  },create)
}
function due({s,changes,rows,prefs,at}){
  if(prefs.mode==='manual'||!changes.length)return
  const recent=changes.map(id=>rows.get(id))
  if(at-Math.max(s.changedAt,s.activity||0)<prefs.idleMinutes*minute)return
  if(prefs.expiryDays&&recent.some(r=>r.expires<=at+prefs.expiryDays*days))return 'expiry'
  if(prefs.milestones&&recent.some(milestone))return 'milestone'
  if(at-(s.deepAt||s.started)>=prefs.deepDays*days)return 'weekly'
  if(changes.length>=prefs.threshold)return 'threshold'
  if(at-(s.lastAt||s.started)>=prefs.intervalHours*hour)return 'interval'
}
function statusOf({s,prefs,at}){
  const {job,used}=s
  if(!job)return {status:'idle'}
  const {id,reason,ids,lease,retryAt,attempts}=job
  const idleAt=Math.max(s.changedAt,s.activity||0)+prefs.idleMinutes*minute
  const waiting=prefs.mode==='independent'&&!['queue','deep'].includes(reason)&&at<idleAt
  const status=lease?'busy':retryAt>at?'cooldown':s.drafts.length>=100?'review':
    used.calls>=prefs.dailyCalls||used.tokens+4096>prefs.dailyTokens?'budget':waiting?'waiting':'queued'
  return {id,reason,status,remaining:ids.length,until:lease?.until??(waiting?idleAt:undefined),retryAt,attempts,actor:lease?.actor}
}
export function snapshot(p,at=Date.now()){
  return withQueue(p,ctx=>{
    const {s,changes,prefs,rows}=ctx
    const drafts=s.drafts.map(x=>({...x,evidence:x.sources.map(id=>entry(rows.get(id),false))}))
    return {project:p.id,settings:prefs,used:s.used,changes:changes.length,total:rows.size,history:historyStatus(ctx),
      lastAt:s.lastAt,deepAt:s.deepAt,queue:statusOf(ctx),log:s.log,drafts,report:s.report}
  },at,{readOnly:true})
}
function enqueue(ctx,action){
  const {s,at,rows}=ctx
  if(s.job)return statusOf(ctx)
  if(action!=='tick'||ctx.prefs.mode!=='manual')checkDue(ctx)
  const {changes}=ctx
  const reason=action==='tick'?due(ctx):action
  if(!reason)return {status:'idle'}
  const deep=reason==='deep'||reason==='weekly'
  const ids=deep?[...rows.keys()]:[...changes]
  if(!ids.length)return {status:'idle'}
  if(reason==='expiry')ids.sort((a,b)=>(rows.get(a).expires??Infinity)-(rows.get(b).expires??Infinity))
  else{
    const priority=r=>milestone(r)?3:r.concerns?.length?2:r.priority??0
    ids.sort((a,b)=>priority(rows.get(b))-priority(rows.get(a)))
  }
  s.job={id:randomUUID(),ids,reason,at,attempts:0}
  return statusOf(ctx)
}
export function schedule(p,action='tick',at=Date.now(),guard){
  requireThat(['tick','queue','deep','cancel'].includes(action),'未知整理操作')
  if(action==='tick'){
    registered(p)
    try{checkTopics(p,at)}catch{}
  }
  return withQueue(p,ctx=>{
    guard?.(ctx)
    if(action==='cancel'){
      ctx.s.job=null
      return {status:'idle'}
    }
    return enqueue(ctx,action)
  },at,{create:['queue','deep'].includes(action),passive:action==='tick'})
}
export function activity(p,actor,offer,at=Date.now()){
  return withQueue(p,ctx=>{
    const {s,prefs}=ctx
    const result=offer&&prefs.mode!=='independent'?enqueue(ctx,'tick'):null
    if(prefs.mode!=='manual')s.activity=at
    if(result?.status!=='queued'||at-(s.job.notices?.[actor]?.at||0)<15*minute)return false
    s.job.notices??={}
    s.job.notices[actor]={at,proof:digest(binding(p),actor,offer)}
    return true
  },at,{passive:true})===true
}

// Estimate conservatively in UTF-8 bytes, reserving space for the contract
// and response. This is a local throttle, not a provider's billing counter.
const reserve=3072
function batch({s,rows,prefs}){
  const {ids,reason}=s.job
  const topics=isTopic(rows.get(ids[0]))
  const entries=[],focus=[]
  let left=Math.min(12000,prefs.dailyTokens-s.used.tokens-reserve)
  const add=(r,changed)=>{
    const item=entry(r,changed)
    if(!entries.length&&Buffer.byteLength(JSON.stringify(item))+1>left){
      item.text=uncertain(item.flags)?'请复核完整记录。':item.text.slice(0,100)+'…'
      item.title=item.title.slice(0,64)
    }
    const cost=Buffer.byteLength(JSON.stringify(item))+1
    if(cost>left)return false
    left-=cost
    entries.push(item)
    if(changed)focus.push(item.id)
    return true
  }
  for(const id of ids){
    const row=rows.get(id)
    if(isTopic(row)!==topics)continue
    if(!add(row,true)||entries.length>=12)break
  }
  if(!topics&&focus.length&&left>180){
    // Related older evidence makes incremental reviews meaningful without
    // starting an embedding engine or handing the model the whole notebook.
    const terms=new Set(entries.flatMap(e=>tokens(e.title+' '+e.text)))
    const score=r=>new Set(tokens(r.searchable.slice(0,550)).filter(w=>terms.has(w))).size
    const candidates=[...rows.values()].filter(r=>!isTopic(r)&&!focus.includes(r.id))
      .map(r=>[score(r),r]).filter(([n])=>n).sort(([a],[b])=>b-a)
    for(const [,r] of candidates.slice(0,4))add(r,false)
  }
  const cost=Buffer.byteLength(JSON.stringify(entries))-1+reserve
  return {entries,focus,cost,reason}
}
export function claim(p,actor,at=Date.now(),ticket=''){
  requireThat(['codex','antigravity','client','provider'].includes(actor),'不支持此执行来源')
  return withQueue(p,ctx=>{
    const {s,prefs}=ctx
    if((actor==='provider')!==(prefs.mode==='independent'))return {status:'idle'}
    const permit=ticket&&digest(binding(p),actor,ticket)
    if(permit)requireThat(s.job?.notices?.[actor]?.proof===permit,'该批次已取消或邀请已失效')
    const state=enqueue(ctx,'tick')
    if(state.status!=='queued')return state
    requireThat(!permit||!s.permits?.includes(permit),'本轮已领取过任务')
    const {entries,focus,cost,reason}=batch(ctx)
    if(!focus.length||cost+s.used.tokens>prefs.dailyTokens)return {...state,status:'budget'}
    const token=randomUUID(),until=at+15*minute
    const keys=entries.map(x=>x.id)
    s.job.lease={actor,proof:digest(binding(p),token,ticket),until,focus,keys,stamp:sourceStamp(ctx,keys)}
    if(permit)s.permits=[permit,...(s.permits??[])].slice(0,100)
    s.used.calls++
    s.used.tokens+=cost
    return {status:'claimed',id:s.job.id,reason,token,until,entries}
  },at,{passive:true})
}
function verify({p,s,at},actor,token,ticket){
  const lease=s.job?.lease
  requireThat(lease&&lease.until>at&&actor===lease.actor&&typeof token==='string'&&
    digest(binding(p),token,ticket)===lease.proof,'任务已过期、已提交或不属于当前项目和客户端')
  return lease
}
export function logEvent(s,event){
  s.log=[event,...s.log].slice(0,30)
}
export function release(p,actor,token,at=Date.now(),ticket=''){
  return withQueue(p,ctx=>{
    verify(ctx,actor,token,ticket)
    const {s}=ctx,j=s.job
    delete j.lease
    j.attempts++
    j.retryAt=at+minute*Math.min(60,5*2**(j.attempts-1))
    logEvent(s,{at,actor,status:'retry',reason:j.reason})
    return statusOf(ctx)
  },at)
}
export function finish(p,actor,token,validateResult,at=Date.now(),ticket=''){
  return withQueue(p,ctx=>{
    const {s,rows}=ctx,j=s.job
    const lease=verify(ctx,actor,token,ticket)
    requireThat(lease.keys.every(id=>rows.has(id))&&lease.stamp===sourceStamp(ctx,lease.keys),'任务来源已变化，请释放后重试')
    const result=validateResult({...ctx,lease,actor})
    requireThat(result&&Number.isSafeInteger(result.count),'整理结果无效')
    const finished=new Set(lease.focus)
    s.seen=[...new Set([...s.seen,...finished])]
    j.ids=j.ids.filter(id=>!finished.has(id))
    delete j.lease
    j.attempts=0
    if(!j.ids.length){
      s.lastAt=at
      if(['deep','weekly'].includes(j.reason))s.deepAt=at
      s.job=null
    }
    logEvent(s,{at,actor,status:'completed',reason:j.reason,processed:finished.size,count:result.count})
    return {status:'completed',count:result.count,remaining:j.ids.length}
  },at)
}
