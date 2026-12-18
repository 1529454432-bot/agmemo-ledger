// A turn summary can cover several findings. Do not assign it by position,
// infer the user's intent, or treat an old receipt as a verified result.
import {reviewable} from './outcomes.mjs'
import {clean} from './claims.mjs'
import {temporaryText} from './temporary.mjs'
import {stripLinks} from './notes.mjs'

const privateCodes=new Set(['SENSITIVE_INPUT','SENSITIVE_RECORD','PERSONAL_DATA','LOCAL_PATH','REFERENCE_SCOPE'])
const tentative=/待验证|尚未|猜测|推测|假设|可能|计划|建议|发散|中断|超时|失败|未通过|不收敛|反例|[?？]|\b(?:unverified|failed|planned|maybe)\b/iu
const missing=(problem,question='暂时无法核实内容。可以保留线索，或选择无需记录。')=>({origin:'missing',problem,question})

function findExistingNote(item,study,notes){
  // Require the actual result and a second, independent anchor, preserving
  // case and units. Do not match a numeric prefix of a different value.
  const terms=[...study.findings,...(study.parameters??[])]
  if(terms.length<2)return
  const hits=notes.filter(n=>{
    if(n.kind!==item.target||n.obsolete||n.archived)return false
    const body=stripLinks(n.body).split(/\n+来源/u)[0]
    return terms.every(term=>body.split(term).slice(1).some(rest=>!/^[\p{L}\d.%μ]/u.test(rest)))
  })
  if(hits.length===1){
    const [{id,title,body}]=hits
    return {id,title,body}
  }
}

export function recoverReview(row,item,topic,notes=[]){
  if(!reviewable(row,item)||row.refusal||[item.code,item.firstCode].some(c=>privateCodes.has(c)))
    return missing('权限或隐私限制下无法恢复原稿。')
  if(!['progress','mistakes'].includes(item.target)||item.preflight==='scope')
    return missing('没有原稿，不能从话题推断长期偏好或约定。')
  const reason=item.reason==='incomplete'?'未取得最终回执，请先核对已有笔记，避免重复。':
    item.reason==='evidence'?'缺少可核对的项目依据。':'当时没有保留可供确认的正文。'
  if(!topic||!row.topicId||topic.id!==row.topicId||topic.client!==row.client)
    return missing(reason+'没有关联的话题摘要。')
  if(row.items.filter(x=>x.target===item.target).length!==1)
    return missing('同一轮有多条同类记录，摘要无法区分各项。')
  const study=topic.study
  if(row.category!=='research'||item.target!=='progress'||topic.localOnly||topic.hold||
     ['rejected','obsolete'].includes(topic.state)||['blocked','unknown'].includes(topic.work?.coverage)||
     study?.status!=='reported'||study.runs?.length||study.findings?.length!==1)
    return missing(reason+'关联摘要不足以还原独立结论。')
  try{
    const finding=clean(study.findings[0],2,180)
    if(tentative.test(finding)||!/\d/u.test(finding))return missing('观察尚不明确，不能据此确认研究结果。')
    const params=(study.parameters??[]).map(v=>clean(v,1,120))
    const condition=params.length?'在 '+params.join('、')+' 条件下，':''
    const summary=clean('原记录报告'+condition+finding+'。这一观察仍需核对原始数据。',12,420)
    if(temporaryText({category:'research'},summary)!==summary)return missing('摘要不适合恢复。')
    const existing=findExistingNote(item,study,notes)
    if(existing)return {...missing('已有笔记包含相同观察和参数。','这份笔记是否已覆盖本次结果？'),existing}
    return {origin:'recovered',entry:{target:'progress',kind:'open',title:'研究观察 · '+finding.slice(0,48),
      summary,source:'研究记录与关联话题摘要',ref:''},field:'ref',
      problem:'根据关联摘要重拟，原稿未保留。',question:'这条观察是否准确？请补充能核对它的项目文件。'}
  }catch{return missing('无法从当前摘要中安全提取研究观察。')}
}
