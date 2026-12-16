import {sourceSummary} from './notes.mjs'
import {context,search,render} from './search.mjs'
import {record} from './record.mjs'
import {status} from './store.mjs'
import {requireThat} from './base.mjs'

export async function check(p,opts={}) {
  const sources=sourceSummary(p)
  const db=await status(p,{verifyModel:true,...opts})
  requireThat(db.notes===sources.active,'索引记录数与来源不一致')
  return {...sources,index:db}
}
export async function save(p,input,opts={}) {
  const result=record(p,input,opts.client,opts.scope)
  if(result.status==='saved') {
    try {
      const info=await status(p,opts)
      result.index=info.storage
      if(info.reason)result.warning=info.reason
    } catch { result.warning='原文已保存，索引待下次检查或重建' }
  }
  return result
}
export async function start(p,opts={}) {
  const current=context(p)
  const matched=opts.query?await search(p,{...opts,automatic:true}):null
  if(matched)matched.hits=matched.hits.filter(h=>!current.hits.some(r=>r.id===h.id))
  return {current,matched}
}
export function startText(results,budget=5200) {
  const {current,matched}=results
  if(!matched)return render(current,budget)
  const first=render(current,Math.floor(budget*0.57))
  return first+'\n\n'+render(matched,budget-first.length-2)
}
export async function stdinText(limit=16384) {
  const chunks=[]
  let bytes=0
  for await (const chunk of process.stdin) {
    bytes+=chunk.length
    requireThat(bytes<=limit,'输入过长')
    chunks.push(chunk)
  }
  return new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks))
}
