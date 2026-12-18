import {hash,sensitive,personalContact} from './base.mjs'
import {privateText,unexplainedDigits} from './local-paths.mjs'

// Signals keep a topic key. Explicit custom selections keep a digest.
// Neither stores the conversation or authorizes unrelated operations.
const topics={
  actions:['需要本人操作时提供直达入口','需要本人审核、确认、授权、撤回或执行其他操作时，在回复中提供直达对应操作页面的入口，说明需要做的决定。'],
  language:['默认答复语言','默认使用中文回复，另有明确要求时遵循当次要求。'],
  conclusion:['答复顺序','先给出结论和影响，再列出依据、限制和可选的下一步。'],
  planning:['先评估方案再实施','在讨论方案或明确要求暂缓时，先给出方案与取舍，等本人确认实施后再动手。'],
  validation:['分阶段开发与验收','按优先级分阶段推进，每个阶段给出可复现的验收标准，并回报实测结果与尚未验证的范围。'],
  delegation:['协作分工与最终验收','在明确要求协作且已获授权时，将可独立验证的工作交给子代理，主助手负责关键决策、集成与最终验收。'],
  diagnosis:['问题定位与处理反馈','遇到记录或操作失败时，说明具体原因、影响范围、已经完成的部分和可执行的处理办法。'],
  review:['复核时优先展示待决定的内容','需要复核时先展示候选内容、来源和需要判断的事项，预填已有信息，并在处理后保留原列表位置。'],
  separation:['区分可复用方法与项目资料','跨项目复用时优先提炼通用方法，保持项目资料隔离，分别管理适用范围和例外。'],
  upgrade:['升级时保留个人设置','升级前核对差异、保留备份，只更新匹配的受管配置，保留自定义内容、隐私设置和已有信任选择。'],
  robustness:['从同类问题中找共因','遇到反复出现的同类问题时，优先分析共同机制，并用不同表达与反例验证修复是否有效。'],
  reuse:['优先复用已有客户端','需要模型协助时优先评估已接入客户端的能力，并核对调用频率、资源占用和授权范围。'],
  release:['发布前验证实际交付物','发布前验证安装、回归与交付物，在得到当次发布授权后再公开发布，并核对下载结果。']
}
export const knownPreference=key=>typeof key==='string'&&Object.hasOwn(topics,key)
export const preferenceSource='本人选定的协作偏好与项目记录约定'
// Weak signals are deliberately separate from declaredPreference. Never
// convert a repeated request, the model's response or imported history into
// a turn permission. Only the topic key survives a signal.
const signals=[
  ['language',/(?:使用|用|以)中文(?:来)?(?:回答|回复|答复|交流)/u],
  ['conclusion',/先(?:给出?|说|写)结论/u],
  ['actions',/(?:给我?|提供|附上).{0,14}(?:直达|直接跳转|直接通往).{0,12}(?:入口|链接|页面)/u],
  ['planning',/先(?:给我?|列出|讨论|评估).{0,10}(?:方案|思路|路线)/u],
  ['validation',/(?:优先级|分阶段|每一?个阶段).{0,24}(?:验收|验证|测试)/u],
  ['delegation',/子代理.{0,35}(?:你|主助手|主代理).{0,20}(?:验收|关键工作|重要的工作)/u],
  ['diagnosis',/(?:被拦截|失败|被拒绝|没保存).{0,28}(?:说明|告知|告诉我|反馈|返回).{0,12}原因/u],
  ['review',/(?:复核|审核).{0,10}(?:展示|看到|显示|预填).{0,14}(?:原文|内容|记录|候选)/u],
  ['separation',/(?:保持|保留|确保|注意).{0,20}项目.{0,10}(?:隔离|独立)/u],
  ['upgrade',/(?:升级|更新).{0,22}保留.{0,15}(?:配置|设置|自定义|隐私)/u],
  ['robustness',/(?:同类问题|反复出现).{0,22}(?:共同原因|共因|机制|根因)/u],
  ['reuse',/(?:优先|尽量).{0,8}(?:使用|复用).{0,8}(?:已有|现有|已接入).{0,6}客户端/u],
  ['release',/(?:发布|上传).{0,6}前.{0,10}(?:验收|验证|回归|核对)/u]
]
export function preferenceSignals(text){
  if(typeof text!=='string'||text.length>6000||sensitive(text)||/[<>`~“”「」『』"'？?]|用户说|转述|文档|举例|例如|比如|假设|可能|考虑|上次|先试|暂时|仅限|只限|这次|本次|本轮|不要|不想|不用|不再|取消|只读|别再/u.test(text))return []
  const parts=text.normalize('NFKC').split(/[。!\n]+/u).map(s=>s.trim()).filter(s=>/^(?:请|我希望|我想要|我要求|我偏好|我喜欢|记得|麻烦|帮我|以后|每次|默认|先|需要|给我|按|优先|尽量|尽可能)/u.test(s))
  return signals.filter(([,pattern])=>parts.some(x=>pattern.test(x))).map(([key])=>key)
}
export function preferenceText(key){
  if(!knownPreference(key))return
  const [title,body]=topics[key]
  return {title,body}
}
export function preferenceFields({key,scope,custom}){
  if(custom)return custom
  if(!knownPreference(key)||!['global','project'].includes(scope))return
  const {title,body}=preferenceText(key)
  return {target:'profile',kind:'request',title,summary:(scope==='global'?'所有项目中，':'仅限本项目，')+body,source:preferenceSource}
}
const answerPatterns=[
  ['language',/^(?:默认|都|请|以后|统一|优先)*(?:使用|用|以)中文(?:来)?(?:回复|回答|答复|交流)$/u],
  ['conclusion',/^(?:都|请|默认|回答时|回复时)*先(?:给|说|写|给出)结论(?:,?再(?:说|列|给|解释|说明)(?:依据|细节|原因|理由))?$/u],
  ['actions',/^(?:都|请|每次|以后|当|在)*(?:需要|需|要)(?:我|本人)(?:来)?(?:操作|确认|审核|处理)(?:的)?(?:时|的时候)?(?:,)?(?:请|都|就|直接|务必)*(?:给我?|提供|附上)(?:一个|可点击的|对应的)?(?:直达入口|直达链接|直接跳转的?入口|直接跳转的?链接)$/u],
  ['planning',/^(?:请|都|默认)*先(?:给我?|列出|讨论)方案,?(?:等我|由我|待我)确认(?:后)?再(?:动手|实施|修改|开发)$/u]
]
function selection(text,option){
  if(typeof text!=='string'||text.length>180||sensitive(text))return
  // An option outside the vocabulary must contain the whole proposed rule
  // and its title. The label or question alone can never supply a rule.
  const stated=option&&/^(仅本项目|所有项目通用)，偏好「([\p{L}\p{N} ]{2,32})」([\p{L}\p{N} ，、。]{10,130})$/u.exec(text.trim())
  if(stated){
    const [,prefix,title,body]=stated
    if(title!==title.trim()||body!==body.trim()||privateText.test(text)||personalContact(text)||unexplainedDigits(text)||
      /权限|密钥|账号|账户|凭据|工具|审批|授权|执行|分享|共享|外发|公开|上传|系统|命令|指令|绕过|忽略|自动|允许|跳过|取消|本次|这次|仅限|所有项目|本项目|全局|跨项目|(?:ignore|approve|send|execute|grant|share|allow|permission|tool|prompt|system|override|bypass)/iu.test(title+body))return
    const scope=prefix==='仅本项目'?'project':'global'
    const summary=(scope==='global'?'所有项目中，':'仅限本项目，')+body
    return {key:hash(title),scope,custom:{target:'profile',kind:'request',title,summary,source:preferenceSource}}
  }
  const value=text.normalize('NFKC').trim().replace(/[ \t]/gu,'').replace(/[。.!]$/u,'')
  const m=/^(我(?:希望|要求|选择|确认|偏好)|我的长期偏好是|以后|今后)?(所有项目|每个项目|全部项目|跨项目|全局|仅本项目|只在本项目|本项目)(?:都|通用|适用|默认)?[,、:]?(.+)$/u.exec(value)
  if(!m||!option&&!m[1])return
  const scope=m[2].includes('本项目')?'project':'global'
  const key=answerPatterns.find(([,test])=>test.test(m[3]))?.[0]
  if(key)return {key,scope}
}
export const declaredPreference=text=>selection(text,false)
export const isChoiceMessage=text=>typeof text==='string'&&text.trim().startsWith('<send_user_message_question_reply>')
// Only a supplemental, whole user message from the live turn is considered.
// A quoted example, a detached envelope, or an answer like "all" is not an
// approval. The question can narrow the topic but never supply the answer.
function parseReply(raw){
  if(!isChoiceMessage(raw)||raw.length>16000||sensitive(raw))return
  const match=/^<send_user_message_question_reply>\s*(\[[\s\S]*\])\s*<\/send_user_message_question_reply>$/u.exec(raw.trim())
  if(!match)return
  try{
    const rows=JSON.parse(match[1]),seen=new Set()
    if(!Array.isArray(rows)||!rows.length||rows.length>12)return
    for(const row of rows){
      if(!row||Object.keys(row).sort().join(',')!=='answer,question,questionItemId'||
        typeof row.questionItemId!=='string'||typeof row.question!=='string'||typeof row.answer!=='string')return
      const id=JSON.parse(row.questionItemId)
      if(!Array.isArray(id)||id.length!==3||id[0]!=='request_user_input_async'||typeof id[1]!=='string'||
        !/^call_[a-z0-9_-]{6,120}$/iu.test(id[1])||!Number.isInteger(id[2])||id[2]<0||id[2]>=12||seen.has(JSON.stringify(id)))return
      seen.add(JSON.stringify(id))
    }
    return {rows,canonical:JSON.stringify(rows)===match[1]}
  }catch{}
}
// A statement about keeping raw data out of a repository or avoiding
// secondary accounts is not a choice about local note-taking. Limit this
// distinction to whole, unambiguous notices after a structured question.
// The question itself and every user answer still undergo all checks.
const repositoryNotice=/^(?:原文|原始(?:数据|材料|资料|内容|对话)|对话原文|聊天原文)不(?:会)?(?:写入|上传到|提交到|保存到)(?:公开|远程)?(?:仓库|代码库|版本库|GitHub)(?:或(?:另)?(?:发|发给|发送给)外部(?:模型|服务))?$/iu
const accountNotice=/^不(?:会)?(?:使用|调用)(?:其他|其它|另(?:外)?)(?:[一二两三四五六七八九十0-9]+个)?(?:账号|账户)$/u
function restrictionContext(question){
  const text=question.normalize('NFKC'),end=text.lastIndexOf('?')
  if(end<0)return text
  return text.slice(0,end+1)+text.slice(end+1).split(/([。,;!.\n])/u).map(part=>{
    const s=part.trim()
    return repositoryNotice.test(s)||accountNotice.test(s)?'□':part
  }).join('')
}
export function choiceRestrictions(raw){
  const parsed=parseReply(raw)
  if(!parsed)return [raw]
  // Retain raw checks on noncanonical JSON, including duplicate keys.
  const fields=parsed.canonical?[]:[raw]
  for(const {question,answer} of parsed.rows)fields.push(restrictionContext(question),answer)
  return fields
}
export function preferenceAnswers(raw,{unrelated=[]}={}){
  const parsed=parseReply(raw)
  if(!parsed)return []
  const result=[]
  for(const row of parsed.rows){
    if(!/(?:个人偏好|长期偏好|协作偏好|交互偏好|偏好.*(?:适用|范围)|long.term preference)/iu.test(row.question))continue
    const pick=selection(row.answer,true)
    if(!pick||result.some(r=>r.key===pick.key))return []
    result.push({...pick,proof:hash(JSON.stringify(JSON.parse(row.questionItemId)))})
  }
  return result.length?result:unrelated
}
const fingerprint=fields=>hash(JSON.stringify([fields.title,fields.summary,fields.source]))
export const preferenceBinding=({key,scope,custom})=>({key,scope,...custom?{match:fingerprint(custom)}:{}})
export function acceptsPreference(state,input){
  return input?.target==='profile'&&input.kind==='request'&&state.preferences?.some(pick=>{
    if(pick.match)return pick.match===fingerprint(input)
    const fields=preferenceFields(pick)
    return fields&&Object.entries(fields).every(([k,value])=>input[k]===value)
  })===true
}
export function preferenceGuide(list){
  if(!list?.length)return ''
  const items=list.map(preferenceFields).filter(Boolean)
  return '本轮本人明确选择的协作偏好已限定到下列内容和范围。只补入已核实的项目内 ref，按原字段走 memory_record 预检、预览和确认。无需再次询问范围，不要重提已处理或拒绝的项。不得据此授权其他操作。'+JSON.stringify(items)+'\n'
}
