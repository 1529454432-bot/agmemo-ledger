import {hash,requireThat} from './base.mjs'
import {known,explain} from './rejections.mjs'
import {reviewable} from './outcomes.mjs'

// A reminder, an advisory, or an unfinished call is not a user judgment.
// Only score identified units in a closed, live receipt. Keep the same TTL.
const questions={falseBlock:'这轮是否出现误拦截',missed:'这轮是否遗漏有价值的成果',lowValue:'这条已保存记忆是否价值较低'}
const key=(metric,id)=>metric+'-'+id
export function samples(row,feedback={}){
  if(!row.closed||row.status==='unknown')return []
  const list=[]
  function add(metric,id){
    const value=feedback[key(metric,id)]
    list.push({metric,id,value:typeof value==='boolean'?value:null})
  }
  if(row.refusal)add('falseBlock',row.id)
  if(row.status!=='blocked')add('missed',row.id)
  for(const item of row.items)if(item.status==='saved'&&item.version)add('lowValue',item.id)
  return list
}
export function quality(rows){
  const summary=Object.fromEntries(Object.keys(questions).map(k=>[k,{eligible:0,reviewed:0,positive:0,rate:null}]))
  for(const r of rows)for(const sample of r.samples??[]){
    const metric=summary[sample.metric]
    metric.eligible++
    if(sample.value===null)continue
    metric.reviewed++
    metric.positive+=Number(sample.value)
    metric.rate=metric.positive/metric.reviewed
  }
  return summary
}
export function ratingPlan(p,state,row,request,confirm){
  const {metric,id,value}=request
  requireThat(value===null||typeof value==='boolean','请指定是、否或撤销评价')
  const item=samples(row,state.feedback).find(x=>x.metric===metric&&x.id===id)
  requireThat(item&&item.value!==value,'评价无变化、回执已更新或无可评价项')
  const check=hash(JSON.stringify([p.id,p.root,row,item,value,state.rated??0])).slice(0,32)
  if(!confirm){
    const answer=value===null?'撤销原评价':value?'是':'否'
    const preview=row.client+' · '+new Date(row.at).toLocaleString('zh-CN')+'\n'+questions[metric]+'？\n'+answer+'\n\n仅计入当前项目的近期样本。不会重试写入、修改规则或更改笔记。'
    return {status:'preview',preview,confirm:check}
  }
  requireThat(confirm===check,'回执或评价已变化，请重新预览')
  state.feedback??={}
  if(value===null)delete state.feedback[key(metric,id)]
  else state.feedback[key(metric,id)]=value
  state.rated=(state.rated??0)+1
  return {status:'saved'}
}

// Count a candidate once, even when it was inspected three times. Never
// mix long-lived cache traces into the 24-hour receipt denominator.
export function insights(rows,at=Date.now()){
  const size=6*3600000,start=at-4*size
  const buckets=Array.from({length:4},(_,i)=>({from:start+i*size,to:start+(i+1)*size,
    turns:0,refused:0,corrected:0,saved:0,manual:0}))
  const corrections={items:0,attempts:0,ready:0,saved:0,rate:null}
  const intervention={pending:0,clues:0,handled:0,rate:null}
  const causes=new Map()
  const eligible=[]
  let candidates=0,refused=0,unknown=0
  function count(code,kind){
    if(!known(code))return
    if(!causes.has(code))causes.set(code,{code,reason:explain(code).reason,items:0,refusals:0})
    causes.get(code)[kind]++
  }
  for(const row of rows){
    if(row.layer||!row.closed||row.at<start||row.at>at)continue
    if(row.status==='unknown'){unknown++;continue}
    eligible.push(row)
    const bucket=buckets[Math.min(3,Math.floor((row.at-start)/size))]
    bucket.turns++
    if(row.refusal){
      count(row.refusal,'refusals')
      refused++
      bucket.refused++
    }
    for(const item of row.items){
      if(!item.preflight||item.reason==='retrospective')continue
      candidates++
      count(item.firstCode??item.code,'items')
      if(item.corrections){
        corrections.items++
        corrections.attempts+=item.corrections
        bucket.corrected++
        if(item.preflight==='ready')corrections.ready++
        if(item.preflight==='ready'&&item.status==='saved'&&item.version&&item.reason!=='manual'){
          corrections.saved++
          bucket.saved++
        }
      }
      if(item.reason==='manual'){
        intervention.handled++
        bucket.manual++
      }else if(reviewable(row,item)&&item.inbox!=='covered'){
        intervention.pending++
        if(item.inbox==='clues')intervention.clues++
        bucket.manual++
      }
    }
  }
  if(corrections.items)corrections.rate=corrections.saved/corrections.items
  if(candidates)intervention.rate=(intervention.handled+intervention.pending)/candidates
  const reasons=[...causes.values()].sort((a,b)=>b.items+b.refusals-a.items-a.refusals||a.code.localeCompare(b.code))
  const observed=quality(eligible),suggestions=[]
  // Suggestions use explicit ratings. They are labels, never configuration
  // payloads. In particular a reported false refusal does not imply consent.
  const hints={
    falseBlock:['diagnostics','核对已标记的拒绝原因和适用范围。若属于来源问题，请检查项目依据。'],
    missed:['rules','查看待复核线索、单轮上限和任务空闲时限，核对漏记是否发生在同一任务。'],
    lowValue:['rules','检查被标记的条目，考虑将对应类别设为仅人工复核。']
  }
  for(const [metric,[route,message]] of Object.entries(hints)){
    const {positive,reviewed}=observed[metric]
    if(positive)suggestions.push({metric,route,message,positive,reviewed})
  }
  return {windowHours:24,turns:eligible.length,unknown,candidates,refused,corrections,intervention,reasons,buckets,suggestions}
}
