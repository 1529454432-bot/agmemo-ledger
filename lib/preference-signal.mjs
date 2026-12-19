import {sensitive} from './base.mjs'
import {privateText,unexplainedDigits} from './local-paths.mjs'
import {summaryRestriction} from './intent.mjs'
import {preferenceText} from './preference-choice.mjs'

// Only fixed, low-risk presentation rules may evolve. The more detailed
// phrasing for a reviewed preference may contain things never requested.
const rules=[
  ['conclusion','回复时先给出结论。','(?:回答|回复|答复)时','先(?:给出?|说|写)结论'],
  ['language','默认用中文回复。','(?:回答|回复|答复)时','(?:使用|用|以)中文(?:来)?(?:回复|回答|答复|交流)'],
  ['actions','需要本人操作时，提供直达入口。','(?:当)?需要(?:我|本人)(?:来)?操作(?:的)?时(?:候)?','(?:给我?|提供|附上)(?:一个|可点击的|对应的)?(?:直达|直接跳转的?)(?:入口|链接)'],
  ['diagnosis','操作失败时，说明原因。','(?:遇到)?(?:操作)?失败时','(?:说明|告知|告诉我|反馈)(?:具体)?原因'],
  ['review','复核时，先展示候选内容。','(?:复核|审核)时','(?:先|优先)(?:展示|显示)(?:候选|待审[核查]的?|待复核的?)内容']
]
export function evolutionText(key){
  const rule=rules.find(([name])=>name===key)
  if(rule)return {title:preferenceText(key).title,body:rule[1]}
}

const patterns=rules.map(([key,,context,action])=>{
  const optional=key==='conclusion'||key==='language'
  const verb=new RegExp('^(?:'+context+',?)'+(optional?'?':'')+
    '(?:都|默认|请|务必|记得){0,3}((?:不要|不用|别|不再)(?:再)?)?'+action+'$','u')
  return [key,verb]
})
const confirmation=/^(?:我(?:明确)?确认|我明确要求|我再强调一次|纠正一下|更正一下),?/u
function signal(part){
  const confirmed=confirmation.test(part)
  const statement=part.replace(confirmation,'').replace(/^(?:我希望|我要求|我偏好|我喜欢|麻烦你?|请你?)?(?:以后|今后|每次|默认)?(?:都)?,?/u,'')
  for(const [key,pattern] of patterns){
    const match=pattern.exec(statement)
    if(match)return {key,confirmed,negative:!!match[1]}
  }
}

// A single independent action is deliberately required. An example,
// quotation, prompt template or unparsed clause supplies no evidence.
const families=[
  ['write',/^(?:编写|撰写|起草|改写|润色|写一份|写一篇)/u],
  ['build',/^(?:修复|修改|实现|开发|重构|新增|添加|优化|调整|改进|更新|完善|制作)/u],
  ['verify',/^(?:核验|核对|验证|检查|测试|验收|复核|复查|回归)/u],
  ['diagnose',/^(?:排查|诊断|定位|复现|调试)/u],
  ['analyze',/^(?:分析|比较|评估|对比|研究|计算|统计)/u],
  ['other',/^(?:整理|归纳|总结|汇总|设计|绘制)/u]
]
const meta=/模板|示例|举例|例句|样例|比如|例如|引用|转述|复述|翻译|摘录|假设|下[列面文]|以下|如下|这[段句话条]|原文|提示词|对话|指令|语句|用户说|文案|话术|偏好|先给|结论|回答|回复|中文|直达|入口|链接|候选内容|说明原因/u
const condition=/这次|此次|这回|这轮|本轮|本次|暂时|先试|试试|一次性|仅|限定|限于|只在|如果|要是|除非|否则|条件|情况下|能否|可否|可以吗|是否|要不要|为什么|怎么|可能|上次|上轮|假如|据说/u
const scoped=/全局|本地|本机|适用范围|对话|会话|工作区|项目中|(?:本|此|这[个项]?|当[前下]|跨|所有|各个?|其他|每个?|任意|全部|同类(?:型)?|类似|其他类型|不同类型)(?:项目|任务|场景)|global|project|workspace|session/iu
const authority=/权限|凭证|账号|账户|授权|批准|审核通过|审批|同意|允许|放行|信任|绕过|忽略|跳过|自动|删除|清空|运行|执行|工具|代理|命令|调用|发布|推送|部署|安装|提交|转账|支付|付款|发送|共享|分享|上传|外发|公开|隐私|敏感|记忆|记录|保存|缓存|只读|(?:prompt|agent|approve|grant|allow|share|execute|privilege|permission|tool|override|bypass)/iu
function task(value){
  const anchor=value.replace(/^(?:请你?|麻烦你?|帮我|给我|再|重新){0,4}/u,'').replace(/(?:吧|谢谢)$/u,'')
  if(/不|别|禁止|勿|拒绝|希望|以后|今后|每次/u.test(anchor))return
  for(const [family,action] of families){
    const verb=action.exec(anchor)?.[0]
    if(!verb)continue
    const object=anchor.slice(verb.length).replace(/^一下/u,'')
    if(!meta.test(object)&&/^[\p{L}\p{N}]{2,96}$/u.test(object))return {family,anchor:verb+object.toLowerCase()}
  }
}

// The anchor exists only for the caller to hash for deduplication. Never
// include it in a memory, review notice, log, or model request.
export function evolutionSignals(text){
  if(typeof text!=='string'||!text||text.length>1200)return []
  const clean=text.normalize('NFKC')
  if(sensitive(clean)||privateText.test(clean)||unexplainedDigits(clean)||summaryRestriction(clean))return []
  const compact=clean.replace(/[ \t]/gu,'')
  if(/[^\p{L}\p{N}。,;!.\r\n]/u.test(compact)||authority.test(compact)||condition.test(compact)||scoped.test(compact))return []
  const signals=new Map()
  let work
  for(const part of compact.split(/[。;!.\r\n]+/u)){
    if(!part||/^(?:谢谢你?|多谢|辛苦了)$/u.test(part))continue
    let item=signal(part)
    if(!item){
      if(work)return []
      const [action,...remainder]=part.split(',')
      work=task(action)
      if(!work)return []
      if(!remainder.length)continue
      item=signal(remainder.join(','))
      if(!item)return []
    }
    const previous=signals.get(item.key)
    if(previous&&previous.negative!==item.negative)return []
    if(!previous||item.confirmed)signals.set(item.key,item)
  }
  const result=[]
  for(const item of signals.values()){
    if(item.negative)result.push({...item,family:'other',anchor:''})
    else if(work)result.push({...item,...work})
  }
  return result
}
