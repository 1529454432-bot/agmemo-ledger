// Identify the role of a phrase before testing scope and uncertainty.
// These masks exist only inside the classifier. Never return a rewritten
// claim, use it as evidence or derive user consent from an observation.
const restricted=/私有|内部使用|仅内部|仅供内部|项目(?:内部|专用)|不可外传|不公开|不共享|(?:仅|只)(?:供|限|适用|在|对|用于|允许|可|能|作|为|针对).{0,6}(?:项目|仓库|团队|内部|个人|本人)|\b(?:private|internal.only|project.only|project.specific|only (?:in|for) this (?:project|repository|repo))\b/iu
const tentative=/待(?:定|核实|复核|验证|验收|确认)|未(?:解决|验证|核实|确认)|猜测|推测|疑似|暂定|或许|大概|尝试中|可能是|假设|下一步|打算|待办|[?？]|\b(?:maybe|perhaps|unverified|tentative|todo|pending|hypothesis|probably)\b/iu
const unfinished=/(?:仍需|还需|尚需|需要|有待|没有|未能|未经|无法)(?:进一步|重新|充分|独立)?(?:验证|核实|复核|确认)|未完成|计划|设想|(?:尚|仍|还)?不(?:确定|明确|清楚)|尚无定论|\b(?:not (?:yet )?(?:tested|verified|confirmed)|needs? (?:review|verification)|uncertain|unclear)\b/iu
const observed=/实测|复测|回归(?:验证|测试)|验收(?:通过|结果)|测试(?:通过|发现|结果|显示)|经(?:过)?验证|验证(?:发现|确认|结果)|实际(?:运行|验证|检查)|回读确认|\b(?:measured|tested|observed|verified|tests? (?:passed|showed|reported))\b/iu
const measured=/(?:计算|对照|比对|测量|仿真|试验|复算).{0,22}(?:得出|得到|结果为|测得|算得).{0,10}[零〇一二两三四五六七八九十百千万\d]+(?:\.\d+)?\s*(?:分|次|项|条|个|秒|毫秒|%)/u
const directive=/本人|要求|授权范围|只允许|允许范围|个人偏好|用户(?:希望|指定|决定|选择)|规定|限制|约定|今后|以后|仅限|所有内容|这(?:份|条)(?:经验|内容|记忆|笔记)|应当|必须|务必|请|禁止|不得|不许|不要|不可|拒绝|别再|只能|\b(?:user|please|must|may only|should|policy|request|permission|require|never)\b/iu
const protectedSubject=/我的|这份|这条|记忆|笔记|敏感|保密|全部内容|请勿|(?:^|[，,\s])别|范围|许可|允许|希望|建议|偏好|愿意|同意|保留在|默认|约束|不想|尚未|没有|并未|未经|未曾|未实测|未测试|假如|如果|\b(?:privacy|restrict|allow|consent|wish|memory|note)\b/iu
const environment=/(?:临时|沙箱|测试用?|隔离(?:测试)?|模拟|演示|合成|样例)(?:项目|仓库)|\b(?:temporary|sandbox|test|isolated|demo) (?:project|repo|repository)\b/iu
const sandbox=/(?:仅|只)在(?:临时|沙箱|测试用?|隔离(?:测试)?|模拟|演示|合成|样例)(?:项目|仓库)(?:里|中|内)?(?:实际|成功|完成)?(?:保存|写入|写回|落盘|运行|执行|复现|验证|通过)(?:了)?(?:文件|数据|清单|记录|结果|测试|用例|副本)?(?:成功|通过)?(?=\s*(?:$|[，。；！？、,;.!?]))/gu
const englishSandbox=/\b(?:saved|wrote|written|ran|tested|stored|persisted|recorded) only in (?:a |the )?(?:temporary|sandbox|test|isolated|demo) (?:project|repo|repository)(?=\s*(?:$|[.,;]))/giu
const confined=/(?:仅|只)\s*在[^，。？！,;；\n]{0,16}(?:项目|仓库)(?:中|里|内)?(?:保存|记录|写回|写入|使用|留存)|\bonly (?:in|for) (?:a |the )?(?:temporary|sandbox|test|isolated|demo) (?:project|repo|repository)\b/iu
const displayed=/(?:显示(?:为|了)?|呈现|标为|切换到|选中|状态为|标签为|按钮为|页面上|界面上)\s*[:：]?\s*["“‘「『']?(?:待确认|待核实|待复核|待验证|待验收|待办|未确认|未验证|未解决|pending|unverified|todo)["”’」』']?(?=\s*(?:状态|标签|选项|按钮|徽标|筛选项|列表|页签|卡片|栏目|标记|[零〇一二两三四五六七八九十百千万\d]+\s*(?:条|项|个|张|分)|$|[，。；,;.]))/giu
const metric=/(?:待复核|待确认|待验证|待验收|待办|未确认|未验证|未解决)(?:的)?(?:偏好|卡片|条目|草稿|记录|列表|候选|建议|任务|队列|事项|标签|项目数|计数|数量)(?:的)?(?:显示|评分|得分|计数|数量)?(?:为|是|共|有|共计|显示为)?\s*[:：]?\s*(?:[零〇一二两三四五六七八九十百千万]+|\d{1,6}(?:\.\d{1,2})?)\s*(?:分|条|项|个|张)(?=\s*(?:$|[，。；、,;.]|以上|以下))/gu
const englishStatus=/\b(?:shows?|showed|displayed|labelled|labeled|marked|status (?:is|was))\s*[:=]?\s*(?:an? |the )?['"“‘]?(?:pending|unverified|todo)['"”’]?(?=\s*(?:$|status\b|label\b|badge\b|[.,;]))/giu

const hypothetical=/如果|假如|假设|计划|设想|尚未|未(?:经|曾|做|进行|实测|验证|测试|测量|通过)|没有|并非|无法|未能|否认|打算|可能|预计|需要验证|\b(?:if|would|could|not|never|untested|didn.t|unconfirmed|without)\b/iu
const personal=/(?:仅|只)(?:供|给|对|限)?(?:我|本人|自己|个人|本地|本机)(?:可见|看|查看|使用|可用|可读)|(?:仅|只)(?:允许)?(?:(?:保存|保留|存储|留)(?:于|在|到|至)(?:本地|本机|此设备)|在(?:本地|本机|此设备)(?:存储|使用|保存|保留|可用|共享|[。！；,，]|$))/iu
const refused=/不(?:对外|向外部)(?:开放|分享|提供|发布|传播)|(?:禁(?:止)?|勿|不得|不准|不许|不允许|不能|不可|别|不希望|不要)(?:再|将|向)?[^，。！？,;；\n]{0,14}(?:外传|外发|流出|转发|披露|外部提供|对外|发送给其他|上传|发布到外部)|\b(?:not for (?:sharing|distribution|publication|disclosure)|(?:do not|don't|never|must not|cannot) (?:distribute|disclose|forward|export|send|share|publish)|for my eyes only|keep (?:it |this )?(?:local|private|on this device))\b/iu
export const explicitlyRestricted=text=>personal.test(text)||refused.test(text)
// Scope checks apply to every field. Only complete, observed outcomes in a
// verified statement can qualify. Mixed requests and all other occurrences
// retain their ordinary meaning, including other clauses in the same field.
export function statementContext(text,verified=false){
  const normalized=text.normalize('NFKC')
  let isolated=false,interfaceState=false
  const value=!verified||normalized.length>1024?normalized:
    normalized.split(/([。！？!?；;\n]|\.(?=\s|$))/u).map(sentence=>{
      if(directive.test(sentence)||hypothetical.test(sentence))return sentence
      const witnessed=prefix=>observed.test(prefix)||measured.test(prefix)
      const environmentHit=(s,at,full)=>{
        const prefix=full.slice(0,at)
        if(!witnessed(prefix)||protectedSubject.test(prefix))return s
        isolated=true
        return '◇'
      }
      const labelHit=(s,at,full)=>{
        if(!witnessed(full.slice(0,at)))return s
        interfaceState=true
        return '◇'
      }
      return sentence.replace(sandbox,environmentHit).replace(englishSandbox,environmentHit)
        .replace(displayed,labelHit).replace(metric,labelHit).replace(englishStatus,labelHit)
    }).join('')
  return {privateScope:restricted.test(value)||confined.test(value)||explicitlyRestricted(normalized),
    uncertain:tentative.test(value)||(isolated||interfaceState)&&unfinished.test(value),
    isolated,interfaceState}
}

// Never let an observation about one fixture become blanket deployment
// advice, or a label on a screen become approval. Check each cited fact.
const compact=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
const beyondFixture=/不限|并非|不只|不仅|未限制|超出|扩[大展]|(?:所有|任意|全部|其他|任何|真实|正式|生产|线上|客户)(?:的)?(?:项目|仓库|环境|系统|版本|部署)|\b(?:production|not limited|all projects|every project|any repository)\b/iu
// Preserve the link between each label and its measurement. Comparing the
// set of numbers alone would permit swapping, or copying the first value
// over its neighbour. Ignore presentation whitespace and quotation marks.
function measurements(s){
  const rows=[]
  for(const clause of compact(s).replace(/["“”‘’「」『』']/gu,'').split(/[，。;；,、!?！？\n]/u)){
    let start=0
    for(const m of clause.matchAll(/(?:[零〇一二两三四五六七八九十百千万]+|\d+(?:\.\d+)?)(?:分(?!钟)|条|项|个|张)/gu)){
      const head=clause.slice(start,m.index).split(/(?:实测|显示|呈现|标为|结果为|切换到|[:：])/u).at(-1)
      rows.push(head.slice(-8)+m[0])
      start=m.index+m[0].length
    }
  }
  return rows
}
export function contextIssue(facts,summary,title,scope){
  const value=summary.normalize('NFKC')
  const all=[title,value,scope].join('。').normalize('NFKC')
  const source=facts.map(f=>f.text).join('。')
  for(const fact of facts){
    if(fact.kind!=='verified')continue
    const {isolated,interfaceState}=statementContext(fact.text,true)
    if(isolated){
      const fixtures=fact.text.normalize('NFKC').match(new RegExp(environment.source,'giu'))??[]
      if(!fixtures.length||fixtures.some(f=>!compact(value).includes(compact(f)))||beyondFixture.test(all))
        return '只验证了隔离测试环境。请保留原测试范围，不能推断在其他项目也已验证。'
    }
    if(interfaceState){
      const text=fact.text.normalize('NFKC').toLowerCase()
      const supported=measurements(source),projected=measurements(value)
      if(measurements(text).some(m=>!projected.includes(m))||measurements(all).some(m=>!supported.includes(m)))
        return '界面标签与对应数值要一起保留。请核对各项评分和计数。'
      const words=text.match(/待复核|待核实|待确认|待验证|待验收|待办|未确认|未验证|未解决|pending|unverified|todo/gu)??[]
      const grants=/已(?:自动)?(?:批准|授权|同意|允许|确认|通过|复核|采纳|收录|启用|生效)|批准通过|无需复核|\b(?:approved|granted|confirmed|authorized|activated)\b/giu
      if(words.some(w=>!value.toLowerCase().includes(w))||
        (text.match(metric)??[]).some(m=>!compact(value).includes(compact(m)))||
        (all.match(grants)??[]).some(w=>!text.includes(w.toLowerCase())))
        return '界面状态只是观察结果。请保留原标签，不能推断用户已同意或授权。'
    }
  }
}
