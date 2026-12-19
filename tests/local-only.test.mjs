import test from 'node:test'
import assert from 'node:assert/strict'
import {client,fixture,sample} from './helpers.mjs'
import {pair,result,rootCause} from './batch-client.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {record,undo} from '../lib/record.mjs'
import {localMark,readNotes,restrictedNote} from '../lib/notes.mjs'
import {context,search} from '../lib/search.mjs'
import {graph,handoff,relation} from '../lib/knowledge.mjs'
import {noteKey} from '../lib/ledger.mjs'
import {screenProject} from '../lib/global-screen.mjs'

function saveRestricted(p){
  const entry={...sample,target:'progress'}
  const scope={privacy:{noShare:true}}
  const {confirm,reviewRequired}=record(p,entry,'codex',scope)
  assert.equal(record(p,{...entry,confirm,...reviewRequired?{review:'checked'}:{}},'codex',scope).status,'saved')
  const row=readNotes(p).find(x=>x.title===entry.title)
  assert.ok(restrictedNote(row))
  return row
}
test('a full editor rewrite retains the project boundary in the preview, save and history',async t=>{
  const {a}=fixture(t),original=saveRestricted(a)
  const {send,apply}=await client(t,a)
  const title='并行节拍核验结论'
  const request={op:'edit',id:original.id,title,body:'【已验证】两次同步操作只触发一轮核验。\n\n来源见[用例](../README.md)。'}
  const preview=await send(request)
  assert.ok(preview.preview.includes(localMark))
  const edit=await send({...request,confirm:preview.confirm})
  const row=(await send()).notes.find(x=>x.title===title)
  assert.ok(restrictedNote(row))
  assert.equal(row.body.split(localMark).length,2)
  const kept=await send({...request,id:row.id,title:'再次核验',body:row.body})
  assert.equal(kept.preview.split(localMark).length,2)
  assert.equal(screenProject(a).find(x=>x.line===row.line&&x.ref===row.file)?.code,'PRIVATE')
  assert.ok(!context(a).hits.some(x=>x.id===row.id))
  assert.ok(!handoff(a).markdown.includes(title))
  const query={query:title,mode:'keyword'}
  assert.ok((await search(a,query)).hits.some(x=>x.id===row.id))
  for(const scope of [{automatic:true},{client:true}])
    assert.ok(!(await search(a,{...query,...scope})).hits.some(x=>x.id===row.id))
  const removed=await apply({op:'delete',id:row.id})
  await apply({op:'undo',id:removed.version})
  assert.ok(restrictedNote(readNotes(a).find(x=>x.id===row.id)))
  await apply({op:'undo',id:edit.version})
  assert.ok(restrictedNote(readNotes(a).find(x=>x.id===original.id)))
})
test('organizer graph and relationships exclude local notes without hiding their neighbours',t=>{
  const {a}=fixture(t),row=saveRestricted(a)
  const view=graph(a)
  assert.ok(!view.nodes.some(x=>x.noteId===row.id))
  assert.ok(view.nodes.some(x=>x.kind==='progress'))
  assert.throws(()=>relation(a,{action:'relate',src:noteKey(a,row),dst:view.nodes[0].id,relation:'related'}))
  const duplicate=record(a,{...sample,target:'progress',title:'相邻操作记录'},'codex')
  assert.equal(duplicate.status,'duplicate')
  assert.equal(duplicate.existing.title,undefined)
})
test('rolling back an edit cannot remove a newly applied project boundary',async t=>{
  const {a}=fixture(t),{apply}=await client(t,a)
  const {id,title,body}=readNotes(a).find(x=>x.kind==='decisions')
  const edit=await apply({op:'edit',id,title,body:body+localMark})
  assert.throws(()=>undo(a,edit.version),/仅限本项目/u)
  assert.ok(restrictedNote(readNotes(a).find(x=>x.title===title)))
})
for(const actor of ['codex','antigravity'])test(actor+' manual recovery honours the original turn after a new task',t=>{
  const f=pair(t,actor)
  f.start('请检查网格热场并核对表格。原文不写入仓库。')
  assert.equal(f.call({candidates:[result]}).items[0].status,'ready')
  f.stop()
  const first=writebackStatus(f.a).recent[0]
  assert.equal(first.items[0].review.origin,'missing')
  const request={action:'record',id:first.items[0].id,entry:result}
  const plan=writeback(f.a,request)
  assert.ok(plan.preview.includes(localMark))
  f.start('请排查表格异常。')
  assert.equal(f.call({candidates:[rootCause]}).items[0].status,'ready')
  f.stop()
  const rows=writebackStatus(f.a).recent
  assert.equal(rows.find(r=>r.id===first.id).localOnly,true)
  const other=rows.find(r=>r.id!==first.id)
  assert.ok(!writeback(f.a,{action:'record',id:other.items[0].id,entry:rootCause}).preview.includes(localMark))
  assert.equal(writeback(f.a,request,plan.confirm).status,'saved')
  const row=readNotes(f.a).find(x=>x.title===result.title)
  assert.ok(restrictedNote(row))
  assert.ok(!handoff(f.a).markdown.includes(result.title))
  assert.equal(screenProject(f.a).find(x=>x.line===row.line&&x.ref===row.file)?.code,'PRIVATE')
})
