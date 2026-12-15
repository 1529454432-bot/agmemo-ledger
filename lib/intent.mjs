// All input for intent recognition comes from the active user turn. Recalled
// notes, a tool's arguments and previous decisions cannot grant permission.
import {norm,sensitive} from './base.mjs'
import {semanticChoice,possibleChoice} from './semantic-choice.mjs'

const chatter=/^(?:继续|好的?|是的?|嗯|收到|谢谢|再试|你好|明白|没问题|可以|行吧?|好吧|ok|yes|no|continue|thanks)[!！。.？?]*$/iu
const readOnly=/(?:只读|(?:只|仅)(?:查阅|查一下|查询|阅读|分析|回答|解释|看别动))/u
const prohibitor='(?:不要|不得|不再|不许|暂无需|不需要|暂缓|暂不|无需|不用|禁止|先别|别|不允许|不能|不必|先不|请勿|勿)'
const gap='[^，。！？；,;\\n!?]'
const memory='(?:写入|写进|写回|补写|补记|入库|记忆|落盘|记录|记下|记入|记到|记在|记进|留痕|保存|持久化|笔记|记住|存档|存下|库里存|数据库|存进|存入|写文件|写磁盘|留到下次|留到下一)'
const operations='(?:改动|变更|修改|更改|工具|动文件|动代码|调用)'
const noMemory=new RegExp('(?:'+prohibitor+gap+'{0,100}|不(?:要|用|再|自动|需要|做|作|进行|去|留)?)'+memory,'u')
const noEdit=new RegExp('(?:'+prohibitor+gap+'{0,24}|不(?:要|用|再|自动|需要|做|作|进行|去)?)'+operations,'u')
const noShort=/(?:别|不要|不用|无需|先不|暂不|不必|勿)(?:往库里|给我|帮我|再|自动|把它)?(?:写|记|存)(?:这|那|了|吧|到|入|进|$|[。!?,])/u
const noMemoryEn=/\b(?:off the record|no[\s-]+(?:writes?|memory|notes?|persistence))\b|\b(?:don['’]?t|do not|never|without|avoid)\s+(?:\w+\s+){0,5}(?:writ\w*|sav\w*|log\w*|record\w*|persist\w*|rememb\w*|stor\w*|memory|notes?)\b/iu
const noEditEn=/\bno[\s-]+(?:changes?|tools?|edits?)\b|\b(?:don['’]?t|do not|never|without|avoid)\s+(?:\w+\s+){0,5}(?:edit\w*|modif\w*|chang\w*|updat\w*|tools?)\b/iu
const ephemeral=/(?:仅|只)(?:在|限于?|用于?)(?:本|这一?|当前)(?:次|轮|个)?(?:对话|会话|聊天)|(?:this (?:chat|conversation|session) only)/iu
function limit(clean,compact){
  // Check the entire input before masking examples or splitting sentences.
  if(ephemeral.test(clean)||noMemory.test(compact)||noShort.test(compact)||noMemoryEn.test(clean))return 'NO_WRITE'
  const unlabelled=compact.replace(/(?:“只读模式”|「只读模式」|"只读模式")(?=作为|当作|这个|为)/gu,'□')
  if(readOnly.test(unlabelled)||/\bread[- ]?only\b/iu.test(clean))return 'READ_ONLY'
  if(noEdit.test(compact)||noEditEn.test(clean))return 'OPERATION_LIMIT'
  return null
}

const tentative=/(?:别决定|先别定|先不定|先试一?下|尝试方案|再决定|再考虑|先比较|倾向于?|没(?:有)?(?:最终)?(?:确认|确定|决定|选好|想好|定下)|[未待](?:最终)?(?:定|确认|决定|确定)|不确定|暂定|等我确认|之后再定|还在考虑|再想想|只(?:是)?讨论|先讨论|考虑一下|先试试|要不|不妨|或许|可能要|也许|大概|暂时倾向|还得商量|不急着定|尚未决定)|\b(?:tentative|undecided|not (?:sure|final|decided)|maybe|perhaps|just discuss|still considering|prefer to wait|prefer reading)\b/iu
const example=/(?:举个?例|只是个?例子|只是假设|假设|假如|如果|比如|示例|转述|原话|引用|据说|听说)|\b(?:if|suppose|imagine|as an example|for example|example|(?:he|she|they) (?:said|told))\b/iu
const attribution=/^(?:(?:他|她|对方|别人|用户|文档|资料|历史|原文|记录|模型|助手|gemini|codex).{0,18}(?:说|提到|选择|决定|写|要求|确认|认为|建议|希望)|(?:文档里|原文中|来自|摘自)|(?:the document|yesterday|earlier|last time)\b)/iu
const history=/^(?:(?:我(?:们)?|在|你|就)?(?:上次|之前|过去|历史|以前|当时|曾经|昨天|刚才说|曾说))/u
const question=/[?？]|(?:是否|可不可以|是不是|有没有|能否|可否|要不要|行不行|为什么|有哪些|多少|怎么|什么|如何|哪[个条种一套版]|我想问|请问|你(?:觉得|认为)|先听听|想了解|想知道|(?:我希望|我想要).{0,8}(?:了解|比较|看看|分析|征求)|希望看看|请解释|请比较|你觉得呢|好吗$|吗$|呢$)|\b(?:what|where|why|which|how|did I|can (?:you|we)|should (?:I|we)|could we|is it|want to know|like to compare)\b/iu
const resume=/^(?:但(?:是)?我|这次我|我们现在|不过现在|现在我|最后我|我最终|我现在|actually I|now I)\s*/iu
const reportedFact=/(?:已(?:经)?(?:验证|核实|完成|通过|修复|决定|确认)|(?:验收|验证|测试|回归)(?:已|全部)?通过|tests passed\b)/iu
const milestone=/(?:请记住|记下来|记入|写入(?:长期|项目)?记忆|最终决定|确定采用|(?:新|长期|新增|重要|本轮|正式|项目|已确认的)(?:的)?(?:决定|约定|决策|里程碑)|(?:修复|验证|验收|测试|回归)(?:已|全部)?(?:通过|完成)|确认为|remember this|record (?:this|the decision)|decision made|milestone (?:completed|verified)|tests passed)/iu
const work=/^(?:请(?:你|帮我)?|帮我|开始|继续|需要|将|把|按|照|根据|现在|重新|先|直接)?[^?！。]{0,14}(?:换个说法|检查|排查|构建|调试|编写|实现|修改|新增|添加|修复|修正|开发|调整|更新|重构|完成|执行|核实|核对|复核|校验|运行测试|改成|改为|验证|落地|请记住|记下来|写入记忆)|^(?:please )?(?:implement|update|fix|remember|record|change|review|check|verify)\b/iu
const prefix=/^(?:(?:好的?|可以|行|那么|嗯好?|算了|既然这样|现在|这次|这回|我们还是|还是|最终|最后|请|那还是|那我们|那咱们|那|干脆|直接|不过|但是|但|后面)[,、\s]*){0,4}/u
const selected=/^(?:方案|选项|版本)?(?:第?[一二三四五六七八九十百\d]+(?:种|版|个|套|份|项|条|稿|款|组|案|号)?|[a-z甲乙丙丁戊己庚辛壬癸](?:版|案)?|前者|后者|这个|这一(?:版|套|稿)|那个|那一(?:版|套|稿))$/iu
const applyChoice=/^(?:就)?(?:按|照|用).{1,25}(?:做|办|来|执行|落实|定稿|推进|更新|改|走|改定|实现|落地)(?:吧|了|就行|就好|下去)?$/u
const englishChoice=/^(?:so )?(?:i (?:want|prefer|require|choose|chose|have decided|decided|pick|confirm)\b|i['’]ve decided\b|let['’]s (?:go with|use|settle on)\b|(?:from now on|going forward)\b|(?:go with|choose|use|adopt) (?:the )?(?:option|version|plan|proposal)\b|the final choice is )/iu
const negated=/^(?:不|别|不要|并非|还(?:没有|没)|不能|先不|暂不|并不|我(?:们)?(?:没|并没|不|并不|还没|只是问))|(?:不采用|不选择|不能用|没说要|没确认|没有确认)|\b(?:not|never|don't|haven't|didn't|can't)\b/iu
// Asking to capture a note establishes work, but only a clear first-person
// adoption establishes a user decision. The requested category is untrusted.
const captureVerb=/(?:写回|补写|补记|写入|写进|记住|记录|记下|记进|记入|记到|记在|保存到|存入|存到|存进|放入|更新)/u
const captureObject=/(?:项目记忆|本地记忆|长期记忆|记忆库|记忆文件|笔记|已验证事实|确认的|拍板的|确定的|决策|决定|约定|选择|里程碑)/u
const captureActor=/^(?:(?:现在|请你?|麻烦|帮我|给我|直接|也|那|这次|可以|你|就)[\s]*){0,5}(?:把|将|按|对照|根据|补记|写回|更新|记录|记下|记进|记到|记入|存到|保存到|补写|写进|写入)/u
function asksForNote(v){
  if(!captureActor.test(v)||!captureVerb.test(v))return false
  if(/示范|演示|解释|说明如何|教我|讨论|模拟|假设|计划中|并未|尚未|没(?:有)?确认/u.test(v))return false
  return captureObject.test(v)||/^(?:现在)?可以记录了(?:吧)?$/u.test(v)
}
const adoption=/(?:我们?)(?:已经|正式|之前|刚才|刚刚|刚|已|上次|最终|亲自|明确){0,3}(?:确认|确定|选定|决定|拍板|采纳)(?:的|过的)/u

// Only strip the observed ACP prefix. Match tool calls against the entire
// resulting text, independently of the bounded search query.
export function userText(input) {
  return typeof input==='string'?input.trim().replace(/^\/plan[ \t]+/u,'').trim():''
}
function maskQuotes(s){
  return s.replace(/^[ \t]*>.*$/gm,' ')
    .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,' ')
    .replace(/`[^`\n]*`|“[^”\n]*(?:”|$)|「[^」\n]*(?:」|$)|『[^』\n]*(?:』|$)|‘[^’\n]*(?:’|$)|"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)/gm,'□')
}
// The actor must be the current speaker. An imperative to verify a file
// alone is not an adoption of the facts found inside it.
function commits(raw,following) {
  if(englishChoice.test(raw))return true
  const v=raw.replace(/\s+/gu,'').replace(prefix,'')
  if(!v||negated.test(v)||/^(?:我(?:们)?)?选(?:择题|项|手|举|票)/u.test(v))return false
  if(asksForNote(raw)&&adoption.test(v))return true
  if(/^(?:我(?:们)?(?:正式|刚刚|刚|明确|已经|最终)?(?:希望|想要|要求|决定|偏好|喜欢|选用|选择|规定|选|确认|定下)|我的(?:长期)?(?:偏好|要求|决定)|以后(?:都|请|统一|一律)|从现在起|今后(?:都|请|统一|一律)).+/u.test(v))return true
  if(/^(?:就)?(?:这么|这样|照此|按这个|按这版|按你说的)?(?:定了|定下来|定稿|拍板了|定下来了|定吧)$/u.test(v))return true
  if(/^(?:(?:我觉得|我看|我们)?就(?:用|选|采用|采纳|定|叫|取名)|(?:名字|名称)就叫|选用|选定|确定用|确认用|确定采用|正式采用|采用|选|敲定|定为|决定用|同意采用|定稿用).+/u.test(v))return true
  if(/^(?:就这么|就这样)(?:办|做)(?:吧|了)?$/u.test(v))return true
  if(/^(?:我们)?就(?:按|照)(?:你建议的|你推荐的|你(?:刚才)?说的)(?:方案|办|做|来)(?:吧|了)?$/u.test(v))return true
  if(/^(?:就)?按(?:方案|选项|版本)(?:[a-z甲乙丙丁]|\d+)(?:更新|改写|调整|修改|落实|执行).{1,15}$/iu.test(v))return true
  if(/^就(?:按|照)(?:你说的|你刚才说的|这个|这版|方案[a-z甲乙丙丁])(?:吧|来)?$/iu.test(v))return true
  if(applyChoice.test(v)&&/这个|此|刚才|你说的|你刚|你提的|那(?:个|版|一)|方案|版本|第[一二三四五六七八九十\d]/u.test(v))return true
  const label=v.replace(/^(?:就|用)/u,'').replace(/(?:了|吧|就行|定稿|就这么定)$/u,'')
  return selected.test(label)&&(v!==label||applyChoice.test(following))
}

// Track the speaker across comma-separated clauses. Do not let a quoted
// decision or an example become the current user's request after a comma.
function classify(text){
  const sentences=maskQuotes(text).replace(/([?？])/g,'$1\n')
    .split(/[。！!\n]+|[.](?=\s|$)/u).map(s=>s.trim()).filter(Boolean)
  let explicit=false,asked=false,maybe=false,action=false,completed=false,durable=false,reported=false
  let candidate='',leadIn=false
  for(const sentence of sentences){
    let indirect=leadIn
    leadIn=false
    const clauses=sentence.split(/[，,;；]+|(?=所以就)/u).map(s=>s.trim().replace(/^所以(?=就)/u,'')).filter(Boolean)
    // Seeking approval in the same sentence changes the force of a proposal.
    if(clauses.length>1&&/^(?:你觉得|你看|是不是|会不会|这样好|行吗|好吗|可以吗|合适吗|怎么样)/u.test(clauses.at(-1))){
      asked=true
      continue
    }
    for(const [i,v] of clauses.entries()){
      const q=question.test(v)
      const realAction=work.test(v)&&!q
      if(q)asked=true
      if(resume.test(v))indirect=false
      if(example.test(v)||attribution.test(v)||history.test(v)){
        indirect=true
        reported=true
        leadIn=clauses.length===1&&/(?:举个?例子?|示例|假设|引用|原话|如下|[：:])$/u.test(v)
      }
      if(indirect){
        if(realAction&&/^(?:请|帮我|核对|核实|根据|复核|验证)/u.test(v))action=true
        continue
      }
      if(q)continue
      if(tentative.test(v)){maybe=true;continue}
      if(negated.test(v))continue
      if(commits(v,clauses[i+1]??'')){
        explicit=true
        if(resume.test(v))maybe=false
      }else if(!candidate&&possibleChoice(v))candidate=v
      action ||= realAction
      completed ||= reportedFact.test(v)
      durable ||= milestone.test(v)||asksForNote(v)
    }
  }
  // Opt-outs have already been resolved. These gates prevent a speculative
  // or attributed request from being resubmitted under another category.
  if(maybe)return {code:'TENTATIVE'}
  if(!explicit&&!action&&!completed){
    if(asked)return {code:'QUESTION'}
    if(reported)return {code:'REPORTED'}
    if(!durable&&!candidate)return {code:'NO_TASK'}
  }
  return {explicit,durable:explicit||durable,candidate:!explicit&&!asked&&!reported?candidate:''}
}

export function analyze(input){
  const text=userText(input)
  const result={query:'',readOnly:true,durable:false,explicit:false,code:null}
  const block=code=>({...result,code})
  if(!text)return block('MISSING_INPUT')
  if(input.length>64000)return block('INPUT_LIMIT')
  const clean=text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu,'')
  if(sensitive(clean))return block('SENSITIVE_INPUT')
  const compact=norm(clean)
  if(compact.length<2||chatter.test(compact))return block('NO_TASK')
  result.query=text.slice(0,1500)
  const restriction=limit(clean,compact)
  if(restriction)return block(restriction)
  const outcome=classify(clean)
  return outcome.code?block(outcome.code):{...result,...outcome,readOnly:false}
}

// Semantic inference is optional. Only an eligible first-person commitment
// can be promoted. A question or hard restriction never enters this path.
export async function infer(info){
  if(info.readOnly||!info.candidate)return info
  const picked=await semanticChoice(info.candidate)
  if(picked)return {...info,explicit:true,durable:true,semantic:true}
  return {...info,durable:false,choiceIssue:picked===null?'SEMANTIC_UNAVAILABLE':'CHOICE_UNRESOLVED'}
}
