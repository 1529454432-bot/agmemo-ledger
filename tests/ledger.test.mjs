import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,sample,client,append} from './helpers.mjs'
import {randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {versions,versionDetail} from '../lib/ledger.mjs'
import {record} from '../lib/record.mjs'
import {databaseFile} from '../lib/store.mjs'
import {readNotes} from '../lib/notes.mjs'

const ledger=p=>path.join(path.dirname(databaseFile(p)),'organize.sqlite')
test('new commits are reversible across sessions, previews and duplicates create no history',async t=>{
  const {a,b,run}=fixture(t)
  const file=path.join(a.root,'memory','decisions.md'),original=fs.readFileSync(file)
  const {send,apply}=await client(t,a)
  assert.equal(record(a,sample).status,'preview')
  assert.equal(fs.existsSync(ledger(a)),false)
  assert.equal(append(a).status,'saved')
  assert.equal(record(a,sample).status,'duplicate')
  const {versions}=await send()
  assert.equal(versions?.length,1)
  assert.equal(versions[0].actor,'codex')
  assert.equal(versions[0].op,'append')
  assert.equal(JSON.parse(run('cli',['history','list']))[0].id,versions[0].id)
  const undo={op:'undo',id:versions[0].id}
  assert.ok((await send(undo)).preview.includes(sample.title))
  assert.equal(readNotes(a).length,6)
  await assert.rejects((await client(t,b)).send(undo))
  await apply(undo)
  assert.deepEqual(fs.readFileSync(file),original)
  const next=await send()
  assert.equal(next.versions.length,2)
  await apply({op:'undo',id:next.versions[0].id})
  assert.equal(readNotes(a).length,6)
  assert.ok(!JSON.stringify(await send()).includes(a.root))
})
test('editor changes and deletes preserve evidence, stale undo cannot discard a later edit',async t=>{
  const {a}=fixture(t),{send,apply}=await client(t,a)
  const note=readNotes(a).find(x=>x.kind==='progress')
  const file=path.join(a.root,note.file)
  const before=fs.readFileSync(file)
  await apply({op:'edit',id:note.id,title:'新的进展',body:'【已验证】已检查蓝色地图。\n\n来源见[示例](../README.md)。'})
  const edited=await send()
  assert.equal(edited.versions?.length,1)
  const undo={op:'undo',id:edited.versions[0].id}
  const plan=await send(undo)
  await apply({op:'delete',id:edited.notes.find(x=>x.kind==='progress').id})
  await assert.rejects(send({...undo,confirm:plan.confirm}))
  assert.equal(readNotes(a).length,4)
  await apply({op:'undo',id:(await send()).versions[0].id})
  await apply(undo)
  assert.deepEqual(fs.readFileSync(file),before)
  const {confirm}=await send({op:'purgeHistory'})
  assert.ok(confirm)
  assert.equal((await send()).versions.length,4)
  await send({op:'purgeHistory',confirm})
  assert.deepEqual((await send()).versions,[])
  assert.deepEqual(fs.readFileSync(file),before)
})
test('undo of an older append preserves unrelated later sections and blocks stale previews',async t=>{
  const {a}=fixture(t),{send,apply}=await client(t,a)
  append(a)
  const saved=(await send()).versions
  assert.ok(saved?.length)
  const undo={op:'undo',id:saved[0].id},plan=await send(undo)
  append(a,{...sample,title:'地图离线存储',summary:'城市道路矢量数据采用分区方式另存到磁盘。'})
  await assert.rejects(send({...undo,confirm:plan.confirm}))
  await apply(undo)
  assert.deepEqual(readNotes(a).filter(x=>x.kind==='decisions').map(x=>x.title),['护甲与零件','地图离线存储'])
})
test('a copied revision database cannot leak history or permit a write into another project',async t=>{
  const {a,b}=fixture(t)
  append(a)
  assert.ok(fs.existsSync(ledger(a)))
  fs.mkdirSync(path.dirname(ledger(b)),{recursive:true})
  fs.copyFileSync(ledger(a),ledger(b))
  const {send}=await client(t,b)
  const state=await send()
  assert.doesNotMatch(JSON.stringify(state),/并行计时校验|相邻节拍/)
  assert.throws(()=>append(b),/项目/)
  assert.equal(readNotes(b).length,5)
})
test('a version retains a compact patch without duplicating unrelated history and supports exact CRLF rollback',async t=>{
  const {a}=fixture(t),file=path.join(a.root,'memory','decisions.md')
  const body=fs.readFileSync(file,'utf8')+'\n'+randomBytes(50000).toString('hex').match(/.{1,60}/g).join('\n')+'\n'
  fs.writeFileSync(file,body.replaceAll('\n','\r\n'))
  const original=fs.readFileSync(file)
  const result=append(a)
  assert.ok(fs.statSync(ledger(a)).size<60000)
  assert.ok(versionDetail(a,result.version).added[0].includes(sample.title))
  await (await client(t,a)).apply({op:'undo',id:result.version})
  assert.deepEqual(fs.readFileSync(file),original)
})
test('pending receipts recover after an interrupted rename and corrupted versions fail closed',t=>{
  const {a}=fixture(t),file=path.join(a.root,'memory','decisions.md')
  const original=fs.readFileSync(file)
  const {version}=append(a)
  const db=new DatabaseSync(ledger(a))
  try{
    db.exec('UPDATE revisions SET done=0')
    assert.equal(versions(a).length,1)
    db.exec("UPDATE revisions SET delta=zeroblob(20)")
    assert.throws(()=>versionDetail(a,version))
    fs.writeFileSync(file,original)
    db.exec('UPDATE revisions SET done=0')
    assert.equal(versions(a).length,0)
  }finally{db.close()}
})
test('appends preserve unrelated mixed line endings and the original UTF-8 marker',async t=>{
  const {a}=fixture(t),file=path.join(a.root,'memory','decisions.md')
  const old='\ufeff'+fs.readFileSync(file,'utf8')+'\n前一行\r\n后一行\n'
  fs.writeFileSync(file,old)
  const result=append(a)
  assert.ok(fs.readFileSync(file,'utf8').startsWith(old))
  await (await client(t,a)).apply({op:'undo',id:result.version})
  assert.equal(fs.readFileSync(file,'utf8'),old)
})
