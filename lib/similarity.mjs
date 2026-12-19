import {norm} from './base.mjs'
import {exactText} from './claims.mjs'
import {restrictedNote,stripLinks} from './notes.mjs'
import {tokens} from './tokens.mjs'

const reasons={
  exact:'已有相同分类、结论和核实方法，不重复追加。',
  near:'主题或正文相近，请核对是否重复并保留依据。',
  addition:'相关记录有新增内容、适用范围或证据分类变化，请核对后保留差异。',
  version:'相关记录的版本不同，请核对适用版本并保留历史。',
  conflict:'相关记录的结论方向、数值或单位可能不同，请对照依据复核。',
  distinct:'未发现需要合并的记录，可独立核对新结论。'
}
const threshold=65
export const noveltyPoints=match=>match.kind==='distinct'?15-Math.floor(match.score*15/threshold):0
// Stored explanations are untrusted. Accept only achievable kind/score
// combinations and never forward user text or extra fields from a receipt.
export function safeMatch(value){
  const {kind,score}=value??{}
  if(typeof kind!=='string'||!Object.hasOwn(reasons,kind)||!Number.isInteger(score)||score<0||score>100||
     (kind==='exact')!==(score===100)||(kind==='distinct')!==(score<threshold))return
  return {score,kind,reason:reasons[kind]}
}
const key=text=>norm(text).replace(/[\p{P}\p{S}]/gu,'')
const release=/(?<![a-z0-9])(?:(?:v(?:ersion)?|版本|release|ver\.?)\s*\d+(?:\.\d+){0,3}|\d+(?:\.\d+){2,3}|\d+(?:\.\d+){0,3}(?=版))(?:-(?:rc|beta|alpha)\d*)?/giu
const denial=/不(?:再|能|得|允许|可|应|要|建议|支持|会|使用|适用|启用|保存|通过|共享|开放|需要)|未(?:能|通过|启用|生效)|取消|禁用|禁止|拒绝|无效|失效|关闭|失败|无需|\b(?:not|never|disabled?|false|cannot|off|fail(?:ed)?|forbidden)\b/iu
const affirmative=/启用|开启|允许|通过|成功|支持|\b(?:enabled?|true|on|passed|allowed)\b/iu
const increase=/增加|上升|提高|升高|大于|高于|增长|\b(?:increases?|increased|above|higher)\b/iu
const decrease=/减少|下降|降低|减小|小于|低于|缩减|\b(?:decreases?|decreased|below|lower)\b/iu
const measure=/[+−-]?\d+(?:\.\d+)?(?:\s*[a-zA-ZμΩ°%℃]{1,7})?|[零〇一二两三四五六七八九十百千万]{1,16}(?=次|秒|分钟|小时|度|帧|赫兹|毫|微|条|个|倍|米|伏|瓦|安)/gu
function features(kind,title,lines){
  const facts=lines.map(exactText).filter(Boolean)
  const raw=facts.map(x=>x.replace(/^【[^】]+】/u,'')).join('\n')
  const text=raw.replace(release,'')
  const heading=title.replace(release,'')
  return {kind,facts,known:new Set(facts),label:facts[0]?.match(/^【[^】]+】/u)?.[0],
    heading:key(heading),main:key(raw.split('\n')[0]),body:key(raw),
    titles:new Set(tokens(heading)),words:new Set(tokens(text)),
    titleSign:denial.test(heading)?-1:affirmative.test(heading)?1:0,
    trend:Number(increase.test(text))-Number(decrease.test(text)),
    versions:[...(title+'\n'+raw).matchAll(release)].map(m=>m[0].toLowerCase()).join('|'),
    negative:denial.test(text),values:text.match(measure)?.join('|')??''}
}
export function noteFeatures(row){
  return features(row.kind,row.title,stripLinks(row.body).split(/\n+来源/u)[0].split(/\n+/u))
}
function dice(a,b){
  if(a.size<3||b.size<3)return 0
  let common=0
  for(const term of a)if(b.has(term))common++
  return 2*common/(a.size+b.size)
}

// Scores measure overlap, never truth. Only literal evidence identity gets
// 100. For everything else the strongest of text and title guides review.
export function compareNotes(a,b){
  const sameTitle=!!a.heading&&a.heading===b.heading
  const title=sameTitle?1:dice(a.titles,b.titles)
  const body=dice(a.words,b.words)
  const sameClaims=a.facts.length>0&&a.facts.every(line=>b.known.has(line))
  const version=a.versions!==b.versions
  const oppositeTitle=a.titleSign*b.titleSign<0
  if(sameClaims&&!version&&!oppositeTitle)return safeMatch({score:100,kind:'exact'})
  const contained=a.main.length>=8&&b.body.includes(a.main)||b.main.length>=8&&a.body.includes(b.main)
  // A very similar title on its own only warrants review in the same
  // notebook. A repeated statement can also occur in another notebook.
  const heading=a.kind===b.kind||sameTitle?title:0
  const score=Math.min(99,Math.round(Math.max(
    90*body+10*heading,65*heading+25*body,
    a.kind===b.kind&&title>=0.79?threshold:0,
    sameClaims?99:contained?88:0)))
  let kind='distinct'
  if(score>=threshold){
    const extra=a.facts[0]===b.facts[0]&&a.facts.length!==b.facts.length
    const changed=oppositeTitle||a.trend*b.trend<0||a.negative!==b.negative||a.values&&b.values&&a.values!==b.values
    if(version&&(a.versions&&b.versions||!changed))kind='version'
    else if(extra&&!oppositeTitle)kind='addition'
    else if(changed)kind='conflict'
    else if(a.label!==b.label||a.facts.length!==b.facts.length||(contained?a.main!==b.main:body<0.5))kind='addition'
    else kind='near'
  }
  return safeMatch({score,kind})
}

export function matchRecord(entry,lines,notes){
  const candidate=features(entry.target,entry.title,lines)
  let best={match:safeMatch({score:0,kind:'distinct'})}
  for(const row of notes){
    let match=compareNotes(candidate,noteFeatures(row))
    // Restricted rows can prevent re-adding the same material. Their
    // similarity and the nature of a disagreement are not client evidence.
    if(restrictedNote(row)){
      if(match.kind==='distinct')continue
      if(match.kind!=='exact')match=safeMatch({score:threshold,kind:'near'})
    }
    if(match.score>best.match.score||match.score===best.match.score&&best.row&&restrictedNote(best.row)&&!restrictedNote(row))
      best={match,...match.kind==='distinct'?{}:{row}}
  }
  return best
}
