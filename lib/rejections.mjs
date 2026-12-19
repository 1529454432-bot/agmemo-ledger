import {guidance,safeField} from './feedback.mjs'
export const isInputBlock=code=>['READ_ONLY','NO_WRITE','OPERATION_LIMIT','INPUT_LIMIT','MISSING_INPUT','SENSITIVE_INPUT'].includes(code)
const inputReasons=Object.freeze({
  credential:'输入中出现疑似凭据或鉴权参数。',
  contact:'输入中出现疑似联系方式。',
  private:'输入中出现隐私标记或受保护的个人信息。',
  digits:'检测到无法确认用途的连续数字，可能包含联系方式。',
  attachment:'截图附件的文件名、路径和标记未能成对核对。',
  pathPolicy:'当前项目设置为遇到本机路径时停止写回。',
  pathBoundary:'无法可靠判断本机路径的边界，或移除后仍有路径片段。',
  encoding:'输入含无法安全解析的编码或控制字符。',
  pathOnly:'移除本机路径后没有可独立判断的任务正文。'
})
export const inputReasonText=key=>typeof key==='string'&&Object.hasOwn(inputReasons,key)?inputReasons[key]:''
// Store finite labels, never error text, paths, tool input or user text.
const explanations=Object.freeze({
  LOCAL_PATH:'检测到本机路径，不能原样写入。',
  PERSONAL_DATA:'检测到疑似个人联系方式，未保存原文。',
  CONVENTIONS_DISABLED:'当前项目已关闭项目约定。',
  CANDIDATE_STALE:'预检凭证已失效、内容变化或不属于本轮。',
  HOOK_NOT_OBSERVED:'近 10 分钟未观察到该客户端的写回前检查，无法核对本轮授权。未生成可补录的候选。',
  BATCH_DUPLICATE:'同批或本轮先前批次已有完全相同的候选，请核对首项最终回执。',
  REVIEW_REQUIRED:'尚未收到完整的风险确认，未写入。',
  CORRECTION_DISABLED:'当前设置已关闭单项预检修正。',
  CORRECTION_LIMIT:'本项预检修正次数已用完。',
  RESULT_UNREPORTED:'没有收到匹配的工具回执，写入状态未知。',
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
  SENSITIVE_INPUT:'输入含敏感信息、项目禁止处理本机路径，或无法安全识别路径边界。已停止自动记录。',
  SEMANTIC_UNAVAILABLE:'本轮是间接表态，无法加载本机可选语义模型，未确认选择。直接明确的决定无需模型。',
  CHOICE_UNRESOLVED:'本轮是间接表态，缺少足够证据确认已采纳哪一项，暂不记入项目。',
  UNCONFIRMED_REQUEST:'记录声称是用户要求，但本轮没有识别到明确采纳或长期偏好。不能将文档事实归为用户意愿。',
  SUBAGENT:'工具调用来自子会话，只有主会话可写回项目记忆。',
  WORKSPACE_COUNT:'未检测到唯一的项目工作区，自动写回仅支持单个工作区。',
  WORKSPACE_MISMATCH:'当前目录或工作区与绑定的项目不一致。请核对项目配置。',
  PROJECT_CONFIG:'无法核实绑定的项目。请检查注册表、项目 ID 和工作区配置。',
  SESSION_MISSING:'缺少有效会话标识，无法核对本轮授权范围。',
  TURN_MISSING:'找不到本轮开始时的检查记录，无法核对写回权限。',
  TURN_MISMATCH:'写回请求缺少有效的轮次标识，或与当前轮次不一致。不能沿用另一轮的判断。',
  TURN_ENDED:'该轮任务已经结束，迟到的写入不再有效。',
  TURN_RESTRICTED:'本轮预检查限制了写入，不能从工具参数补充授权。',
  TURN_LIMIT:'已达到本轮独立成果上限。请在写回诊断中复核剩余事项。',
  OUTCOME_EVIDENCE:'成果需要复核。请检查验证方法、具体结果和项目依据。仅讨论或尚无新结果时跳过。',
  OUTCOME_SCOPE:'本轮只允许预览有项目依据、已标注分类的进展或问题。决定和偏好须另有本轮授权。',
  SOURCE_UNRELATED:'依据与结论的关联不足。请人工核对来源及适用边界。',
  RULE_FILTERED:'当前项目的写回规则将这类成果留待人工复核。',
  BAD_ARGUMENTS:'写入工具参数缺失或格式无效。请核对 MCP 客户端传参格式。',
  STATE_UNAVAILABLE:'无法读写本地会话状态，未确认写入条件。请检查索引目录权限和占用情况。',
  HOOK_ERROR:'钩子无法完成本轮检查。请核对客户端传入的事件格式和本地运行环境。',
  CLIENT_DENIED:'客户端返回权限拒绝，工具未获准执行。请保留现有审批选择。',
  STALE_PREVIEW:'预览已经过期或证据已变动。本次确认未能写入，请保留原文并核对差异。',
  REFERENCE_SCOPE:'依据越出项目范围或位于受保护目录。项目记忆不能自证，不能引用其他项目或私有文件。',
  INVALID_REFERENCE:'引用必须指向项目内可读取的公开文档、代码或测试文件。请核对相对路径。',
  SENSITIVE_RECORD:'提交内容可能含敏感信息、路径或原始对话，不能写入。',
  TOOL_ERROR:'工具执行失败或返回内容无法确认，不能认定已写入。请核对本轮工具结果。',
  DUPLICATE:'已有相同内容，没有追加新记录。',
  NEEDS_MERGE:'发现相同主题或相近内容，需要人工核对合并。',
  LEGACY_UNKNOWN:'本会话有未保存的调用，但旧记录没有保留具体原因，无法回推。'
})
export const known=code=>typeof code==='string'&&Object.hasOwn(explanations,code)
const hookReasons={
  missing_check:explanations.TURN_MISSING,
  missing_turn_id:'Codex 发起写回时没有提供有效的轮次编号，无法与本轮开始时的编号核对。',
  different_turn:'Codex 写回请求的轮次编号与当前会话记录的轮次编号不同，无法确认这次写回属于哪一轮。',
  different_input:'Antigravity 写回时的输入与本轮开始时的输入不一致，无法确认这次写回属于哪一轮。'
}
export function explain(code,field,state,hook,inputReason){
  if(!known(code))code='HOOK_ERROR'
  const detail=code==='SENSITIVE_INPUT'&&inputReasonText(inputReason)
  if(detail)return {code,...guidance(code,field,state),inputReason,reason:detail,
    action:'本轮不自动写回，无需补录或重试。诊断只保留原因类别，不保存命中内容。',
    actionEn:'No automatic write for this turn. No retry or manual entry needed. Only the reason category is recorded.'}
  const reason=Object.hasOwn(hookReasons,hook)?hookReasons[hook]:
    code==='SENSITIVE_RECORD'&&field==='ref'&&state==='blocked'?'引用依据触发敏感检查，此项已隔离。':explanations[code]
  return {code,reason,...guidance(code,field,state)}
}
export function deny(code,field){
  const d=typeof code==='object'&&code?explain(code.code,code.field,code.item?'blocked':undefined,code.hook,code.inputReason):explain(code,field)
  const id=code?.diagnosticId
  const hint=typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)?
    ' 请用只读 memory_status('+JSON.stringify({diagnosticId:id})+') 获取并附上本次 diagnosticsLink。':
    code?.hook?' 未能保存本次诊断回执，项目入口不能定位此项。':
    d.route!=='none'&&!code?.status?' 如需人工处理，可用只读 memory_status 获取本项目 diagnosticsLink 或 reviewLink，向用户附上相应入口。':''
  return {decision:'deny',reason:'[AM_'+d.code+'] '+(d.field?'字段 '+d.field+'。':'')+d.reason+' '+d.action+(d.location?' '+d.location+'。':'')+
    (code?.item?' 该项已停止，不重试。可继续其他已预检的独立项。 ':' 请向用户说明原因和下一步。结束本次写回，不要重试或改写文件。 ')+d.reasonEn+' '+d.actionEn+
    hint}
}
export function rememberRejection(s,code,stage,field,{isolated=false}={}){
  if(!known(code))code='HOOK_ERROR'
  if(!isolated&&s.outcome&&!s.ended&&!s.outcome.refusal&&!['DUPLICATE','NEEDS_MERGE','TOOL_ERROR','STALE_PREVIEW','HOOK_ERROR','STATE_UNAVAILABLE'].includes(code)){
    s.outcome.refusal=code
    s.outcome.refusalStage=['confirm','preflight'].includes(stage)?stage:'preview'
    if(safeField(field))s.outcome.refusalField=field
  }
  s.rejected=(s.rejected??0)+1
  s.reasons??={}
  s.reasons[code]=(s.reasons[code]??0)+1
  s.lastRejection={code,stage:['confirm','preflight'].includes(stage)?stage:'preview',at:Date.now(),turn:s.round??0,...safeField(field)?{field}:{}}
  if(code==='SENSITIVE_INPUT'&&inputReasonText(s.outcome?.inputReason))s.lastRejection.inputReason=s.outcome.inputReason
}
export function lastRejection(s,cutoff){
  const r=s.lastRejection
  if(!r||!known(r.code)||!Number.isSafeInteger(r.at)||r.at>Date.now()){
    if(!s.rejected)return null
    return {code:'LEGACY_UNKNOWN',reason:explanations.LEGACY_UNKNOWN,stage:'unknown',at:null,inCurrentTurn:null}
  }
  if(r.at<cutoff)return null
  return {...explain(r.code,r.field,undefined,undefined,r.inputReason),stage:['confirm','preflight'].includes(r.stage)?r.stage:'preview',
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
  const code=/^\[AM_(\w+)\]/.exec(hint)?.[1]
  if(['INVALID_REFERENCE','STALE_PREVIEW','SENSITIVE_RECORD','BAD_ARGUMENTS','CANDIDATE_STALE','HOOK_NOT_OBSERVED','STATE_UNAVAILABLE','WORKSPACE_MISMATCH','PROJECT_CONFIG'].includes(code))return code
  if(/预览已过期|已被修改|写入时记忆已变化/u.test(hint))return 'STALE_PREVIEW'
  if(/来源必须是项目内|文件或目录不存在、为链接/u.test(hint))return 'INVALID_REFERENCE'
  if(/疑似敏感字段|仅接受单行脱敏摘要/u.test(hint))return 'SENSITIVE_RECORD'
  return 'TOOL_ERROR'
}
// The host can fail between hooks. Never echo an arbitrary exception,
// including filesystem paths or pieces of a rejected input.
export function writeFailure(error){
  const hint=error?.message??''
  const code=/未收到与本轮内容匹配/.test(hint)?'CANDIDATE_STALE':
    /项目绑定已更改|预检只接受当前绑定/.test(hint)?'PROJECT_CONFIG':
    /当前目录与绑定项目不一致/.test(hint)?'WORKSPACE_MISMATCH':
    /缺少必填|参数|选项不匹配|字段|预检只接受一组|分类无效/.test(hint)&&!/敏感/.test(hint)?'BAD_ARGUMENTS':
    errorType(error)
  return {status:'denied',...explain(code)}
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
    if(value.itemOnly===true&&value.project===id&&(
      value.status==='blocked'&&value.isolated===true&&value.code==='SENSITIVE_RECORD'||
      value.status==='review'&&value.code==='STALE_PREVIEW'))return value.code
    if(value.status==='preflight'&&value.project===id){
      details.inspection=value.inspection
      return 'preflight'
    }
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
