// This is a read-only review priority, not a truth or retention decision.
// Use only the project's existing filtered graph and latest source checks.
// No search log, evidence text or new copy of temporary topics is needed.
import {staleDays} from './history.mjs'
const day=86400000
const historical=n=>n.kind!=='progress'||n.flags.includes('request')||
  n.flags.includes('verified')&&/里程碑|阶段完成|验收通过|发布完成|完成验收|milestone|released\b/iu.test(n.title)

function signals(graph,{report,drafts}){
  const map=new Map(graph.nodes.filter(n=>!n.obsolete).map(node=>[node.id,{node,used:new Set(),replacedBy:[],conflict:false}]))
  for(const {src,dst,relation} of graph.edges){
    const a=map.get(src),b=map.get(dst)
    if(!a||!b||a===b)continue
    if(relation==='supersedes')b.replacedBy.push(a)
    if(relation==='contradicts')a.conflict=b.conflict=true
    if(relation==='depends')b.used.add(src)
    if(['supports','resolves'].includes(relation))a.used.add(dst)
  }
  if(report?.sources.every(id=>map.has(id)))for(const id of report.sources)map.get(id).cited=true
  // An unreviewed suggestion isn't evidence of a conflict or a replacement,
  // but don't recommend archiving either source while it is being reviewed.
  for(const draft of drafts)if(['merge','supersede','conflict'].includes(draft.type)||['contradicts','supersedes'].includes(draft.relation))
    for(const id of draft.sources)if(map.has(id))map.get(id).pending=true
  return map
}
function evaluate(info,checks,at){
  const {node,used,cited,replacedBy,conflict}=info
  const {id}=node,state=checks[id],alerts=state?.concerns??[]
  const days=Math.max(0,Math.floor((at-Math.max(Date.parse(node.date),state?.reviewed??0))/day))
  const factors=[]
  const add=(reason,points)=>factors.push({reason,points})
  add((state?.reviewed?'距上次人工核对 ':'距记录 ')+days+' 天',Math.min(25,Math.floor(days/7)))
  const changed=alerts.includes('changed'),missing=alerts.includes('unavailable')
  if(changed)add('依据文件有变化',32)
  else if(missing)add('依据无法核对',20)
  else add(state?.checked?'上次检查未发现依据变动':'尚未核对来源',0)
  if(conflict)add('存在冲突关系',30)
  if(replacedBy.length)add('存在替代关系',35)
  // Important dependencies deserve earlier review if their evidence drifts.
  // In the absence of such signals they count towards preservation.
  const disputed=changed||missing||conflict||replacedBy.length>0
  const referenced=used.size>0||cited
  if(referenced)add([used.size&&'与 '+used.size+' 条记录有依赖、支持或解决关系',cited&&'交接草案曾引用'].filter(Boolean).join('，'),disputed?15:-15)
  if(historical(node))add('项目约定、故障经验或里程碑',disputed?10:-10)
  const score=Math.max(0,Math.min(100,factors.reduce((sum,x)=>sum+x.points,0)))
  // A graph edge expresses an association. It cannot approve an archive.
  // Cached "superseded" flags alone must not survive an unlink as proof.
  const eligible=x=>{
    const check=checks[x.node.id]
    return !x.pending&&!x.conflict&&x.node.flags.length===1&&x.node.flags[0]==='verified'&&
      check?.current&&check.checked>0&&at>=check.checked&&at-check.checked<=day&&!check.concerns.includes('conflict')
  }
  const [next]=replacedBy
  const archive=score>=50&&days>=staleDays&&!referenced&&!historical(node)&&eligible(info)&&
    !changed&&!missing&&replacedBy.length===1&&eligible(next)&&next.node.kind===node.kind&&
    next.node.date>node.date&&!next.replacedBy.length&&!checks[next.node.id].concerns.length
  const action=archive?'archive':disputed||alerts.length||score>=20?'review':'keep'
  const advice=archive?'可考虑归档。先核对新记录是否完整覆盖旧结论，保留原始依据。':
    conflict?'请核对相互冲突的条件，暂时保留双方记录。':
    changed||missing?'请先核对引用和原始依据，确认结论是否仍适用。':
    replacedBy.length&&(info.pending||next.pending)?'请先处理相关的待审核建议，再判断替代范围。':
    replacedBy.length?'请核对替代范围和关联，保留原记录以便追溯。':
    action==='review'?'建议复核来源和适用条件。时间久不能说明结论失效。':
    '建议保留。'
  return {id,score,factors,action,advice,checked:state?.checked,replacement:archive?next.node.id:undefined}
}

export function prioritize(status,graph,checks,at){
  const aging=[...signals(graph,status).values()].map(info=>evaluate(info,checks,at)).sort((a,b)=>b.score-a.score)
  const byId=new Map(aging.map(x=>[x.id,x]))
  const score=id=>byId.get(id)?.score??0
  const items=status.history.items.toSorted((a,b)=>score(b.id)-score(a.id))
  const drafts=status.drafts.map(d=>{
    if(d.type==='promote'){
      const remaining=d.evidence[0].expires-at
      const score=remaining<=day?75:remaining<=3*day?40:10
      return {...d,priority:{score,reason:'剩余 1 天以内为 75 分，1 至 3 天为 40 分，更久为 10 分。话题到期后候选仍会失效。'}}
    }
    const source=d.sources.toSorted((a,b)=>score(b)-score(a))[0]
    const priority={score:score(source),reason:'按来源中最高的复核分排序。',source}
    return {...d,priority}
  }).sort((a,b)=>b.priority.score-a.priority.score)
  return {...status,graph,aging,drafts,history:{...status.history,items}}
}
