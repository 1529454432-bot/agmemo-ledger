import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {readNotes} from '../lib/notes.mjs'
import {cacheAction,beginRecent,endRecent} from '../lib/recent.mjs'
import {sources} from '../scripts/package.mjs'

async function open(t){
  const f=fixture(t)
  const {manage}=await import('../lib/manager.mjs')
  const srv=await manage(f.a)
  t.after(()=>srv.close())
  const link=new URL(srv.url)
  const headers={Authorization:'Bearer '+link.hash.slice(1),Origin:link.origin,'Content-Type':'application/json'}
  const api=(data,override={})=>fetch(link.origin+(data?'/api/action':'/api/state'),{
    method:data?'POST':'GET',headers:{...headers,...override},body:data?JSON.stringify(data):undefined})
  async function json(data){
    const res=await api(data)
    const payload=await res.json()
    assert.equal(res.status,200,payload.error)
    return payload
  }
  return {...f,link,api,json}
}
test('the public bundle includes the local manager and its offline assets',()=>{
  const files=sources()
  for(const name of ['lib/manager.mjs','ui/index.html','ui/app.js','ui/style.css'])assert.ok(files.has(name),name)
})
test('organizer assets stay local and are served from a single project and the hub',async t=>{
  const {link,dir}=await open(t)
  const {hub}=await import('../lib/manager.mjs')
  const shared=await hub(dir)
  t.after(shared.close)
  assert.match(await (await fetch(link.origin)).text(),/整理与回顾/)
  for(const name of ['organize.js','organize.css','knowledge.js','writeback.js','writeback.css','research.js','research.css']){
    const expected=sources().get('ui/'+name)
    assert.ok(expected)
    for(const origin of [link.origin,new URL(shared.url).origin]){
      const response=await fetch(origin+'/'+name)
      assert.equal(response.status,200)
      assert.ok((await response.text()).replaceAll('\r\n','\n')===expected)
    }
  }
})
test('built-in demo is isolated, editable and cleans up its private example on close',async t=>{
  const {demo}=await import('../lib/demo-manager.mjs')
  const sample=await demo()
  t.after(sample.close)
  const link=new URL(sample.url)
  const response=await fetch(link.origin+'/api/state',{headers:{Authorization:'Bearer '+link.hash.slice(1)}})
  const data=await response.json()
  assert.equal(data.project,'atlas')
  assert.ok(data.notes.length>=5)
  assert.ok(data.versions.length&&data.organize.drafts.length)
  assert.ok(data.organize.graph.edges.length>=2)
  assert.ok(data.writeback.pending)
  assert.ok(data.writeback.recent.some(x=>x.items.some(i=>i.version===data.versions[0].id)))
  assert.ok(data.recent.some(x=>x.layer==='stage'))
  assert.ok(data.recent.some(x=>x.layer==='short'))
  sample.close()
  await sample.closed
  assert.ok(!fs.existsSync(sample.folder))
})
test('local manager requires the launch token, protects mutations and never serves a project path',async t=>{
  const {link,api,a,json,b}=await open(t)
  assert.equal(link.hostname,'127.0.0.1')
  assert.ok(link.hash.length>=40)
  const html=await fetch(link.origin)
  assert.equal(html.status,200)
  assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.ok(!(await html.text()).includes(link.hash.slice(1)))
  assert.equal((await fetch(link.origin+'/memory/project.md')).status,404)
  assert.equal((await api(null,{Authorization:''})).status,403)
  assert.equal((await api({op:'clear'},{Origin:'null'})).status,403)
  assert.equal((await api({op:'clear'},{Origin:'https://example.invalid'})).status,403)
  assert.equal((await api({op:'reveal'})).status,400)
  assert.equal((await api({op:'clear',project:b.id})).status,400)
  const state=await json()
  assert.equal(state.project,a.id)
  assert.equal(state.notes.length,5)
  assert.doesNotMatch(JSON.stringify(state),/更换网格|AgentMemory 夹具|SESSION_SENTINEL/)
  assert.equal((await api({op:'delete',id:readNotes(b)[0].id})).status,400)
  assert.equal(readNotes(b).length,5)
})
test('edit a section through a preview, reject stale confirmations, preserve date marker and handle last deletion',async t=>{
  const {a,api,json,run}=await open(t)
  const original=(await json()).notes.find(x=>x.kind==='progress')
  const file=path.join(a.root,original.file)
  const before=fs.readFileSync(file,'utf8')
  const edit={op:'edit',id:original.id,title:'离线地图准备',body:'【已验证】矢量切片清单已生成。\n\n来源见[示例](../README.md)。'}
  const plan=await json(edit)
  assert.ok(plan.confirm&&plan.preview.includes('矢量切片'))
  assert.equal(fs.readFileSync(file,'utf8'),before)
  for(const body of ['无来源','【已验证】来源 [越界](../../README.md)','【已验证】来源 token=FAKE_NOT_LOGGED',edit.body+'\n## 2026-10-02 · 追加\n【已验证】来源测试']){
    assert.equal((await api({...edit,body})).status,400)
  }
  assert.equal((await api({...edit,title:'变动',confirm:plan.confirm})).status,400)
  fs.appendFileSync(file,'\n')
  assert.equal((await api({...edit,confirm:plan.confirm})).status,400)
  const second=await json(edit)
  assert.equal((await json({...edit,confirm:second.confirm})).status,'saved')
  assert.match(run('cli',['search','矢量切片']),/离线地图准备/)
  assert.match(fs.readFileSync(file,'utf8'),/最近整理 2000-01-01/)
  const del={op:'delete',id:readNotes(a).find(x=>x.kind==='progress').id}
  const draft=await json(del)
  assert.ok(draft.confirm)
  assert.equal(readNotes(a).length,5)
  await json({...del,confirm:draft.confirm})
  assert.equal(readNotes(a).length,4)
  assert.match(fs.readFileSync(file,'utf8'),/最近整理 2000-01-01/)
  assert.equal(JSON.parse(run('cli',['check'])).index.notes,4)
})
test('cache actions are two-step, invalidated by new turns and never change permanent notes',async t=>{
  const {a,json,api}=await open(t)
  const notes=readNotes(a)
  const apply=async obj=>json({...obj,confirm:(await json(obj)).confirm})
  await apply({op:'mode',mode:'standard'})
  const add=turn=>{
    beginRecent(a,'codex','test',turn,'如何规划步行路线？')
    endRecent(a,'codex','test',turn,'有待实测。')
  }
  add('1')
  const clear=await json({op:'clear'})
  assert.equal((await json()).recent.length,1)
  add('2')
  assert.equal((await api({op:'clear',confirm:clear.confirm})).status,400)
  assert.equal(cacheAction(a,'status').short,2)
  await apply({op:'compact'})
  const stage=(await json()).recent.find(x=>x.layer==='stage')
  assert.equal(stage.count,2)
  await apply({op:'forget',id:stage.id})
  assert.equal(cacheAction(a,'status').stage,0)
  await apply({op:'clear'})
  assert.equal((await json()).recent.length,0)
  assert.deepEqual(readNotes(a),notes)
})

test('the project menu returns to the selected project after managing it',t=>{
  const {run}=fixture(t)
  const out=run('browse',[],'1\n/manage\n\n/check\n/q\n')
  assert.match(out,/127\.0\.0\.1/)
  assert.match(out,/5 条记录/)
})

test('retention settings use a single reviewed change with the cache mode and reject stale or altered plans',async t=>{
  const {json,a,api}=await open(t)
  const first=await json()
  assert.deepEqual(first.cache.retention,{shortDays:7,stageDays:14})
  const config={op:'mode',mode:'standard',shortDays:'9',stageDays:'28'}
  const preview=await json(config)
  assert.equal((await json()).cache.mode,'strict')
  assert.match(preview.preview,/9 天/)
  assert.match(preview.preview,/28 天/)
  assert.equal((await api({...config,stageDays:'22',confirm:preview.confirm})).status,400)
  await json({...config,confirm:preview.confirm})
  const now=Date.now()-3*86400000
  beginRecent(a,'codex','s','a','我决定采用橙色地图。',now)
  endRecent(a,'codex','s','a','待验证。',now)
  const patch={op:'retention',shortDays:'2'}
  const plan=await json(patch)
  assert.match(plan.preview,/1 条短期/)
  assert.doesNotMatch(plan.preview,/缓存原文/)
  assert.equal((await json()).recent.length,2)
  for(const invalid of [{op:'retention'},{...patch,stageDays:'0'},{op:'clear',shortDays:'3'},{...patch,mode:'strict'}]){
    assert.equal((await api(invalid)).status,400)
  }
  cacheAction(a,'retention',{stageDays:30,apply:true})
  assert.equal((await api({...patch,confirm:plan.confirm})).status,400)
  const updated=await json(patch)
  await json({...patch,confirm:updated.confirm})
  const after=await json()
  assert.equal(after.cache.mode,'standard')
  assert.deepEqual(after.cache.retention,{shortDays:2,stageDays:30})
  assert.equal(after.recent.length,1)
  assert.equal(after.recent[0].expires,now+30*86400000)
  assert.deepEqual(after.notes,first.notes)
})
test('manager previews category changes, rejects stale or cross-project approval and leaves cache alone',async t=>{
  const {api,json,run}=await open(t)
  const before=await json()
  assert.equal(before.category,'general')
  const request={op:'category',category:'research'}
  const preview=await json(request)
  assert.equal(preview.status,'preview')
  assert.match(preview.preview,/研究/)
  assert.equal((await json()).category,'general')
  assert.equal((await api({...request,project:'bravo',confirm:preview.confirm})).status,400)
  assert.equal((await api({...request,confirm:'bad'})).status,400)
  assert.equal((await api({op:'category',category:'other'})).status,400)
  const apply={...request,confirm:preview.confirm}
  assert.equal((await json(apply)).status,'saved')
  assert.equal((await api(apply)).status,400)
  const after=await json()
  assert.equal(after.category,'research')
  assert.deepEqual(after.notes,before.notes)
  assert.equal(after.cache.mode,before.cache.mode)
  assert.equal(JSON.parse(run('cli',['category','status','-p','bravo'])).category,'general')
})
