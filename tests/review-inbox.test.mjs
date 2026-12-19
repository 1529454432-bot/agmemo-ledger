import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pair,result,rootCause} from './batch-client.mjs'
import {append} from './helpers.mjs'
import {cacheAction,reviewData} from '../lib/recent.mjs'
import {readNotes} from '../lib/notes.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {call} from '../lib/protocol.mjs'
import {record,undo} from '../lib/record.mjs'
import {ledger,get,put,noteKey} from '../lib/ledger.mjs'
import {recentReports} from '../lib/turns.mjs'

function pending(t,actor,entries=[result],mode='standard'){
  const f=pair(t,actor)
  if(mode!=='strict')cacheAction(f.a,'mode',{mode,apply:true})
  f.start()
  const plan=f.call({candidates:entries})
  assert.ok(plan.items.every(x=>x.status==='ready'))
  f.stop()
  return f
}
const status=(p,cards=true)=>writebackStatus(p,Date.now(),{cards})
const compact=async(p,actor)=>JSON.parse(await call(p,'memory_status',{},actor,async(id='',where='review')=>where+'#'+id))
const count=(w,drafts,clues,covered)=>{
  assert.deepEqual(w.inbox,{drafts,clues,covered})
  assert.equal(w.pending,drafts+clues)
}

for(const actor of ['codex','antigravity']){
  test(actor+' covered originals move out of the inbox without editing a receipt or a note',async t=>{
    const {a,b}=pending(t,actor,[result,rootCause])
    count(status(a),2,0,0)
    const events=recentReports(a),drafts=reviewData(a).drafts
    const first=events[0].items[0].id
    const saved=append(a,result)
    const notes=readNotes(a)
    for(const cards of [true,false]){
      const w=status(a,cards)
      count(w,1,0,1)
      const [done,pending]=w.recent[0].items
      assert.equal(done.status,'review')
      assert.equal(done.inbox,'covered')
      assert.equal(pending.inbox,'drafts')
      assert.equal(w.insights.intervention.pending,1)
      if(cards){
        assert.deepEqual(done.review.entry,result)
        assert.equal(done.review.existing.title,result.title)
        assert.equal(done.review.confirm,undefined)
        assert.match(done.review.question,/无需/)
        assert.ok(pending.review.confirm)
      }else{
        assert.ok(!done.review&&!pending.review)
        assert.doesNotMatch(JSON.stringify(w.recent),/热场网格|空白单元格/)
      }
    }
    const info=await compact(a,actor)
    assert.equal(info.pendingReviews,1)
    assert.ok(info.reviewLink.includes(events[0].items[1].id))
    assert.doesNotMatch(JSON.stringify(info),/热场网格|空白单元格/)
    assert.deepEqual(recentReports(a),events)
    assert.deepEqual(reviewData(a).drafts,drafts)
    assert.deepEqual(readNotes(a),notes)
    assert.equal(writeback(a,{action:'evidence',id:first}).text,result.summary)
    count(status(b),0,0,0)
    const plan=undo(a,saved.version)
    undo(a,saved.version,plan.confirm)
    count(status(a),2,0,0)
    assert.ok(status(a).recent[0].items[0].review.confirm)
  })

  test(actor+' clues without a draft stay opt-in and addressable, never masquerade as approvals',async t=>{
    const {a}=pending(t,actor,[rootCause],'strict')
    const w=status(a)
    count(w,0,1,0)
    assert.equal(w.insights.intervention.clues,1)
    const [clue]=w.recent[0].items
    assert.equal(clue.inbox,'clues')
    assert.equal(clue.review.origin,'missing')
    const info=await compact(a,actor)
    assert.equal(info.pendingReviews,undefined)
    assert.equal(info.reviewLink,undefined)
    assert.equal(info.reviewClues,1)
    assert.ok(info.reviewClueLink.includes(clue.id))
    assert.doesNotMatch(JSON.stringify(info),/空白单元格|cell\.md/)
    const request={id:clue.id,action:'record',entry:rootCause}
    const plan=writeback(a,request)
    assert.equal(plan.status,'preview')
    assert.equal(writeback(a,request,plan.confirm).status,'saved')
    count(status(a),0,0,0)
    assert.equal(readNotes(a).filter(n=>n.title===rootCause.title).length,1)
  })
}

test('coverage needs the full original, unchanged source, baseline and current undisputed project evidence',t=>{
  const {a}=pending(t,'codex')
  const source=path.join(a.root,result.ref)
  append(a,result)
  count(status(a),0,0,1)
  const note=readNotes(a).find(n=>n.title===result.title)
  const current=noteKey(a,note)
  const patch=fn=>ledger(a,db=>{
    const queue=get(db,'queue')
    fn(queue.checks[current])
    put(db,'queue',queue)
  })
  patch(check=>check.concerns=['conflict'])
  count(status(a),1,0,0)
  patch(check=>check.concerns=[])
  count(status(a),0,0,1)
  fs.writeFileSync(source,result.summary+'\n复测另一组数据。')
  count(status(a),1,0,0)
  assert.match(status(a).recent[0].items[0].review.problem,/依据已变化/u)
  fs.writeFileSync(source,'保密')
  count(status(a),0,1,0)
  count(status(a,false),0,1,0)
  assert.equal(status(a).recent[0].items[0].review.entry,undefined)
  fs.writeFileSync(source,result.summary)
  count(status(a),0,0,1)
  patch(check=>delete check.base)
  count(status(a),1,0,0)
})

test('one settlement may cover another identical draft, while an explicit review can still dismiss a clue',t=>{
  const {a,start,call,stop}=pending(t,'codex')
  start(undefined,'second')
  call({candidates:[result]})
  stop()
  const w=status(a)
  count(w,2,0,0)
  const [first,second]=w.recent.flatMap(r=>r.items)
  const request={action:'record',id:first.id,entry:first.review.entry}
  assert.equal(writeback(a,request,first.review.confirm).status,'saved')
  const after=status(a)
  count(after,0,0,1)
  assert.equal(after.insights.intervention.pending,0)
  assert.equal(after.insights.intervention.handled,1)
  assert.equal(readNotes(a).filter(n=>n.title===result.title).length,1)
  assert.throws(()=>writeback(a,{...request,id:second.id},second.review.confirm))
  assert.equal(readNotes(a).filter(n=>n.title===result.title).length,1)
  cacheAction(a,'clear',{apply:true})
  count(status(a),0,1,0)
  const action={action:'dismiss',id:second.id}
  assert.equal(writeback(a,action,writeback(a,action).confirm).status,'saved')
  count(status(a),0,0,0)
})

test('a limitation, a near match, a different source or a restricted original never removes a review',t=>{
  for(const change of ['extra','near','source','private','other']){
    const {a}=pending(t,'codex')
    const entry={...result}
    if(change==='extra')entry.claims=[{kind:'limitation',text:'只核对室温条件。'}]
    if(change==='near')entry.summary=entry.summary.replace('三','五')
    if(change==='other')entry.target='mistakes'
    if(change==='source'){
      entry.ref='other-grid.md'
      fs.writeFileSync(path.join(a.root,entry.ref),entry.summary)
    }
    if(change==='private'){
      entry.title='受限算例私有标题'
      const scope={privacy:{noShare:true}}
      const plan=record(a,entry,'codex',scope)
      assert.equal(record(a,{...entry,confirm:plan.confirm},'codex',scope).status,'saved')
    }else append(a,entry)
    const w=status(a)
    count(w,1,0,0)
    if(change==='private')assert.doesNotMatch(JSON.stringify(w),/受限算例私有标题/)
    const req={action:'dismiss',id:w.recent[0].items[0].id}
    assert.equal(writeback(a,req,writeback(a,req).confirm).status,'saved')
    count(status(a),0,0,0)
  }
})
