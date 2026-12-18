import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pair,result,rootCause} from './batch-client.mjs'
import {cacheAction,recall} from '../lib/recent.mjs'
import {projectWriteback} from '../lib/setup.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {registered} from '../lib/ledger.mjs'
import {readNotes} from '../lib/notes.mjs'
import {databaseFile} from '../lib/store.mjs'

const setRules=(p,v)=>projectWriteback(p,v,projectWriteback(p,v).confirm)
const status=p=>writebackStatus(registered(p))
const pendingItems=p=>status(p).recent.flatMap(r=>r.closed?r.items:[]).filter(i=>i.status==='review')
const dbPath=(p,name)=>path.join(path.dirname(databaseFile(p)),name)
const hasBytes=(file,text)=>fs.existsSync(file)&&fs.readFileSync(file).includes(text)
function finding(a,target,name,title,summary){
  const ref=name+'.md'
  fs.writeFileSync(path.join(a.root,ref),summary)
  return {target,kind:'verified',title,summary,source:title+'样本',ref}
}
function checkOriginal(item,entry){
  assert.equal(item.review.origin,'original')
  assert.deepEqual(item.review.entry,entry)
  assert.match(item.review.confirm,/^[a-f0-9]{32}$/)
  assert.ok(typeof item.review.question==='string'&&item.review.question)
  assert.equal(item.review.problem,undefined)
}
function checkMissing(item){
  assert.equal(item.review.origin,'missing')
  assert.equal(item.review.entry,undefined)
  assert.equal(item.review.confirm,undefined)
  assert.ok(typeof item.review.question==='string'&&item.review.question)
}

for(const actor of ['codex','antigravity']){
  test(actor+' retains valid limit/reviewOnly findings in standard cache as one-click previews with strict isolation',t=>{
    const {a,b,start,call,save,stop}=pair(t,actor)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    setRules(a,{maxEntries:1})
    start()
    const batch=call({candidates:[result,rootCause]})
    assert.deepEqual(batch.items.map(x=>x.status),['ready','review'])
    assert.equal(batch.items[1].code,'TURN_LIMIT')
    assert.match(batch.items[1].reviewUrl,/^http:\/\/127\.0\.0\.1:\d+\/review#[a-f0-9]{48}:[a-f0-9-]{36}$/)
    assert.ok(batch.items[1].reviewLink.includes(batch.items[1].reviewUrl))
    save(result,batch.items[0].candidate)
    assert.equal(status(a).recent[0].items[1].review,undefined)
    stop()
    const row=status(a).recent.find(r=>r.closed&&r.items.length===2)
    assert.equal(row.items[0].review,undefined)
    const limitItem=row.items[1]
    assert.ok(batch.items[1].reviewUrl.endsWith(limitItem.id))
    checkOriginal(limitItem,rootCause)
    for(const text of [rootCause.title,rootCause.summary,rootCause.source])assert.equal(hasBytes(dbPath(a,'turns.sqlite'),text),false)
    assert.equal(recall(a,rootCause.title),'')
    assert.doesNotMatch(recall(a,'接着上次',{client:actor,sid:'other'}),/空白单元格|除零异常/)
    assert.doesNotMatch(recall(a,'图表误差',{client:actor,sid:'other'}),/空白单元格|除零异常/)
    assert.equal(status(b).pending,0)
    assert.equal(status(b).recent.length,0)
    assert.equal(recall(b,rootCause.title),'')
    fs.writeFileSync(path.join(b.root,rootCause.ref),rootCause.summary)
    const req={action:'record',id:limitItem.id,entry:limitItem.review.entry}
    assert.throws(()=>writeback(b,req,limitItem.review.confirm))
    assert.throws(()=>writeback(b,{action:'dismiss',id:limitItem.id}))
    const saved=writeback(a,req,limitItem.review.confirm)
    assert.equal(saved.status,'saved')
    assert.ok(saved.version)
    assert.throws(()=>writeback(a,req,limitItem.review.confirm))
    assert.equal(readNotes(a).filter(n=>n.title===rootCause.title).length,1)
    assert.equal(readNotes(b).some(n=>n.title===rootCause.title),false)
    assert.equal(status(a).pending,0)

    const drift=finding(a,'progress','drift','恒温零点漂移','通过恒温箱实测采样，确认传感零点漂移保持在两格以内。')
    setRules(a,{maxEntries:0,reviewOnly:['progress']})
    start(undefined,'s2')
    assert.equal(call({candidates:[drift]}).items[0].code,'RULE_FILTERED')
    stop()
    const [ruleItem]=pendingItems(a)
    checkOriginal(ruleItem,drift)
    const ruleReq={action:'record',id:ruleItem.id,entry:ruleItem.review.entry}
    assert.equal(writeback(a,ruleReq,ruleItem.review.confirm).status,'saved')
    assert.throws(()=>writeback(a,ruleReq,ruleItem.review.confirm))
    assert.equal(readNotes(a).filter(n=>n.title===drift.title).length,1)
  })

  test(actor+' rejects stale edited entry or modified evidence on confirm, while dismissal still works',t=>{
    const {a,start,call,stop}=pair(t,actor)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    setRules(a,{reviewOnly:['mistakes']})
    start()
    assert.equal(call({candidates:[rootCause]}).items[0].code,'RULE_FILTERED')
    stop()
    const [item]=pendingItems(a),beforeCount=readNotes(a).length
    checkOriginal(item,rootCause)
    assert.throws(()=>writeback(a,{action:'record',id:item.id,entry:{...item.review.entry,summary:rootCause.summary+'补充。'}},item.review.confirm))
    assert.throws(()=>writeback(a,{action:'record',id:item.id,entry:{...item.review.entry,title:'改写后的标题'}},item.review.confirm))
    fs.writeFileSync(path.join(a.root,rootCause.ref),rootCause.summary+'\n补充复验。')
    assert.throws(()=>writeback(a,{action:'record',id:item.id,entry:item.review.entry},item.review.confirm))
    assert.equal(readNotes(a).length,beforeCount)
    const dismiss={action:'dismiss',id:item.id},plan=writeback(a,dismiss)
    assert.equal(plan.status,'preview')
    assert.equal(writeback(a,dismiss,plan.confirm).status,'saved')
    assert.equal(status(a).pending,0)
    assert.equal(readNotes(a).length,beforeCount)
    assert.throws(()=>writeback(a,{action:'record',id:item.id,entry:item.review.entry},item.review.confirm))
  })

  test(actor+' never retains drafts in strict mode, before preflight consumption, or for personal contacts',t=>{
    const {a,start,before,after,call,stop}=pair(t,actor)
    setRules(a,{reviewOnly:['mistakes']})
    start()
    assert.equal(call({candidates:[rootCause]}).items[0].code,'RULE_FILTERED')
    stop()
    checkMissing(pendingItems(a)[0])
    assert.equal(fs.existsSync(dbPath(a,'recent.sqlite')),false)
    assert.equal(hasBytes(dbPath(a,'turns.sqlite'),rootCause.summary),false)

    cacheAction(a,'mode',{mode:'standard',apply:true})
    const unconsumed=finding(a,'mistakes','bounds','边界索引越界','复现边界索引越界异常，定位到步长归零分支。')
    start(undefined,'s2')
    assert.deepEqual(before({candidates:[unconsumed]},'deny1'),{})
    after({candidates:[unconsumed]},'deny1',{isError:true,content:[{type:'text',text:'Permission denied by user'}]})
    stop()
    start(undefined,'s3')
    assert.deepEqual(before({candidates:[unconsumed]},'drop1'),{})
    stop()
    for(const file of ['recent.sqlite','turns.sqlite'])for(const text of [unconsumed.title,unconsumed.summary])
      assert.equal(hasBytes(dbPath(a,file),text),false)

    const contact={...rootCause,title:'表格联系异常',summary:'复现空白单元格异常，联系人 alice@example.invalid 已核对。'}
    start(undefined,'s4')
    assert.equal(call({candidates:[contact]}).items[0].code,'PERSONAL_DATA')
    stop()
    checkMissing(pendingItems(a).find(i=>i.code==='PERSONAL_DATA'))
    for(const file of ['recent.sqlite','turns.sqlite'])for(const text of ['alice@example.invalid',contact.summary,contact.title])
      assert.equal(hasBytes(dbPath(a,file),text),false)
    assert.equal(recall(a,contact.title),'')
  })
}
