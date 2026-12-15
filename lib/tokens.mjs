import {norm} from './base.mjs'
const stop=new Set('觉得 能不能 能不 有没有 有没 有点 我想 想要 好像 可能 现在 这个 那个 怎么 什么 一点 一下 还是 是否 我们 我觉 的话 有些 可以 进行 如何 最近 哪里 需要 为什么 为什 能否 刚才 问题 起来 的时 时候 的话 感觉 希望 但是 一直 然后 应该 有什 没有 给我 帮我 这次 之前 比较 这么 这样 不知 还有 时候 发现 目前 需要 关于 不要 还有 就是 还是 时候 这个 这次 已经'.split(' '))
for(const term of ['第一','第二','第三','不能','接着','我想','有了','想要','用户','帮忙','可以','应该','以后','大概'])stop.add(term)
const segmenter=new Intl.Segmenter('zh',{granularity:'word'})
function contentWords(s){
  return [...segmenter.segment(s.normalize('NFKC').toLowerCase())]
    .filter(x=>x.isWordLike && x.segment.length>=2&&!stop.has(x.segment))
    .map(x=>x.segment)
}
export function tokens(s) {
  const result=[]
  for(const [word] of s.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|[a-z0-9]+/gu)){
    if(/^[a-z0-9]/.test(word)){if(word.length>1 && word.length<=48)result.push(word); continue}
    const chars=Array.from(word)
    for(let i=0;i+1<chars.length;i++) {
      const pair=chars[i]+chars[i+1]
      if(!stop.has(pair))result.push(pair)
    }
  }
  return result
}
export function aliases(p,query) {
  const q=norm(query)
  return p.synonyms.filter(group=>group.some(word=>/^[a-z0-9]+$/i.test(word)
    ? query.normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g)?.includes(word) : q.includes(word)))
}
export function queryPlan(project,input) {
  const groups=aliases(project,input)
  const raw=[...new Set(tokens(input))].slice(0,64)
  const expanded=[...new Set(groups.flatMap(group=>group.flatMap(tokens)))].filter(t=>!raw.includes(t)).slice(0,48)
  return {raw,expanded,groups,exact:norm(input),words:contentWords(input).slice(0,48)}
}
