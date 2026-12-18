import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {databaseFile} from '../lib/store.mjs'
import {protocol} from '../lib/protocol.mjs'
import {fixture,client,append,init,req as rpcRequest} from './helpers.mjs'
import {pair,result,rootCause} from './batch-client.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {cacheAction,reviewTrial,reviewData} from '../lib/recent.mjs'
import {readNotes} from '../lib/notes.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {recoverReview} from '../lib/recover.mjs'

test('the chat entry can open only the bound local tab, never read or approve a note',async t=>{
  const {a,b,dir}=fixture(t)
  const launched=[]
  const launcher=await reviewLauncher(a,url=>launched.push(url))
  t.after(launcher.close)
  const id='11111111-1111-1111-1111-111111111111'
  const {origin,hash}=new URL(launcher.link(id))
  const [key]=hash.slice(1).split(':')
  const send=(route,extra={})=>fetch(origin+route,{method:'POST',headers:{origin,authorization:'Bearer '+key,
    'content-type':'application/json',...extra},body:JSON.stringify({id})})
  assert.equal((await fetch(origin+'/review')).status,200)
  assert.equal((await fetch(origin+'/api/state',{headers:{authorization:'Bearer '+key}})).status,403)
  assert.equal((await send('/api/action')).status,403)
  assert.equal((await send('/api/open',{origin:'https://example.invalid'})).status,403)
  assert.equal((await send('/api/open',{authorization:'Bearer invalid'})).status,403)
  assert.equal(launched.length,0)
  assert.throws(()=>launcher.link('other'))
  const opened=await send('/api/open')
  assert.deepEqual(await opened.json(),{opened:true})
  assert.equal(launched.length,1)
  const [manager,view,focus]=new URL(launched[0]).hash.slice(1).split(':')
  assert.deepEqual([view,focus],['review',id])
  assert.notEqual(key,manager)
  const state=()=>fetch(origin+'/api/state',{headers:{authorization:'Bearer '+manager}})
  assert.equal((await (await state()).json()).project,a.id)
  fs.writeFileSync(path.join(dir,'projects.local.json'),JSON.stringify({projects:{alpha:{root:b.root}}}))
  assert.equal((await state()).status,404)
})

test('one practice card per project, no real note and no other project affected',async t=>{
  const {a,b}=fixture(t)
  assert.throws(()=>reviewTrial(a,'start'))
  cacheAction(a,'mode',{mode:'standard',apply:true})
  const notes=readNotes(a)
  const id=reviewTrial(a,'start')
  assert.equal(reviewTrial(a,'start'),id)
  const {send}=await client(t,a)
  const info=(await send()).writeback
  assert.equal(info.pending,1)
  assert.equal(info.insights.turns,0)
  const dispatch=protocol(a,'codex',a.root)
  for(const input of init)await dispatch(input)
  const reply=await dispatch(rpcRequest(2,'tools/call',{name:'memory_status'}))
  const status=JSON.parse(reply.result.content[0].text)
  assert.equal(status.pendingReviews,1)
  assert.match(status.reviewLink,/\/review#/)
  assert.doesNotMatch(JSON.stringify(status),/常温|网格加密|confirm/)
  const {review}=info.recent[0].items[0]
  assert.equal(review.origin,'demo')
  assert.equal(writebackStatus(b).pending,0)
  const req={action:'record',entry:review.entry,id}
  assert.throws(()=>writeback(b,req,review.confirm))
  assert.throws(()=>writeback(a,{...req,entry:{...req.entry,title:'修改后的标题'}},review.confirm))
  const saved=await send({op:'writeback',request:JSON.stringify(req),confirm:review.confirm})
  assert.equal(saved.demo,true)
  assert.equal(writebackStatus(a).pending,0)
  assert.throws(()=>writeback(a,req,review.confirm))
  assert.deepEqual(readNotes(a),notes)
})

test('a single preview in encrypted mode keeps only a sealed review draft, removed on strict',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  const old=process.env.AGENT_MEMORY_CACHE_KEY
  t.after(()=>{if(old)process.env.AGENT_MEMORY_CACHE_KEY=old;else delete process.env.AGENT_MEMORY_CACHE_KEY})
  process.env.AGENT_MEMORY_CACHE_KEY=randomBytes(32).toString('base64')
  cacheAction(a,'mode',{mode:'encrypted',apply:true})
  start()
  assert.equal(call(result).status,'preview')
  stop()
  const pending=writebackStatus(a).recent[0].items[0]
  assert.equal(pending.review.origin,'original')
  assert.deepEqual(pending.review.entry,result)
  assert.equal(fs.readFileSync(path.join(path.dirname(databaseFile(a)),'recent.sqlite')).includes(result.summary),false)
  cacheAction(a,'mode',{mode:'strict',apply:true})
  assert.equal(reviewData(a).drafts.size,0)
  assert.equal(writebackStatus(a).recent[0].items[0].review.origin,'missing')
  assert.throws(()=>writeback(a,{action:'record',id:pending.id,entry:result},pending.review.confirm))
})

test('legacy reconstruction requires one matched, reported observation, never an invented source',()=>{
  const item={id:'one',status:'review',target:'progress',reason:'pending'}
  const row={status:'review',closed:true,topicId:'t',client:'codex',category:'research',items:[item]}
  const topic={id:'t',client:'codex',study:{status:'reported',findings:['误差为0.52%'],parameters:['h=0.05']}}
  const card=recoverReview(row,item,topic)
  assert.equal(card.origin,'recovered')
  assert.equal(card.entry.kind,'open')
  assert.equal(card.entry.ref,'')
  assert.match(card.entry.summary,/误差为0.52%/)
  assert.equal(card.confirm,undefined)
  const existing={title:'对照',body:'h=0.05，误差为0.52%。',kind:'progress'}
  assert.ok(recoverReview(row,item,topic,[existing]).existing)
  for(const patch of [{client:'antigravity'},{topicId:'else'},{refusal:'CLIENT_DENIED'},{items:[item,{...item,id:'two'}]}])
    assert.equal(recoverReview({...row,...patch},item,topic).origin,'missing')
  for(const study of [{status:'failed'},{findings:['a','b']},{findings:['待验证误差0.1%']},{findings:['lab@example.invalid 21']}])
    assert.equal(recoverReview(row,item,{...topic,study:{...topic.study,...study}}).origin,'missing')
})

test('evidence is scoped, duplicate shown side by side and pending approval expires with cache',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  cacheAction(a,'mode',{mode:'standard',apply:true})
  start()
  call({candidates:[result,rootCause]})
  stop()
  const item=writebackStatus(a).recent[0].items[0]
  const view={action:'evidence',id:item.id}
  assert.equal(writeback(a,view).text,result.summary)
  assert.throws(()=>writeback(a,{...view,ref:'README.md'}))
  const req={action:'record',id:item.id,entry:result}
  assert.ok(item.review.confirm)
  assert.equal(reviewData(a).drafts.size,2)
  cacheAction(a,'clear',{apply:true})
  assert.throws(()=>writeback(a,view))
  assert.throws(()=>writeback(a,req,item.review.confirm))
  start(undefined,'after-clear')
  call({candidates:[rootCause]})
  stop()
  append(a,rootCause)
  const current=writebackStatus(a).recent[0].items[0].review
  assert.equal(current.existing.title,rootCause.title)
  assert.equal(current.confirm,undefined)
  assert.equal(reviewData(a,Date.now()+8*86400000).drafts.size,0)
})
