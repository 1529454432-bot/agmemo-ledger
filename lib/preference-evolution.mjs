// The comparison pool never reads another project's notes or cache. A
// single observation stays inside the local short-term envelope. Only a
// completed pair can nominate one of the fixed, low-risk directions.
import {randomUUID} from 'node:crypto'
import {hash,projects,requireThat} from './base.mjs'
import {identity,concrete} from './shared-scope.mjs'
import {readNotes} from './notes.mjs'
import {reviewData,clearDirections} from './recent.mjs'
import {evolutionStore} from './global-memory.mjs'
import {evolutionText} from './preference-signal.mjs'
import {byPreferenceScore,preferenceEvolutionScore} from './preference-score.mjs'

const day=86400000
const digest=(...values)=>hash(JSON.stringify(values))
const changed='偏好、依据或权限已经变化，请刷新后核对。'
const blocked={blocked:true,enabled:false,items:[]}
const unavailable={unavailable:true,enabled:false,items:[]}
const eligible=(p,queue)=>queue?.mode&&queue.mode!=='strict'&&p.admission?.ambiguous!=='skip'
const match=(x,y)=>x.owner!==y.owner&&x.samples.every(a=>!y.samples.includes(a))
const different=(x,y)=>x.families.some(a=>y.families.some(b=>a!==b))

function context(p,state,auto,manual,queue,at){
  const registered=projects(p.base)
  const current=registered.find(x=>x.id===p.id&&x.root===p.root)
  const binding=current&&identity(current)
  requireThat(binding&&current.category===p.category,changed)
  const name=b=>digest(state.salt,b)
  const owner=name(binding)
  const active=new Map()
  if(state.topics.length)for(const item of registered){
    if(!concrete(item.category)||item.admission?.ambiguous==='skip')continue
    const bound=identity(item)
    if(bound)active.set(name(bound),item.category)
  }
  const saved=state.topics.length||state.salt?readNotes(current,{only:['profile']}):[]
  const fixed=key=>{
    const text=evolutionText(key)
    return !text||manual.has(text.title)||queue?.imports?.includes(key)||
      saved.some(x=>x.title===text.title||x.body.includes(text.body))
  }
  return {state,owner,active,auto,at,category:current.category,fixed,enabled:!state.disabled.includes(owner)}
}

// Re-evaluate all proof pairs against the live registry. A new category
// never inherits the old vote. Expired singletons cannot bootstrap a pair.
function scopeOf(ctx,topic){
  const {owner,active,category,auto,at}=ctx
  const own=topic.votes.find(v=>v.owner===owner)
  const voters=auto?topic.votes.filter(v=>v.share&&active.get(v.owner)===v.category&&
    !topic.exceptions[v.owner]&&(v.stable||at<v.at+30*day)):[]
  const stable=new Set()
  // Keep one valid pair per scope. Prefer the pair with the most recent
  // older vote, so one new vote alone cannot refresh unrelated evidence.
  const fresher=(pair,a,b)=>!pair||Math.min(a.at,b.at)>Math.min(pair[0].at,pair[1].at)?[a,b]:pair
  let all,related
  for(const [i,a] of voters.entries())for(const b of voters.slice(i+1)){
    if(!match(a,b))continue
    if(a.category===b.category){
      if(a.category===category)related=fresher(related,a,b)
    }else if(different(a,b))all=fresher(all,a,b)
    else continue
    stable.add(a)
    stable.add(b)
  }
  const exception=topic.exceptions[owner]
  if(exception!=='local'&&(all||related))return {scope:all?'all':'category',stable,own,proof:all??related}
  if(own&&at<own.at+14*day)return {scope:'trial',expires:own.at+14*day,stable,own,proof:[own]}
  if(own&&own.share&&auto&&active.get(owner)===own.category&&at<own.at+30*day&&exception!=='local')return {scope:'candidate',expires:own.at+30*day,stable,own,proof:[own]}
  return {stable,own}
}
function collect(ctx){
  for(const topic of ctx.state.topics){
    const {stable}=scopeOf(ctx,topic)
    topic.votes=topic.votes.filter(v=>{
      if(ctx.auto)v.stable=stable.has(v)
      return v.stable||ctx.at<v.at+(v.share?30:14)*day
    })
  }
}
const reasons={
  trial:'7 天内在两个独立完成的任务中提出，至少一次明确确认或纠正。在本项目试用 14 天。',
  candidate:'本项目试用已结束，已停止召回。仅在首次采用后 30 天内等待独立印证。',
  category:'同类别的独立项目分别达到试用条件，按当前类别生效。',
  all:'不同类别与不同任务类型分别印证了相同偏好，适用于所有参与项目。'
}
function view(ctx,{rank=false}={}){
  const {enabled,owner,fixed,state}=ctx,items=[]
  if(enabled)for(const topic of state.topics){
    const {key,id}=topic
    if(fixed(key)||topic.withdrawn)continue
    const {scope,expires,own,proof}=scopeOf(ctx,topic)
    const flag=topic.exceptions[owner]
    const status=['excluded','paused'].includes(flag)?flag:'active'
    if(!scope&&status==='active')continue
    const reason=status==='paused'?'检测到相反要求，已暂停本项目使用。解除后才能继续。':
      status==='excluded'?'已排除本项目，不会在这里召回。':reasons[scope]+(flag==='local'?' 已退出跨项目比对。':'')
    const actions=status!=='active'?['restore']:['exclude',...own&&flag!=='local'&&own.share?['local']:[],'withdraw']
    const item={id,...evolutionText(key),scope:scope??'candidate',status,reason,...expires?{expires}:{},actions}
    if(rank)item.preferenceScore=preferenceEvolutionScore(status,proof,ctx.at)
    items.push(item)
  }
  return {enabled,items:rank?items.sort(byPreferenceScore):items}
}
export function evolutionStatus(p,queue,at=Date.now(),{rank=true}={}){
  if(!queue)return unavailable
  if(!eligible(p,queue))return blocked
  try{
    return evolutionStore(p.base,false,(state,auto,manual)=>{
      if(!state.salt)return {enabled:true,items:[]}
      return view(context(p,state,auto,manual,queue,at),{rank})
    })
  }catch{return unavailable}
}
// Do not turn the same observations back into manual suggestions after a
// withdrawal. Imported history stays under the user's separate review.
export function pendingDirections(p,rows,evolution){
  if(!rows.length)return rows
  try{
    const stopped=evolutionStore(p.base,false,state=>new Set(state.topics.filter(t=>t.withdrawn).map(t=>t.key)))
    return rows.filter(row=>row.history||!stopped.has(row.key)&&!evolution.items.some(x=>x.title===evolutionText(row.key)?.title))
  }catch{return rows.filter(row=>row.history)}
}
export function evolvedPreferences(p){
  try{
    const labels={trial:'项目试用偏好',category:'同类偏好',all:'全局偏好'}
    // Presentation priority cannot change the order of a bounded recall.
    return evolutionStatus(p,reviewData(p),Date.now(),{rank:false}).items.filter(r=>r.status==='active'&&labels[r.scope])
      .map(({title,body,scope})=>({kind:'preference',title,summary:body,automatic:labels[scope]}))
  }catch{return []}
}

// Called only after the short-term transaction commits. Anchors and task
// IDs are compared locally and the latter never enter the comparison pool.
export function nominate(p,events,at){
  if(!events?.length)return
  const queue=reviewData(p,at)
  if(!eligible(p,queue))return
  evolutionStore(p.base,true,(state,auto,manual)=>{
    const ctx=context(p,state,auto,manual,queue,at)
    if(!ctx.enabled)return
    collect(ctx)
    for(const {key,negative,pair} of events){
      if(ctx.fixed(key))continue
      let topic=state.topics.find(t=>t.key===key)
      if(topic?.withdrawn)continue
      if(!topic){
        topic={key,id:randomUUID(),votes:[],exceptions:{}}
        state.topics.push(topic)
      }
      const {owner,category}=ctx
      if(negative){
        topic.exceptions[owner]='paused'
        continue
      }
      if(!pair||topic.exceptions[owner]||scopeOf(ctx,topic).scope)continue
      topic.votes=topic.votes.filter(v=>v.owner!==owner)
      const share=auto&&concrete(category)
      topic.votes.push({owner,category,share,at:Math.floor(at/60000)*60000,
        samples:share?pair.map(x=>digest(state.salt,x.anchor)):[],
        families:share?[...new Set(pair.map(x=>x.family).filter(x=>x!=='other'))]:[]})
    }
    collect(ctx)
  })
}

// Cache erasure invalidates contributions. Explicit exclusions and prior
// withdrawals are decisions, so clearing observations cannot undo them.
export function dropContributions(p,key){
  if(!evolutionStore(p.base,false,state=>state.topics.length))return
  evolutionStore(p.base,true,(state,auto,manual)=>{
    const ctx=context(p,state,auto,manual,null,Date.now())
    for(const topic of state.topics){
      if(key&&topic.key!==key)continue
      topic.votes=topic.votes.filter(v=>v.owner!==ctx.owner)
      if(topic.exceptions[ctx.owner]==='local')delete topic.exceptions[ctx.owner]
    }
    collect(ctx)
  })
}
const descriptions={
  enable:'开启本项目的低风险偏好试用。仅新任务可提供依据，适用的共享偏好也会生效。',
  disable:'关闭本项目的自动偏好并移除本项目提供的试用依据。其他项目的适用范围可能缩小。',
  withdraw:'在所有项目撤销这项自动偏好，移除全部试用依据，不再自动收录这个方向。',
  exclude:'在本项目停止使用并暂停贡献，其他项目的适用范围可能缩小。',
  restore:'解除本项目例外，按仍有效的依据重新判断是否适用。',
  local:'移除本项目的跨项目依据。仅在原试用期限内继续在此使用，到期停止。'
}
export function evolutionAction(p,{id,choice},confirm){
  const queue=reviewData(p)
  requireThat(eligible(p,queue),changed)
  const result=evolutionStore(p.base,!!confirm,(state,auto,manual)=>{
    // The first settings preview may precede creation of the store.
    const ctx=context(p,state,auto,manual,queue,Date.now()),{owner,enabled}=ctx
    const settings=id==='settings'
    const item=settings?null:view(ctx).items.find(x=>x.id===id)
    requireThat(settings?choice===(enabled?'disable':'enable'):item?.actions.includes(choice),changed)
    const signature=digest(identity(p),p.category,id,choice,item,state.topics,state.disabled,auto).slice(0,32)
    if(!confirm)return {status:'preview',confirm:signature,preview:(item?item.title+'\n'+item.body+'\n\n':'')+descriptions[choice]}
    requireThat(confirm===signature,changed)
    if(settings){
      state.disabled=state.disabled.filter(x=>x!==owner)
      if(choice==='disable'){
        state.disabled.push(owner)
        for(const t of state.topics)t.votes=t.votes.filter(v=>v.owner!==owner)
      }
    }else{
      const t=state.topics.find(x=>x.id===id)
      if(choice==='withdraw')Object.assign(t,{withdrawn:true,votes:[],exceptions:{}})
      if(choice==='exclude')t.exceptions[owner]='excluded'
      if(choice==='restore')delete t.exceptions[owner]
      if(choice==='local'){
        t.exceptions[owner]='local'
        const vote=t.votes.find(v=>v.owner===owner)
        Object.assign(vote,{share:false,samples:[],families:[],stable:false})
      }
    }
    collect(ctx)
    return {status:'saved',message:'已更新自动偏好。手动确认的长期偏好保持原样。'}
  })
  if(result.status==='saved'&&choice==='disable')clearDirections(p)
  return result
}
