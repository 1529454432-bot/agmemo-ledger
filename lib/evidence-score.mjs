import {hash} from './base.mjs'
import {safeMatch} from './similarity.mjs'

// A category change never supplies authority. Snapshot the other controls
// before the first attempt, including the project and local vocabulary.
export const findingScope=p=>hash(JSON.stringify([p.id,p.root,p.shareIdentity,p.writeback,p.admission,p.synonyms]))
export function safeScores(row){
  const value=safeValue(row.value),relevance=safeRelevance(row.relevance),match=safeMatch(row.match)
  return {...value?{value}:{},...relevance?{relevance}:{},...match?{match}:{}}
}
// Bounded offline alignment. Concept coverage is not proof that code ran.
// Only a single coherent test with affirmative assertions may bridge a
// vocabulary gap. It always requires a separate execution check.
const concepts=[
  ['update',/更新|升级|修订/u,/\b(?:updat\w*|revis\w*|upgrad\w*|edit\w*)\b/u],
  ['guide',/指南|技能|手册/u,/\b(?:guide|skill)s?\b/u],
  ['rollback',/回滚|回退/u,/\b(?:rollback|revert\w*|restore\w*)\b/u],
  ['exclude',/排除|例外/u,/\bexclu\w*\b/u],
  ['disabled',/停用|关闭|禁用/u,/\b(?:off|disabl\w*|denied)\b/u],
  ['inherit',/继承|新接入|后接入/u,/\b(?:inherit\w*|add|new|fresh)\b/u],
  ['scope',/范围|权限|授权范围/u,/\b(?:scope|permission\w*|access)\b/u],
  ['recommend',/推荐/u,/\brecommend\w*\b/u],
  ['calls',/调用/u,/\b(?:calls?|invocations?|invoked)\b/u],
  ['strict',/严格模式/u,/\bstrict\b/u],
  ['queue',/队列|列表|待复核项|待审核项/u,/\b(?:queue|list|items?|pending)\b/u],
  ['remove',/移除|清空|清除|删除/u,/\b(?:remove\w*|clear\w*|delet\w*|empty)\b|\[\s*\]/u],
  ['export',/导出/u,/\bexport\w*\b/u],
  ['import',/导入/u,/\bimport\w*\b/u],
  ['row',/原始行|行顺序|行数|行序|数据行/u,/\brows?\b/u],
  ['columns',/列名|表头|列顺序|列数|字段名/u,/\b(?:columns?|headers?|fields?)\b/u],
  ['order',/顺序|排序|行序/u,/\b(?:order\w*|sort\w*)\b/u],
  ['cache',/缓存/u,/\bcache\w*\b/u],
  ['retry',/重试/u,/\b(?:retries|retry|attempts?)\b/u],
  ['timeout',/超时/u,/\btimeout\w*\b/u],
  ['request',/请求/u,/\brequests?\b/u],
  ['connection',/连接/u,/\bconnect\w*\b/u],
  ['voltage',/电压/u,/\bvoltage\b/u],
  ['current',/电流/u,/\bcurrent\b/u],
  ['power',/功率/u,/\bpower\b/u],
  ['temperature',/温度/u,/\btemperature\b/u],
  ['error',/误差|偏差/u,/\b(?:error|deviation|tolerance)\b/u],
  ['sample',/采样|样本/u,/\bsampl\w*\b/u],
  ['simulation',/仿真|模拟实验/u,/\bsimulat\w*\b/u],
  ['version',/版本/u,/\bversions?\b/u],
  ['history',/历史/u,/\bhistory\b/u],
  ['encryption',/加密/u,/\bencrypt\w*\b/u],
  ['date',/日期/u,/\bdates?\b/u],
  ['precision',/精度/u,/\b(?:precision|accuracy)\b/u],
  ['user',/用户/u,/\busers?\b/u],
  ['file',/文件/u,/\bfiles?\b/u]
]
const opener=/^(?:\s*(?:test|it)\s*\(\s*['"][^\n]+(?:=>|function\b)[^\n]*\{|\s*(?:async )?def test_\w+\([^)]*\):)\s*$/mu
const assertions=[
  /^assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*(.+)\s*,\s*([^,]+?)\s*\);?$/u,
  /^assert\s+(.+?)\s*==\s*([^=]+)$/u,
  /^expect\((.+)\)\.to(?:Equal|Be|StrictEqual)\(([^,]+)\);?$/u
]
function equality(line){
  for(const re of assertions){
    const pair=re.exec(line.trim())
    if(!pair)continue
    const [,lhs,rhs]=pair
    let depth=0
    for(const char of lhs){
      if(char==='(')depth++
      if(char===')'&&--depth<0||char===','&&!depth)return
    }
    if(depth)return
    if(lhs.replaceAll(' ','')===rhs.replaceAll(' ','')||/[!;]|=>|(?:to)?reverse|\.sort\(|\bnot\b/iu.test(lhs+rhs))return
    return {line,lhs,rhs}
  }
}
// A fragment may be inside a live test. Look back only for a veto or
// enclosing declaration, never add keys or assertion text to the excerpt.
export function inTest(body,first,selected){
  if(selected.length>16000)return false
  const before=first>1?body.split(/\r?\n/u,first-1).slice(-200):[]
  const lines=[...before,...selected.split(/\r?\n/u)]
  const start=lines.findLastIndex(s=>/^\s*(?:(?:test|it)[.(]|(?:async )?def test_)/u.test(s))
  if(start<0||!opener.test(lines[start]))return false
  const parent=lines.slice(Math.max(0,start-2),start+1).join('\n')
  if(omitted.test(parent)||/\b(?:skip|todo|xfail)\b/iu.test(parent))return false
  if(start<before.length&&before.slice(start+1).some(x=>/^(\}\)|def |class )/u.test(x)))return false
  return !/^\s*\}\);?\s*\n\s*\S/mu.test(selected.trimEnd())
}
const omitted=/^\s*(?:\/\/|#|\/?\*|\*\/)|\b(?:test|it|describe)\.(?:skip|todo|only)\b|(?:^|\s)(?:skip|todo)\s*[:=(]|@pytest\.mark\.(?:skip|xfail)/mu
const words=s=>s.replace(/([a-z])([A-Z])/gu,'$1 $2').replaceAll('_',' ').toLowerCase()
const list=s=>concepts.filter(([,zh])=>zh.test(s))
const retained=/保留|保持|维持|不变|继承/u
// Do not infer a negative outcome by translating individual identifiers.
// This bridge recognizes affirmative observations only.
const uncertain=/假设|可能|计划|预计|待验证|猜测|待确认|拟采用|取消|解禁|解除|启用|恢复权限|开放|所有项目|任意项目|全(?:部|局)|绕过|逆序|反转|颠倒|拒绝|丢失|忽略|丢弃|舍弃|覆盖|失去|重置|跳过|遗失|遗漏|放弃|[不未无非没]|失败|错误|失效|作废|撤销|否定|\b(?:no|not|never|except|failed|false)\b/iu
const amount=/[+−-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:[ \t]*(?:[pnumμkKMG]?(?:W|V|A|F|Hz|Ω|m|g|s|Pa|J|N)|%|°C)(?![a-zA-Z]))?/gu
const quantities=s=>[...s.normalize('NFKC').matchAll(amount)].map(x=>x[0].replace(/[ \t]/gu,''))
function bridge(project,claim,source){
  if(!/\p{Script=Han}/u.test(claim)||source.length>16000||uncertain.test(claim)||omitted.test(source)||
    (source.match(/^\s*(?:(?:test|it)\s*\(|def test_)/gmu)??[]).length>1||
    /\/\*|\x60|'''|"""/u.test(source))return
  const lines=source.split(/\r?\n/u)
  const pairs=lines.map(equality).filter(Boolean)
  const checks=pairs.map(x=>x.line)
  if(!checks.length)return
  const code=words(source),observed=words(checks.join('\n'))
  if(/\b(?:fails?|failed|disabled test|skipped|never|wrong|contradict\w*|unexpected)\b/u.test(code))return
  const pieces=claim.split(/[，,；;。！\n]+/u).filter(s=>s.trim())
  let anchors=0,covered=0
  const seen=new Set()
  for(const part of pieces){
    const terms=list(part)
    for(const [i,group] of (project?.synonyms??[]).entries()){
      if(!group.some(alias=>/\p{Script=Han}/u.test(alias)&&part.includes(alias)))continue
      const names=group.filter(s=>/^[a-zA-Z][a-zA-Z0-9]{1,31}$/u.test(s))
      if(names.length)terms.push(['alias'+i,null,new RegExp('\\b(?:'+names.join('|').toLowerCase()+')\\b','u')])
    }
    if(!terms.length||terms.some(([, ,en])=>!en.test(code)))return
    const relevant=checks.filter(line=>terms.some(([, ,en])=>en.test(words(line))))
    if(!relevant.length)return
    const ids=new Set(terms.map(([key])=>key))
    for(const [key,,en] of terms){
      if(seen.has(key))continue
      seen.add(key)
      anchors++
      if(en.test(observed))covered++
    }
    // Explicit direction and cardinality may not be inferred from a title.
    const values=quantities(part)
    if(values.length){
      if(values.length!==1)return
      const bound=pairs.filter(x=>terms.some(([, ,en])=>en.test(words(x.lhs))))
      if(bound.length!==1)return
      const expected=bound[0].rhs.replace(/^['"]|['"]$/gu,'').replace(/[ \t]/gu,'')
      if(expected!==values[0])return
    }
    if(ids.has('remove')&&!relevant.some(s=>/\[\s*\]|\.length\s*[,=]+\s*0\b|\bempty\b/iu.test(s)))return
    if(ids.has('disabled')&&!checks.some(s=>/\b(?:access|enabled|active|permission)\b.*(?:\[\s*\]|\bfalse\b|\b0\b)/iu.test(s)))return
    if(ids.has('exclude')&&(!retained.test(part)||!relevant.some(s=>/exclu\w*.*(?:[1-9]\d*|true|\.id\b)/iu.test(s))))return
    if(ids.has('rollback')&&!relevant.some(s=>/rollback|revert|restore/iu.test(s)))return
    if(ids.has('inherit')&&!relevant.some(s=>/add\(|new[A-Z]|inherit/iu.test(s)))return
    if(ids.has('calls')){
      const count=/(?:调用|执行)(?:了)?(?:共|总计)?\s*([零一二三四五六七八九\d])\s*次/u.exec(part)
      if(!count)return
      const n=Number.isNaN(Number(count[1]))?'零一二三四五六七八九'.indexOf(count[1]):Number(count[1])
      const counters=pairs.filter(x=>/\b(?:calls?|invocations?)$/u.test(words(x.lhs)))
      if(counters.length!==1||counters[0].rhs!==String(n))return
      const variable=counters[0].lhs
      if(ids.has('recommend')&&!/recommend/iu.test(variable)&&
          !(variable==='calls'&&lines.some(s=>/recommend.*\bcalls\s*\+\+/iu.test(s))))return
    }else if(/[零一二三四五六七八九十百千万]+(?:次|条|行|列|个|倍|秒|分|伏|安)/u.test(part))return
    if(/增加|增大|升高|高于|大于|超过|减小|下降|低于|小于|降低/u.test(part))return
    for(const [key,,en] of terms){
      if(['row','columns','voltage','temperature','current','power','sample','precision','error','date','timeout','retry'].includes(key)){
        const hits=relevant.filter(line=>en.test(words(line)))
        if(!hits.length||retained.test(part)&&hits.some(s=>/\[\s*\]|\b(?:false|null|undefined|reverse|sort|length|count)\b/u.test(s)))return
      }
    }
  }
  if(anchors<2||covered<2||covered/anchors<0.5)return
  return Math.min(95,50+Math.round(30*covered/anchors)+Math.min(15,checks.length*5))
}

const labels={
  exact:'选定依据中包含完整结论。',
  terms:'关键词和结果与所选依据相符。',
  calculation:'数值与算式相符，需核对推导。',
  assertions:'跨语言概念和测试断言相符，仍需核对实际执行结果。',
  weak:'关键结论与依据的对应关系不足。',
  mismatch:'数字、单位、方向或限定条件未对齐。'
}
export function safeRelevance(r){
  if(!r||!Number.isInteger(r.score)||r.score<0||r.score>100||typeof r.kind!=='string'||!Object.hasOwn(labels,r.kind))return
  const [min,max]=({exact:[100,100],terms:[70,95],calculation:[85,85],assertions:[70,95],weak:[0,55],mismatch:[0,0]})[r.kind]
  if(r.score<min||r.score>max)return
  return {score:r.score,kind:r.kind,reason:labels[r.kind]}
}
export function alignment(p,text,source,{hits,total,minimum,exact,calculation,mismatch,allowBridge}){
  if(mismatch)return safeRelevance({kind:'mismatch',score:0})
  if(exact)return safeRelevance({kind:'exact',score:100})
  if(calculation)return safeRelevance({kind:'calculation',score:85})
  const ratio=total?hits/total:0
  if(hits>=minimum)return safeRelevance({kind:'terms',score:70+Math.round(25*ratio)})
  const score=allowBridge&&bridge(p,text,source)
  return safeRelevance(score?{kind:'assertions',score}:{kind:'weak',score:Math.round(55*ratio)})
}

// Four inspectable dimensions. Scores can narrow the automatic preview
// path but cannot open a restricted turn or approve a personal preference.
export function valueScore({relevance,risks,verified,transfer}){
  const proof=Math.round((relevance?.score??0)*0.4)
  const verification=!verified||risks.includes('UNCERTAINTY')?0:
    (risks.includes('METHOD_UNCLEAR')?0:15)+(risks.includes('RESULT_UNCLEAR')?0:15)
  const novelty=15 // Updated by prepare() after checking existing notes.
  const reuse=transfer?15:0
  return safeValue({proof,verification,novelty,reuse})
}
export function safeValue(item){
  if(!item)return
  const {proof,verification,novelty,reuse}=item
  if(![proof,verification,novelty,reuse].every((v,i)=>Number.isInteger(v)&&v>=0&&v<=[40,30,15,15][i]))return
  return {score:proof+verification+novelty+reuse,proof,verification,novelty,reuse,
    reason:'依据 '+proof+'/40 · 验证 '+verification+'/30 · 新增信息 '+novelty+'/15 · 复用 '+reuse+'/15'}
}
