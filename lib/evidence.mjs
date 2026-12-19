// A local relevance check, not a proof engine. Work on a bounded, plain UTF-8
// project source and expose only its fingerprint, never an excerpt or a path.
import fs from 'node:fs'
import path from 'node:path'
import {hash,trustedPath,requireThat,within} from './base.mjs'
import {tokens} from './tokens.mjs'
import {alignment,valueScore,inTest} from './evidence-score.mjs'
import {sourceSpec,selection,qualifier} from './source-range.mjs'

import {clean,isFinding,statements} from './claims.mjs'
export {clean,isFinding}
const reservedReference=/^(?:projects|library|node_modules|memory|runtime|data|dist|downloads|credentials|secrets?)(?:\/|$)|\.config\.|\.pem$|\.key$/iu
export function excludedReference(p,ref){
  if(typeof ref!=='string')return false
  let name=ref.trim().normalize('NFKC').replaceAll('\\','/').split('#')[0]
  if(path.isAbsolute(name)){
    if(!within(p.root,name))return true
    name=path.relative(p.root,name).replaceAll('\\','/')
  }
  return path.win32.isAbsolute(name)||name.split('/').some(x=>x==='..'||x.startsWith('.')&&x!=='.')||
    reservedReference.test(name.replace(/^(?:\.\/)+/u,''))
}
export const cleanReference=value=>sourceSpec(value).ref
function metadata(p,value,nonempty){
  const spec=sourceSpec(value),{file}=spec
  const parts=file.split('/')
  requireThat(parts.every(s=>/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(s)&&!s.endsWith('.')) &&
    !reservedReference.test(file.normalize('NFKC')),'来源必须是项目内的公开代码、说明或测试文件')
  const stat=fs.statSync(trustedPath(p.root,file),{bigint:true})
  requireThat(!nonempty||stat.size>0n,'来源文件为空')
  return {...spec,revision:[String(stat.size),String(stat.mtimeNs)]}
}
export function recordReference(p,value,{nonempty=false}={}) {
  const spec=metadata(p,value,nonempty)
  if(spec.first){
    const {code}=inspect(p,value,undefined,spec)
    requireThat(!code,code==='SENSITIVE_RECORD'?'疑似敏感字段，不能引用此依据':'请核对行号、选定文字及其上下文')
  }
  const {ref,file,revision}=spec
  return {ref,file,revision}
}
// "Reproduction failed" and "reproduced the failure" have opposite meanings.
export const failedAttempt=/(?:复现(?:操作)?|定位(?:问题|故障)?(?:原因|根因)?|查找(?:原因|根因))(?:尝试)?失败(?:[，。；！、,\s]|$)|(?:未|没能|没有|暂未|无法|未能)(?:成功|确定|再次|稳定)?(?:复现|定位|确认|查明|找到|查出)|\b(?:failed to (?:reproduce|locate|identify)|reproduction failed|could not reproduce)\b/iu

const generic=new Set(('复算 对照 结果 样例 测试 验证 方法 得到 证实 复现 通过 成功 失败 一致 复核 证明 推导 计算 发现 检查 定位 确认 问题 错误 运行 已经 实验 代码 '+
  'the this that from into result with and for tests test verified reproduced failed passed found check checked after before issue error').split(' '))
const numbers='零一二三四五六七八九'
function numeric(s){
  return s.replace(/[一二三四五六七八九]?十[一二三四五六七八九]?/gu,word=>{
    const [a,b]=word.split('十')
    return String((a?numbers.indexOf(a):1)*10+numbers.indexOf(b))
  })
}
// Ranged evidence must contain the cited values, including signs and units.
// Never case-fold measurements such as mW and MW when checking excerpts.
function measurements(text){
  return Array.from(text.normalize('NFKC').matchAll(
    /[+\-−]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:[ \t]*(?:[pnumμkKMG]?(?:W|V|A|F|Hz|Ω|m|g|s|Pa|J|N)|%|°C)(?![a-zA-Z]))?/gu),
    match=>match[0].replace(/[ \t]/g,''))
}
function related(p,summary,source,precise,allowBridge){
  const words=[...new Set(tokens(summary))].filter(x=>!generic.has(x)&&! /^\d+$/u.test(x))
  const text=source.normalize('NFKC').toLowerCase()
  const exact=text.includes(summary.normalize('NFKC').toLowerCase().trim())
  const values=measurements(summary)
  const present=new Set(measurements(source))
  const missing=values.some(value=>!present.has(value))
  const mismatch=qualifier(source)!==qualifier(summary)||missing
  const minimum=precise?Math.max(2,Math.ceil(words.length/2)):Math.max(2,Math.min(5,Math.ceil(words.length*0.16)))
  let hits=0
  for(const word of words){
    if(text.includes(word))hits++
    if(!precise&&hits>=minimum)break
  }
  let calculation=false
  // A numerical derivation may consist solely of symbols. Match both the
  // reported result and the mathematical form, not a stray page number.
  if(!precise&&/(?:复算|验算|等于|求得|推得|计算|公式|deriv|comput)/iu.test(summary)&&/[=≈≤≥]/u.test(text)){
    const values=numeric(summary.normalize('NFKC')).match(/\d+(?:\.\d+)?/gu)??[]
    calculation=values.some(v=>new RegExp('[=≈≤≥]\\s*'+v.replace('.','\\.')+'(?![\\d.])','u').test(text))
  }
  return alignment(p,summary,source,{exact,calculation,allowBridge:allowBridge&&!mismatch,
    mismatch:precise?mismatch:missing,total:words.length,hits,minimum})
}
// Rechecks need only the revision, never a stored copy of the evidence.
function inspect(p,value,inspectBody,spec,audit){
  try{
    spec??=metadata(p,value,true)
    const {ref,file,revision,first}=spec
    if(Number(revision[0])>1024*1024)return {code:'INVALID_REFERENCE'}
    const bytes=fs.readFileSync(trustedPath(p.root,file))
    const body=new TextDecoder('utf8',{fatal:true}).decode(bytes)
    if(!body.trim()||body.includes('\0')||bytes.length!==Number(revision[0]))return {code:'INVALID_REFERENCE'}
    const selected=selection(body,spec,audit)
    if(selected.code)return selected
    const extra=inspectBody?.(selected.text,!!first,()=>inTest(body,first,selected.text))
    const fingerprint=first?hash(JSON.stringify([hash(bytes),ref])):hash(bytes)
    return extra?.code?extra:{fingerprint,...extra}
  }catch{return {code:'INVALID_REFERENCE'}}
}
export const sourceHash=(p,file)=>inspect(p,file).fingerprint??null
// Only called for a manager-selected pending draft, never an arbitrary path.
export function evidencePreview(p,file){
  return inspect(p,file,body=>({text:body.slice(0,16000),truncated:body.length>16000}))
}
export function evidence(p,args,{allowWeak=false,audit}={}){
  return inspect(p,args.ref,(body,precise,hasTest)=>{
    const facts=statements(args).filter(c=>precise||c.kind==='verified')
    const bridge=isFinding(args)&&hasTest()
    const checks=(facts.length?facts:[{text:args.summary}]).map(c=>
      related(p,c.text,body,precise,c.kind==='verified'&&bridge))
    const relevance=checks.reduce((a,b)=>a.score<=b.score?a:b)
    const weak=relevance.score<70
    if(weak&&(precise||!allowWeak))return {code:'SOURCE_UNRELATED',relevance}
    return {weak,relevance,...checks.some(c=>c.kind==='assertions')?{crossLanguage:true}:{}}
  },undefined,audit)
}

const method=/(?:校对|订正|比对|审校|校订|复算|验算|推导|证明|反例|代入|枚举|构造|仿真|实验|实测|测得|复现|验证|检验|对照|复核|计算|求解|数值|推得|归纳|反证|测试)|\b(?:prov(?:ed|en)|deriv(?:ed|ation)|counterexample|simulation|tested|verified|reproduced|experiment|computed)\b/iu
const outcome=/(?:得到|得出|推得|求得|等于|大于|小于|一致|相符|不符|发现|成立|不成立|排除|证实|证伪|表明|显示|确认|通过|界限|上界|下界|收敛|存在|不存在|唯一|定位|反驳|误差为|误差小于|[=<>≤≥≠≈])|\b(?:found|equals?|shows?|confirmed|holds?|matches|yields?|obtained|converges|failed|passed|refutes?)\b/iu
const unresolved=/(?:可能|猜测|推测|尚未|未能|未完成|(?:未|没能?|没有|不能|无法|待)(?:充分|直接|完全)?(?:验证|证明|确认|核实|复现|复核|证实|确定|得出)|仍需|有待|暂定|建议|计划|拟采用|也许|如果|假如|[?？])|\b(?:maybe|might|unverified|not yet|pending|plan to|possibly|hypothetical|(?:cannot|could not|unable to|not) (?:verify|prove|confirm|replicate|reproduce|verified|proven))\b/iu

// These are reasons to check a candidate. None can grant permission,
// establish a fact, or veto a write based on wording alone.
export const riskLabels=Object.freeze({
  CROSS_LANGUAGE:'中文结论与英文测试断言相符。请核对测试确实运行、断言有效且结果通过，代码本身不证明执行成功。',
  CATEGORY_CHANGED:'本轮开始后项目类别发生变化。只复核当前项目的独立事实，不沿用旧权限或赋予新的权限。',
  QUESTION:'本轮从问题开始。请核对是否有超出一般解释的新成果。',
  NO_TASK:'本轮任务不明确。请核对新增成果与当前项目的关系。',
  UNCERTAINTY:'可能包含推测或未完成的尝试。请把已知结果与局限分开标注。',
  METHOD_UNCLEAR:'请核对使用的方法、条件及可复验的依据。',
  RESULT_UNCLEAR:'请核对具体观察，不能将计划或尝试当作已验证结果。',
  SOURCE_UNRELATED:'摘要与依据重合较少。请直接核对原文件，多语言内容也可能触发此提示。'
})
export function assess(p,args,intent){
  const {code,fingerprint,weak,relevance,crossLanguage}=evidence(p,args,{allowWeak:true})
  if(code)return {code}
  const risks=[]
  if(crossLanguage)risks.push('CROSS_LANGUAGE')
  if(intent==='QUESTION'||intent==='NO_TASK')risks.push(intent)
  const facts=statements(args).filter(c=>c.kind==='verified').map(c=>c.text)
  if(facts.some(s=>failedAttempt.test(s)||unresolved.test(s)))risks.push('UNCERTAINTY')
  if(facts.length&&!facts.some(s=>method.test(s)))risks.push('METHOD_UNCLEAR')
  if(facts.some(s=>!outcome.test(s)&&!(args.target==='mistakes'&&/(?:复现|触发|导致|抛出).{1,36}(?:故障|异常|失败|错误|崩溃|报错)/u.test(s))))risks.push('RESULT_UNCLEAR')
  if(weak)risks.push('SOURCE_UNRELATED')
  const verified=facts.length>0
  const transfer=facts.some(text=>/(?:复现|根因|回归|边界|反例|对照|条件|限制|误差|修复|回滚|验证|实测|仿真|reproduced|regression|boundary|compared|verified)/iu.test(text))
  const value=valueScore({risks,relevance,verified,transfer})
  return {fingerprint,risks,relevance,value}
}
export function advisory(codes=[]){
  if(!codes.length)return {}
  return {reviewRequired:true,risks:codes.map(code=>({code,message:riskLabels[code]})),
    reviewInstruction:'请核实本轮新成果、来源及适用范围。全部核实后，按原字段回传 confirm 和 review="checked"。证据不足时停止，保留待复核状态。'}
}
