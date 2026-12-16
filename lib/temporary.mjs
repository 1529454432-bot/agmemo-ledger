// Scan the complete turn before selecting a segment or removing a link.
// Paths are never evidence and redaction never relaxes the write policy.
import {sensitiveContent,safeText} from './base.mjs'
import {summaryRestriction} from './intent.mjs'

const privateText=/(?:密[码钥]|口令|身份证|证件号|手机号|电话号码|家庭住址|个人隐私|银行[卡账]|验证码|私钥|涉密|保密|账号|账户|用户拒绝|未获授权|取消任务)|\b(?:confidential|password|passphrase|private key|secret|api[ _-]?key|access token|do not retain|permission denied|cancelled|phone number|social security)\b/iu
const sample=/(?<![a-z0-9_])(?:N|n_samples|samples?|sample size|iterations?|steps?|seed|样本量|样本数|采样点数|采样次数|迭代次数|随机种子|网格数)\s*(?:[=:≈]|为|取)?\s*\d{7,10}(?![\d-])/giu
const precision=/(?:[=≈<>≤≥]|为|降至|降到|达到|增至)\s*[+−-]?\d{1,6}\.\d{7,14}(?![\d-])/gu
const pathRef=/(?:\[[^\]\n]{0,200}\]\(\s*(?:[A-Za-z]:[\\/]|\/|file:|\\\\)|(?:file:\/+|[a-z]:[\\/]|\\\\|(?<![\p{L}\d./])\/(?=[^/\s]+\/)))[^\n\r。，；！？,;|<>()\x60"'\]]*\)?/giu
const plainUrl=/https?:\/\/[^\s<>"'。，；！？)]+/giu

export function temporaryText(p,text,{answer=false}={}){
  if(typeof text!=='string'||!text.trim()||text.length>(answer?512*1024:64000))return null
  const clean=text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu,'')
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/u.test(clean)||
    sensitiveContent(clean)||privateText.test(clean)||/[a-z0-9+/_-]{43}=/iu.test(clean)||summaryRestriction(clean))return null
  // Preserve scientific sample counts only in bounded, labelled positions.
  // A date in a result directory is removed with the path. Keep checking
  // numbers outside directory components, even on the same line.
  const checked=clean.replace(pathRef,m=>m.replace(/[^\\/\s]+/gu,(part,i)=>
    /[\\/]/u.test(m[i+part.length]??'')?' ':part))
  const digits=p.category==='research'?checked.replace(precision,' ').replace(sample,' '):checked
  if(/(?:\d[\s-]*){7}/u.test(digits))return null
  const stripped=text.replace(plainUrl,' ').replace(pathRef,' ')
  try{safeText(stripped)}catch{return null}
  return stripped.trim()?stripped:null
}

export function segments(text){
  if(text.length<=1000)return [text]
  const parts=[text.slice(0,500),text.slice(-500)]
  if(text.length>2000)parts.push(text.slice((text.length>>1)-250,(text.length>>1)+250))
  return parts
}
