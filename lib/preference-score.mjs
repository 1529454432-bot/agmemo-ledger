// Presentation only. Scores never enter proof, storage or confirmation
// signatures. Use only evidence already admitted by the current view.
const day=86400000
export const byPreferenceScore=(a,b)=>b.preferenceScore.score-a.preferenceScore.score

function score(tasks,confirmed,age,families){
  const independent=Math.min(35,15*tasks)
  const explicit=confirmed?25:0
  const consistent=tasks<2||age<0?0:age<2*day?25:age<7*day?18:age<14*day?10:age<30*day?4:0
  const variety=new Set(families.filter(f=>f&&f!=='other')).size>=2?15:0
  return {score:independent+explicit+consistent+variety,
    reason:'独立任务 '+independent+'/35，确认或纠正 '+explicit+'/25，近期一致性 '+consistent+'/25，跨场景 '+variety+'/15。'}
}

// Imported counters have no reliable work identity, statement date or
// confirmation. They can order weak suggestions below one verified task.
function weak({history,count,threads}){
  return {score:Math.min(count,9)+Math.min(threads,5),
    reason:(history?'历史统计':'重复请求')+'仅按次数和对话数排序，缺少独立任务依据，需人工复核。'}
}
export function preferenceCandidateScore(row,samples,at){
  if(row.history)return weak(row)
  const tasks=new Set(),anchors=new Set(),families=[],dates=[]
  let confirmed=false
  for(const sample of samples){
    if(!sample.task||sample.localOnly||sample.at>at||tasks.has(sample.task))continue
    const direction=sample.directions?.find(x=>x.key===row.key)
    if(!direction?.anchor||direction.negative||anchors.has(direction.anchor))continue
    tasks.add(sample.task)
    anchors.add(direction.anchor)
    families.push(direction.family)
    dates.push(sample.at)
    if(direction.confirmed)confirmed=true
  }
  if(!tasks.size)return weak(row)
  // One fresh request cannot refresh a stale pair.
  const second=dates.sort((a,b)=>b-a)[1]
  return score(tasks.size,confirmed,second===undefined?Infinity:at-second,families)
}

// Each admitted vote proves a pair of finished tasks and at least one
// confirmation. Only the applicable pair is visible, never other voters.
export function preferenceEvolutionScore(status,proof,at){
  if(status==='paused')return {score:0,reason:'本人提出相反要求，已暂停。'}
  if(status==='excluded')return {score:0,reason:'本人已排除此项目。'}
  if(!proof?.length)return {score:0,reason:'暂无有效依据。'}
  const age=at-Math.min(...proof.map(v=>v.at))
  return score(proof.length*2,true,age,proof.flatMap(v=>v.families))
}
