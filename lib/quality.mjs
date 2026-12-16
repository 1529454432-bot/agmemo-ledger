import {hash,requireThat} from './base.mjs'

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
