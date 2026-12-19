// Public remediation comes only from this finite catalogue. No user text,
// tool errors, paths or matched values are ever used as UI instructions.
const routes={
  hooks:['diagnostics','请查看接入检查。Codex 可用 /hooks 核对项目钩子的启用和信任状态，之后在新会话验证。不要重交本次内容。','Check integration health and hook approvals. For Codex use /hooks, then verify in a new session. Do not resubmit.'],
  boundary:['none','尊重本轮限制，不会自动重试。','Respect this restriction. No automatic retry.'],
  client:['client','核对当前客户端的项目绑定、钩子和审批，不能沿用其他会话的授权。','Check project binding, hooks and approvals in this client.'],
  status:['diagnostics','先在写回诊断中核对回执与原文，状态不明时请勿重交。','Check the receipt and original note before any further action.'],
  evidence:['review','核对项目内可读的相对路径和来源内容，再由人复核。','Review the project-relative reference and the source evidence.'],
  scope:['scope','本次任务、项目约定和长期偏好范围不同。由你决定是否长期保留。','Choose task only, a project convention or a lasting preference for this project.'],
  secret:['privacy','请移除敏感内容，凭据和私人原文不能保存。可在隐私与写入设置查看保护范围。','Remove private details. Credentials cannot be saved. See Privacy and writeback.'],
  settings:['rules','在写回诊断的复核设置查看限制。放宽规则从下一轮生效，不会自动补录。','Check review settings in Writeback diagnostics. Relaxed rules apply from the next turn. No automatic backfill.'],
  shape:['diagnostics','核对字段类型、长度和单行格式。正式拒绝后停止该项。','Check field types, length and single-line formatting. Do not retry a denied item.'],
  existing:['diagnostics','保留已有条目，可核对原文与版本。','Keep the existing entry. Check its text and version.'],
  merge:['review','对照原文手动核对差异，避免重复追加。','Compare the existing note manually. Do not append a second copy.'],
  path:['privacy','移除本机目录，改用项目内相对路径。隐私与写入设置可调整预检处理方式。','Remove local paths and use project-relative references. See Privacy and writeback.'],
  person:['privacy','仅由本人复核脱敏后的事实。隐私与写入设置可关闭人工复核提醒。','Review sanitized facts locally. You can turn off review prompts in Privacy and writeback.'],
  corrections:['privacy','在隐私与写入设置中查看「单项预检修正」。可设 0 至 2 次，仅影响后续预检。','See the correction limit in Privacy and writeback. Changes affect future checks only.'],
  batch:['diagnostics','请以本轮首个相同候选的最终回执为准，该项没有单独写入。','Check the receipt for the first matching candidate. This copy was skipped.'],
  convention:['privacy','项目约定当前已关闭。可在隐私与写入设置查看。','Project conventions are disabled. See Privacy and writeback.']
}
const reasons={
  NO_WRITE:['boundary','This turn excludes memory writes.'],
  READ_ONLY:['boundary','This turn is read-only.'],
  OPERATION_LIMIT:['boundary','The user restricted edits or tool use.'],
  REPORTED:['scope','A quote or report is not evidence of adoption.'],
  QUESTION:['scope','A question does not establish adoption.'],
  RESEARCH_RESULT_ONLY:['evidence','This research turn accepts supported findings only.'],
  RESEARCH_EVIDENCE:['evidence','Research evidence is incomplete.'],
  TENTATIVE:['scope','The proposed choice is still tentative.'],
  NO_TASK:['evidence','No verified outcome or decision was established.'],
  MISSING_INPUT:['client','Missing user input.'],
  INPUT_LIMIT:['client','The input exceeded the inspection limit.'],
  SENSITIVE_INPUT:['secret','The input may include private details.'],
  SEMANTIC_UNAVAILABLE:['scope','The optional local encoder was unavailable.'],
  CHOICE_UNRESOLVED:['scope','The choice was ambiguous.'],
  UNCONFIRMED_REQUEST:['scope','This turn does not establish the claimed user choice or lasting preference.'],
  SUBAGENT:['client','Only the main session may record notes.'],
  WORKSPACE_COUNT:['client','A single workspace is required.'],
  WORKSPACE_MISMATCH:['client','The workspace is not the bound project.'],
  PROJECT_CONFIG:['client','Project binding could not be verified.'],
  SESSION_MISSING:['client','The session identifier was missing.'],
  TURN_MISSING:['client','No matching turn was found.'],
  TURN_MISMATCH:['client','The hook does not match the active turn.'],
  TURN_ENDED:['client','This turn has ended.'],
  TURN_RESTRICTED:['boundary','The turn cannot accept this call.'],
  TURN_LIMIT:['settings','This turn reached the project save limit.'],
  OUTCOME_EVIDENCE:['evidence','Review the method, observed result and supporting project evidence. Skip if there is no new outcome.'],
  OUTCOME_SCOPE:['scope','Only supported findings are eligible in this turn.'],
  SOURCE_UNRELATED:['evidence','Evidence relevance needs review.'],
  RULE_FILTERED:['settings','Project policy requires manual review.'],
  BAD_ARGUMENTS:['shape','A required field is missing or invalid.'],
  STATE_UNAVAILABLE:['status','Local turn state is unavailable.'],
  HOOK_ERROR:['client','The hook could not complete its checks.'],
  CLIENT_DENIED:['boundary','The client declined permission.'],
  STALE_PREVIEW:['status','The preview or evidence changed.'],
  REFERENCE_SCOPE:['boundary','The source is outside this project or in a reserved location.'],
  INVALID_REFERENCE:['evidence','The reference is not a readable public text file in this project.'],
  SENSITIVE_RECORD:['secret','A candidate or its source may contain sensitive information.'],
  TOOL_ERROR:['status','The tool result is unknown.'],
  DUPLICATE:['existing','The entry already exists.'],
  NEEDS_MERGE:['merge','A related entry needs manual review.'],
  LEGACY_UNKNOWN:['status','The older receipt has no reason code.'],
  LOCAL_PATH:['path','A candidate contains a local path.'],
  PERSONAL_DATA:['person','A contact detail may be present.'],
  CONVENTIONS_DISABLED:['convention','Project conventions are disabled.'],
  CANDIDATE_STALE:['status','The candidate is stale, changed or unbound.'],
  HOOK_NOT_OBSERVED:['hooks','No recent write check was observed for this client.'],
  BATCH_DUPLICATE:['batch','A matching candidate already exists in this turn.'],
  REVIEW_REQUIRED:['evidence','The requested risk review was incomplete. No note was saved.'],
  CORRECTION_DISABLED:['corrections','Preflight corrections are disabled.'],
  CORRECTION_LIMIT:['corrections','No more preflight corrections are available.'],
  RESULT_UNREPORTED:['status','No matching result was observed.']
}
export const safeField=k=>['target','kind','title','summary','source','ref','claims','verify','candidate','input','settings','review'].includes(k)?k:undefined
const locations={privacy:'记忆中心 → 项目 → 写回诊断 → 隐私与写入设置',rules:'记忆中心 → 项目 → 写回诊断 → 复核设置',
  review:'记忆中心 → 项目 → 写回诊断 → 待复核',diagnostics:'记忆中心 → 项目 → 写回诊断 → 近期回执',
  scope:'记忆中心 → 项目 → 写回诊断 → 待复核 → 选择适用范围',client:'写回诊断 → 会话统计'}
export function guidance(code,field,state){
  const [key,reasonEn]=Object.hasOwn(reasons,code)?reasons[code]:reasons.HOOK_ERROR
  let [route,action,actionEn]=routes[key]
  if(['TURN_MISMATCH','TURN_MISSING'].includes(code)){
    route='diagnostics'
    action='该调用已在写入前停止，没有待审核正文。无需补录或重试。若多次发生，请在新会话核对项目钩子和轮次回调。'
    actionEn='Blocked before the tool ran. No draft to review. Do not retry. If repeated, inspect hooks and turn events in a new session.'
  }else if(code==='SENSITIVE_RECORD'&&field==='ref'&&state==='blocked'){
    route='diagnostics'
    action='本项引用的依据触发了敏感检查。只保留诊断，不重试本项。其他通过预检的独立项可继续。'
    actionEn='The local evidence triggered a privacy check. Do not retry this item. Other independently approved items may proceed.'
  }else if(['PERSONAL_DATA','LOCAL_PATH'].includes(code)&&state==='blocked'){
    action='当前设置不允许此项自动写入。查看隐私与写入设置，不能保存原值或重试本项。'
    actionEn='The current policy blocks this item. Check Privacy and writeback. Do not retry or store the original value.'
  }else if(code==='UNCONFIRMED_REQUEST'&&state==='blocked'){
    route='privacy'
    action='当前设置跳过未确认的适用范围。只可更改后续任务的设置。'
    actionEn='Unconfirmed scope is skipped. Changes affect future turns only.'
  }else if(code==='UNCONFIRMED_REQUEST'&&['review','revise'].includes(state)){
    route='privacy'
    action='请复核项目证据，不能将事实归因于用户。设置中可查看事实归因复核和修正次数。'
    actionEn='Verify the factual evidence without claiming user consent. Check attribution review and correction limits.'
  }else if(route==='scope'&&state!=='scope'){
    route='diagnostics'
    action='请核对用户是否明确采纳。正式拒绝的请求不会重试，适用范围只能在新任务中重新确认。'
    actionEn='Check explicit adoption. A formal denial cannot be retried. Confirm the scope in a new task.'
  }
  const editable=['settings','corrections','path','person','convention'].includes(key)||route==='scope'||code==='UNCONFIRMED_REQUEST'&&route==='privacy'
  return {reasonEn,action,actionEn,route,retry:false,editable,...locations[route]?{location:locations[route]}:{},...safeField(field)?{field}:{}}
}
