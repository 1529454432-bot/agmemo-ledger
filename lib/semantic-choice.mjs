// Closed-set contrast for indirect Chinese choices. These are fictional,
// independent exemplars. Only their vectors are cached in this process.
import {dot,getEncoder} from './embed.mjs'
const positive=[
  "两套设计里我选第二版。",
  "最终决定就是方案甲。",
  "就照这套来，定稿吧。",
  "请执行最后一版，不再更改。",
  "咱们最后采用第一种方案。",
  "这套是最后的选择，请落实。",
  "我投票给后者，按它执行。",
  "方案 B 已经拍板。"
]
const negative=[
  "哪一个方案比较好？",
  "再比较一下第二版的优缺点。",
  "第一版还在考虑之中。",
  "这两套只是供参考的备选方案。",
  "文档里提到了方案甲。",
  "先试一试方案乙的效果。",
  "下一版会有什么变化？",
  "这个方案不行，先不定。",
  "列出这两个方案的区别。"
]
let corpus
async function encodeAll(encode){
  const out=[]
  for(const phrase of [...positive,...negative])out.push(await encode(phrase))
  return {yes:out.slice(0,positive.length),no:out.slice(positive.length)}
}
function nearestTwo(vector,examples){
  const hits=examples.map(x=>dot(vector,x)).sort((a,b)=>b-a)
  return (hits[0]+hits[1])/2
}
export function possibleChoice(clause){
  // Subject, definite alternative and a commitment gesture are independent
  // of similarity. A model alone cannot grant tool or workspace permissions.
  if(!clause||clause.length>96||!/我/u.test(clause)||
    !/(?:第[一二三四五六七八九十0-9]+(?:个|种|套|版|份|项|稿|组)|前者|后者|方案\s*[A-Za-z甲乙丙丁])/u.test(clause)||
    !/(?:我.{0,16}(?:投|站|支持|押|敲定|拍板|认准|相中)|我.{0,8}票(?:给|归|投)|拿到(?:了)?我.{0,6}票)/u.test(clause)||
    /[?？□]|他的|她的|别人|他让|她让|他们|大家|提议|据说|还没|暂时|上次|之前|试试|似乎|反对|否决|弃权|替人|备选|建议|假如|假设|暂定|考虑|保留意见|不是|不想|未|没|不|如果|可能|看好|测试/u.test(clause))return false
  return true
}
export async function semanticChoice(clause,p){
  if(!possibleChoice(clause))return false
  try {
    const encode=await getEncoder(undefined,p)
    corpus??=encodeAll(encode)
    const {yes,no}=await corpus
    // Clause splitting discards punctuation. Match the sentence form used by the examples.
    const v=await encode(clause+'。')
    const chosen=nearestTwo(v,yes)
    // Conservative thresholds calibrated for the bundled Chinese encoder.
    return chosen>=0.67&&chosen-nearestTwo(v,no)>=0.045
  }catch{
    corpus=undefined
    return null
  }
}
