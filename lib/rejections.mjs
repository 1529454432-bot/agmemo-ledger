// Safe, finite reason vocabulary. Diagnostics store a code, stage, clock and
// turn number only. Never persist error text, paths, tool input or user text.
const explanations=Object.freeze({
  NO_WRITE:'本轮含有不保存、暂缓记录或限制记忆写入的要求，已停止写回。',
  READ_ONLY:'本轮要求只读、仅查询或只作解释，不能修改项目记忆。',
  OPERATION_LIMIT:'本轮限制了文件修改或工具调用，不能执行写回。',
  REPORTED:'本轮是举例、转述或回顾，缺少当前用户的明确采纳或已核实的新成果。',
  QUESTION:'识别为提问或征求意见，未确认需要保存的决定或工作成果。',
  RESEARCH_RESULT_ONLY:'研究任务只接受有项目依据并明确分类的进展或问题。提问不能作为决定或偏好。',
  RESEARCH_EVIDENCE:'研究摘要缺少可核对的验证方法或结果，或仍含未确认的判断。',
  TENTATIVE:'本轮仍在讨论、假设或等待确认，不能作为已定事项保存。',
  NO_TASK:'本轮未识别出可记录的决定、工作任务或已核实的新成果。',
  MISSING_INPUT:'客户端没有提供本轮用户输入，无法判断是否允许写回。',
  INPUT_LIMIT:'本轮输入超出安全检查长度，未依据截断内容判断意图。',
  SENSITIVE_INPUT:'本轮输入疑似包含敏感字段或私人路径，已停止自动记录。',
  SEMANTIC_UNAVAILABLE:'本轮是间接表态，无法加载本机可选语义模型，未确认选择。直接明确的决定无需模型。',
  CHOICE_UNRESOLVED:'本轮是间接表态，缺少足够证据确认已采纳哪一项，暂不记入项目。',
  UNCONFIRMED_REQUEST:'记录声称是用户要求，但本轮没有识别到明确采纳或长期偏好。不能将文档事实归为用户意愿。',
  SUBAGENT:'工具调用来自子会话，只有主会话可写回项目记忆。',
  WORKSPACE_COUNT:'未检测到唯一的项目工作区，自动写回仅支持单个工作区。',
  WORKSPACE_MISMATCH:'当前目录或工作区与绑定的项目不一致。请核对项目配置。',
  PROJECT_CONFIG:'无法核实绑定的项目。请检查注册表、项目 ID 和工作区配置。',
  SESSION_MISSING:'缺少有效会话标识，无法核对本轮授权范围。',
  TURN_MISSING:'没有找到本轮的调用前检查。请核对 调用前检查钩子是否启用和会话状态是否已过期。',
  TURN_MISMATCH:'工具事件的用户输入与本轮预检查不一致，不能沿用另一轮的判断。',
  TURN_ENDED:'该轮任务已经结束，迟到的写入不再有效。',
  TURN_RESTRICTED:'本轮预检查限制了写入，不能从工具参数补充授权。',
  TURN_LIMIT:'已达到本轮独立成果上限。请在写回诊断中复核剩余事项。',
  OUTCOME_EVIDENCE:'旧版要求可核对的验证方法、具体结果和当前项目依据，不能把讨论写成结论。',
  OUTCOME_SCOPE:'本轮只允许预览有项目依据、已标注分类的进展或问题。决定和偏好须另有本轮授权。',
  SOURCE_UNRELATED:'依据与结论的关联不足。请人工核对来源及适用边界。',
  RULE_FILTERED:'当前项目的写回规则将这类成果留待人工复核。',
  BAD_ARGUMENTS:'写入工具参数缺失或格式无效。请核对 MCP 客户端传参格式。',
  STATE_UNAVAILABLE:'无法读写本地会话状态，未确认写入条件。请检查索引目录权限和占用情况。',
  HOOK_ERROR:'钩子无法完成本轮检查。请核对客户端传入的事件格式和本地运行环境。',
  CLIENT_DENIED:'客户端返回权限拒绝，工具未获准执行。请保留现有审批选择。',
  STALE_PREVIEW:'预览已经过期或证据已变动。本次确认未能写入，请保留原文并核对差异。',
  INVALID_REFERENCE:'引用必须指向项目内可读取的公开文档、代码或测试文件。请核对相对路径。',
  SENSITIVE_RECORD:'提交内容可能含敏感信息、路径或原始对话，不能写入。',
  TOOL_ERROR:'工具执行失败或返回内容无法确认，不能认定已写入。请核对本轮工具结果。',
  DUPLICATE:'已有相同内容，没有追加新记录。',
  NEEDS_MERGE:'发现相同主题或相近内容，需要人工核对合并。',
  LEGACY_UNKNOWN:'本会话有未保存的调用，但旧记录没有保留具体原因，无法回推。'
})
export const known=code=>typeof code==='string'&&Object.hasOwn(explanations,code)
export function deny(code){
  if(!known(code))code='HOOK_ERROR'
  return {decision:'deny',reason:'[AM_'+code+'] '+explanations[code]+' 请将原因码告知用户，结束本次写回，不要重试或改写文件。'}
}
export function rememberRejection(s,code,stage){
  if(!known(code))code='HOOK_ERROR'
  if(s.outcome&&!s.ended&&!['DUPLICATE','NEEDS_MERGE','TOOL_ERROR','STALE_PREVIEW','HOOK_ERROR','STATE_UNAVAILABLE'].includes(code))
    s.outcome.refusal??=code
  s.rejected=(s.rejected??0)+1
  s.reasons??={}
  s.reasons[code]=(s.reasons[code]??0)+1
  s.lastRejection={code,stage:stage==='confirm'?'confirm':'preview',at:Date.now(),turn:s.round??0}
}
export function lastRejection(s,cutoff){
  const r=s.lastRejection
  if(!r||!known(r.code)||!Number.isSafeInteger(r.at)||r.at>Date.now()){
    if(!s.rejected)return null
    return {code:'LEGACY_UNKNOWN',reason:explanations.LEGACY_UNKNOWN,stage:'unknown',at:null,inCurrentTurn:null}
  }
  if(r.at<cutoff)return null
  return {code:r.code,reason:explanations[r.code],stage:r.stage==='confirm'?'confirm':'preview',
    at:new Date(r.at).toISOString(),inCurrentTurn:r.turn===(s.round??0)}
}
export function rejectionReasons(sessions){
  const out={}
  for(const s of sessions){
    for(const [code,count] of Object.entries(s.reasons??{})){
      if(known(code)&&Number.isSafeInteger(count)&&count>0)out[code]=(out[code]??0)+count
    }
  }
  return out
}

function errorType(value){
  const hint=typeof value==='string'?value:value?.message
  if(typeof hint!=='string')return 'TOOL_ERROR'
  if(/permission.*(?:denied|declined|rejected)|not authorized|denied by user|用户拒绝|权限被拒/i.test(hint))return 'CLIENT_DENIED'
  if(/预览已过期|已被修改|写入时记忆已变化/u.test(hint))return 'STALE_PREVIEW'
  if(/来源必须是项目内|文件或目录不存在、为链接/u.test(hint))return 'INVALID_REFERENCE'
  if(/疑似敏感字段|仅接受单行脱敏摘要/u.test(hint))return 'SENSITIVE_RECORD'
  return 'TOOL_ERROR'
}
export function classifyResult(input,id,details={}){
  if(input.error)return errorType(input.error)
  let value=input.result
  // Only recognize structured replies. An error can itself quote a status.
  for(let depth=0;depth<5;depth++){
    if(typeof value==='string'){
      try{value=JSON.parse(value)}catch{return errorType(value)}
      continue
    }
    if(!value||typeof value!=='object')return 'TOOL_ERROR'
    const inner=value.content?.[0]?.text
    if(value.isError||value.error)return errorType(value.error||inner)
    if(value.project!==undefined&&value.project!==id)return 'TOOL_ERROR'
    if(value.status==='preview'){
      details.confirm=value.confirm
      return 'previews'
    }
    if(value.status==='review'&&value.project===id){
      details.project=value.project
      return 'review'
    }
    if(value.status==='saved'){
      details.project=value.project
      details.file=value.file
      details.version=value.version
      return 'saves'
    }
    if(value.status==='duplicate')return 'DUPLICATE'
    if(value.status==='needs_merge')return 'NEEDS_MERGE'
    value=inner??value.result
  }
  return 'TOOL_ERROR'
}
export function claimsDecision(args){
  return args.kind==='request'||[args.source,args.title,args.summary,args.verify,
    ...Array.isArray(args.claims)?args.claims.flatMap(c=>[c?.text,c?.verify]):[]].some(s=>
    typeof s==='string'&&/用户(?:已(?:经)?|明确|亲自|最终){0,2}(?:确认|要求|决定|偏好|选择|指定|希望|拍板)|\buser (?:requested|confirmed|decided|prefers)\b/iu.test(s.normalize('NFKC')))
}
