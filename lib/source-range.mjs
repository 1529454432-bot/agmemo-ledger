import {requireThat,sensitive} from './base.mjs'
import {clean} from './claims.mjs'

// A fragment is data only in the reference field. No fragment ever reaches
// the filesystem, and the normal free-text sanitizer still rejects '#'.
export function sourceSpec(value){
  const ref=typeof value==='string'?value.trim():''
  const m=/^([^#\r\n]+)(?:#L([1-9]\d{0,6})(?:-L([1-9]\d{0,6}))?)?$/u.exec(ref)
  requireThat(m&&ref.length<=220&&!/[\r\n]/u.test(value)&&clean(m[1],1,220)===m[1],'请提供项目内相对路径和有效行号')
  if(!m[2])return {ref,file:m[1]}
  const first=Number(m[2]),last=Number(m[3]??m[2])
  requireThat(first<=last&&last-first<200,'引用须为连续的一至二百行')
  return {ref,file:m[1],first,last}
}

// These are complete test expressions, never a filename, prefix, variable
// name or substring of a secret. The URL fragment is fetched at runtime;
// its value is absent from the source. Mask only the header key, so a
// sensitive value elsewhere in the expression still vetoes the excerpt.
const auth=/((?:^|[{,])[ \t]*)(?:[Aa]uthorization|"[Aa]uthorization"|'[Aa]uthorization')(?=[ \t]*:[ \t]*(?:(["'])\2|(["'])Bearer \3[ \t]*\+[ \t]*[a-zA-Z_$][\w$]*\.hash\.slice\(1(?:[ \t]*,[ \t]*-1)?\))[ \t]*[,}])/gmu
const fixture=/(?:^token=(?:(["'])synthetic\1|synthetic)$|(["'])token=synthetic\2(?=[ \t]*[,})\];]))/gmu
// The third tilde followed by a literal backslash-n looks like a home
// directory. Decode just the separators in a paired, single-line example.
// Keep the example contents in both the ordinary and joined-line scans.
const fence=/(["'])[^"'\\\r\n]{0,256}\\n~~~\\n[^"'\\\r\n]{1,1024}\\n~~~\1/gu
function hasSecrets(body){
  if(/token=(?:(["'])synthetic\1|synthetic)[ \t]*\r?\n\s*[+./\\\x60[(]/u.test(body))return true
  const checked=sensitive(body)?body.replace(auth,'$1_').replace(fixture,'_')
    .replace(fence,literal=>literal.replaceAll('\\n','\n')):body
  // Retain a complete scan across line breaks and escaped continuations.
  return sensitive(checked)||sensitive(checked.replace(/\\?\r?\n[ \t]*/gu,''))
}

const contrast=/(?:未|无法|不(?:成立|一致|通过|可|能|支持|符|适用|满足|正确|再|是|足|存在|达|代表)|并非|失败|反例|有误|无效|失效|错误结论|禁止|撤销|推翻|误判|作废|否定|待定|没有|尚需|仍需|暂不|并不)|\b(?:no|not|never|failed|fails?|failure|invalid|unverified|disproved|false|pending|cannot|\w+n['’]t|contradicted|retracted|inconclusive)\b/iu
const continuation=/(?:但|然而|不过|仅限|仅供|假设|例外|更正|修正为|前提|前述|上述|计划|仍待|待复|待核|暂定|除非|如果|实际上|可能|尚待|仅为)|\b(?:however|but|except|unless|hypothetical|correction|actually|provisional|assum(?:ing|ption)|maybe|possibly)\b/iu
export function qualifier(text){
  const s=text.normalize('NFKC')
  if(contrast.test(s))return 'negative'
  if(continuation.test(s))return 'conditional'
  return ''
}
function context(lines,from,step){
  const adjacent=[]
  for(let i=from;i>=0&&i<lines.length&&adjacent.length<3;i+=step){
    if(lines[i].trim())adjacent.push(lines[i])
  }
  return adjacent
}

// An explicit handling label belongs to the document. A line reference
// cannot drop the label by selecting a different page or paragraph.
const label=/^[ \t#>*_\-【[(]*(?:(?:密级|classification)[ \t]*:[ \t]*)?(?:绝密|机密|秘密|(?:严格)?保密|内部资料|仅[供限]内部(?:使用|传阅)?|(?:strictly[ \t]+)?confidential|internal[ \t]+use[ \t]+only)(?=$|[ \t】\])_*:;,。.!，、—-])/imu
const declaration=/^[ \t#>*_-]*(?:(?:本|该)(?:报告|数据|资料|文件|文档|材料)(?:含有|包含|含|为|属于|涉及)(?:保密|涉密|机密|私密)|this[ \t]+(?:report|file|document|material)[ \t]+(?:is|contains)[ \t]+(?:strictly[ \t]+)?confidential\b)/imu

// Context is a veto, never an additional source for a match. Consider
// neighbouring lines even across a blank paragraph separator.
// Diagnostic weights describe where exposure occurs. They cannot clear
// a veto or override a handling label. Return no text or matching bytes.
export function sourceRisk(kind){
  const detail={
    protected:'文件有保密标记或包含不可安全解析的字符。',
    direct:'引用内容或紧邻行命中敏感检查，文件仍有无法排除的风险。',
    document:'选段外仍有未排除的敏感信息，行号不能解除整份保护。',
    adjacent:'引用范围或紧邻行直接包含敏感表达式。',
    complete:'整份引用包含敏感表达式。',
    isolated:'仅在选段外识别到完整、不含静态值的示例。'
  }
  if(typeof kind!=='string'||!Object.hasOwn(detail,kind))return
  const exposed=['adjacent','complete','direct'].includes(kind)
  const unclassified=['document','direct'].includes(kind)
  const score=kind==='protected'?100:Math.min(100,20+40*exposed+60*unclassified)
  return {score,reason:detail[kind]}
}
export function selection(body,{first,last},audit){
  const veto=kind=>{
    if(audit)audit(kind)
    return {code:'SENSITIVE_RECORD'}
  }
  const normalized=body.normalize('NFKC').replace(/\p{Cf}/gu,'')
  if(label.test(normalized)||declaration.test(normalized))return veto('protected')
  if(!first)return sensitive(body)?veto(hasSecrets(body)?'direct':'complete'):{text:body}
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029]|\r(?!\n)/u.test(body))return veto('protected')
  const lines=body.split(/\r?\n/u)
  if(lines.at(-1)==='')lines.pop()
  const adjacent=sensitive(lines.slice(Math.max(0,first-2),last+1).join('\n'))
  if(hasSecrets(body))return veto(adjacent?'direct':'document')
  const text=lines.slice(first-1,last).join('\n')
  if(last>lines.length||text.length>16000||!text.trim())return {code:'INVALID_REFERENCE'}
  if(adjacent)return veto('adjacent')
  if(audit&&sensitive(body))audit('isolated')
  const before=context(lines,first-2,-1),after=context(lines,last,1)
  if([...before,...after].some(qualifier)||/[不非无]\s*$/u.test(before[0]??'')||
     /^\s*[不非无](?:\s|[，。])/u.test(after[0]??'')||
     /[，、：,]\s*$/u.test(text))return {code:'SOURCE_UNRELATED'}
  return {text}
}
