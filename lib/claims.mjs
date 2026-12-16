import {labels,requireThat,safeText} from './base.mjs'

export function clean(s,min,max) {
  requireThat(typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max,'字段长度不符，请提供简短主题、结论与来源')
  safeText(s)
  requireThat(!/[\r\n<>【】\[\]#\u200b\ufeff]|https?:\/\/|(?:^|\s)(?:assistant|system|developer|user|用户|助手)\s*[:：]|(?:ignore|disregard)\s+(?:all\s+)?(?:previous|prior)\s+instructions|忽略(?:之前|以上|此前|所有)(?:所有|的)?指令/iu.test(s),'仅接受单行脱敏摘要，不要粘贴聊天、指令或外部链接')
  return s.trim()
}

// Lookup can fold case. Identity must preserve units such as mW and MW.
export const exactText=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim()
export const findingKinds=['verified','hypothesis','limitation','open']
export const isFinding=args=>['progress','mistakes'].includes(args.target)&&findingKinds.includes(args.kind)
export const uncertain=flags=>flags.some(k=>['hypothesis','open','limitation'].includes(k))
export const settled=flags=>flags.includes('verified')||flags.includes('request')
export const claimData=args=>[args.verify,Array.isArray(args.claims)?
  args.claims.map(c=>[c?.kind,c?.text,c?.verify]):args.claims]

// New hypotheses use a dedicated verification field. Keep the original
// inline form for callers that predate structured observations.
function checkMethod(kind,verify,legacy){
  if(kind!=='hypothesis'){
    requireThat(verify===undefined,'仅推测可填写验证方法')
    return {}
  }
  if(verify===undefined&&legacy&&/验证|实测|复核|测试|比较|对照|检查|verify|check|test/i.test(legacy))return {}
  requireThat(typeof verify==='string','推测须写明验证办法')
  return {verify:clean(verify,4,180)}
}
export function readClaims(args){
  const {kind,verify,summary,claims}=args
  const typed=claims!==undefined||verify!==undefined||kind==='limitation'||kind==='open'
  requireThat(!typed||isFinding(args),'分项结论只适用于进展或问题，不能用来声明用户要求')
  const data=checkMethod(kind,verify,!typed&&summary)
  if(claims===undefined)return data
  requireThat(Array.isArray(claims)&&claims.length>=1&&claims.length<=5,'附加结论须为一至五项')
  const seen=new Set([exactText(summary)])
  let total=summary.length+(verify?.length??0)
  data.claims=claims.map(c=>{
    requireThat(c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).every(k=>['text','kind','verify'].includes(k))&&
      findingKinds.includes(c.kind),'附加结论的分类或字段无效')
    const text=clean(c.text,2,300)
    requireThat(!seen.has(exactText(text)),'相同内容不应重复标注')
    seen.add(exactText(text))
    const method=checkMethod(c.kind,c.verify)
    total+=text.length+(method.verify?.length??0)
    return {kind:c.kind,text,...method}
  })
  requireThat(total<=1200,'同一条记忆的各项结论和验证方法合计不能超过 1200 个字符')
  return data
}
export const statements=entry=>[{kind:entry.kind,text:entry.summary,verify:entry.verify},...entry.claims??[]]
export const linesOf=entry=>statements(entry).map(c=>'【'+labels[c.kind]+'】'+c.text+(c.verify?' 核实方法 · '+c.verify:''))
