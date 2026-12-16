import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fixture} from './helpers.mjs'
import {sources} from '../scripts/package.mjs'
import {readNotes} from '../lib/notes.mjs'
import {cacheAction} from '../lib/recent.mjs'
import * as manager from '../lib/manager.mjs'

function client(server){
  const {origin,hash}=new URL(server.url)
  const headers={Authorization:'Bearer '+hash.slice(1),Origin:origin,'Content-Type':'application/json'}
  const request=(route,input,extra={})=>fetch(origin+route,{
    method:input?'POST':'GET',headers:{...headers,...extra},body:input?JSON.stringify(input):undefined})
  const json=async(route,input)=>{
    const r=await request(route,input)
    const value=await r.json()
    assert.equal(r.status,200,value.error)
    return value
  }
  return {request,json,list:async()=>(await json('/api/projects')).projects,headers,origin}
}
async function open(t){
  const f=fixture(t)
  const file=path.join(f.dir,'projects.local.json')
  const registry=JSON.parse(fs.readFileSync(file))
  const save=()=>fs.writeFileSync(file,JSON.stringify(registry))
  const server=await manager.hub(f.dir)
  t.after(()=>server.close())
  return {...f,...client(server),server,file,registry,save}
}
test('hub lists only registered metadata, leaves dormant projects alone and exposes no paths or content',async t=>{
  const {a,b,dir,request,list,registry,save}=await open(t)
  registry.projects.alpha.label='城市设计'
  registry.projects.bravo.label=b.root
  save()
  const html=await request('/')
  assert.match(await html.text(),/记忆中心/)
  assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal((await request('/api/projects',null,{Authorization:''})).status,403)
  assert.equal((await request('/api/projects',null,{Origin:'https://example.invalid'})).status,403)
  assert.equal((await request('/api/projects',{project:a.id})).status,404)
  const rows=await list()
  assert.equal(rows.length,2)
  assert.deepEqual(rows.map(x=>x.label),['城市设计','bravo'])
  for(const row of rows){
    assert.deepEqual(Object.keys(row).sort(),['id','label','route','status','updatedAt'])
    assert.equal(row.status,'ready')
    assert.match(row.route,/^\/project\/[a-f0-9]{32}$/)
    assert.ok(Number.isFinite(row.updatedAt))
  }
  assert.doesNotMatch(JSON.stringify(rows),/夹具|装备|恢复生命|游戏|造型|synonyms|projects.local/)
  assert.equal(fs.existsSync(path.join(dir,'data')),false)
  assert.match(await (await request(rows[0].route)).text(),/记忆列表/)
  assert.equal(fs.existsSync(path.join(dir,'data')),false)
})
test('project routes isolate notes, confirmations and cache settings, with no access from single-project links',async t=>{
  const {a,b,request,json,list,headers}=await open(t)
  const [left,right]=await list()
  const view=p=>p.route+'/api/state',edit=p=>p.route+'/api/action'
  const solo=await manager.manage(a)
  t.after(()=>solo.close())
  const single=client(solo)
  assert.equal((await single.request('/api/projects')).status,404)
  assert.equal((await single.request(view(left))).status,404)
  assert.equal((await request('/api/state')).status,404)
  assert.equal((await request('/api/action',{op:'clear'})).status,404)
  assert.equal((await request(view(left),null,{Authorization:single.headers.Authorization})).status,403)
  assert.equal((await single.request('/api/state',null,{Authorization:headers.Authorization})).status,403)
  assert.equal((await request('/project/alpha/api/state')).status,404)
  assert.equal((await request('/project/'+'f'.repeat(32)+'/api/state')).status,404)
  assert.equal((await request(view(left)+'?project=bravo')).status,404)
  assert.equal((await request(edit(left),{op:'clear'},{Origin:''})).status,403)
  assert.equal((await request(edit(left),{op:'clear',project:b.id})).status,400)
  const one=await json(view(left)),two=await json(view(right))
  assert.equal(one.project,a.id)
  assert.equal(two.project,b.id)
  assert.doesNotMatch(JSON.stringify(one),/更换网格/)
  assert.doesNotMatch(JSON.stringify(two),/恢复生命/)
  const op={op:'mode',mode:'standard',shortDays:'9'}
  const plan=await json(edit(left),op)
  assert.equal((await request(edit(right),{...op,confirm:plan.confirm})).status,400)
  await json(edit(left),{...op,confirm:plan.confirm})
  assert.equal(cacheAction(a,'status').retention.shortDays,9)
  assert.equal(cacheAction(b,'status').mode,'strict')
  const note=one.notes.find(r=>r.kind==='profile')
  const update={op:'edit',id:note.id,title:'已复核的出行习惯',body:note.body}
  const preview=await json(edit(left),update)
  assert.equal((await request(edit(right),{...update,confirm:preview.confirm})).status,400)
  await json(edit(left),{...update,confirm:preview.confirm})
  assert.ok(readNotes(a).some(n=>n.title===update.title))
  assert.deepEqual((await json(view(right))).notes,two.notes)
})
test('hub refresh detects additions, removal and project reassignment, even for open tabs',async t=>{
  const {b,registry,save,root,request,list,json}=await open(t)
  const [a,other]=await list()
  const before=readNotes(b)
  const op={op:'mode',mode:'standard'}
  const plan=await json(other.route+'/api/action',op)
  const folder=path.join(root,'replacement')
  fs.cpSync(b.root,folder,{recursive:true})
  registry.projects.bravo.root=folder
  registry.projects.offline={root:path.join(root,'offline')}
  registry.projects.empty={root:path.join(root,'unprepared')}
  fs.mkdirSync(registry.projects.empty.root)
  save()
  const current=await list()
  assert.equal(current.length,4)
  assert.equal(current[0].route,a.route)
  assert.notEqual(current[1].route,other.route)
  assert.equal((await request(other.route+'/api/state')).status,404)
  assert.equal((await request(other.route+'/api/action',{...op,confirm:plan.confirm})).status,404)
  assert.equal(current[2].status,'offline')
  assert.equal(current[3].status,'incomplete')
  for(const row of current.slice(2))assert.equal(row.route,null)
  assert.equal(fs.existsSync(registry.projects.offline.root),false)
  assert.deepEqual(fs.readdirSync(registry.projects.empty.root),[])
  delete registry.projects.alpha
  save()
  assert.equal((await request(a.route+'/api/state')).status,404)
  assert.equal((await list()).length,3)
  assert.equal(cacheAction(b,'status').mode,'strict')
  assert.deepEqual(readNotes(b),before)
})
test('hub supports a new installation and a temporary registry error without inventing any projects',async t=>{
  const {file,list,request,save,registry}=await open(t)
  fs.unlinkSync(file)
  assert.deepEqual(await list(),[])
  assert.equal(fs.existsSync(file),false)
  fs.writeFileSync(file,'{"projects":{}}')
  assert.deepEqual(await list(),[])
  fs.writeFileSync(file,'{broken')
  assert.equal((await request('/api/projects')).status,400)
  registry.projects.alpha.label='token=FAKE_TEST'
  save()
  assert.equal((await list())[0].label,'alpha')
})
test('a hub link and its project routes are unique to one running instance',async t=>{
  const first=await open(t)
  const second=await manager.hub(first.dir)
  t.after(()=>second.close())
  const other=client(second)
  const row=(await first.list())[0]
  assert.notEqual((await other.list())[0].route,row.route)
  assert.equal((await other.request(row.route+'/api/state')).status,404)
  assert.equal((await other.request('/api/projects',null,{Authorization:first.headers.Authorization})).status,403)
})

test('a visible hub can check for new registrations without reloading dormant projects or extending its idle timer',async t=>{
  const {request,registry,save,root,dir}=await open(t)
  const first=await request('/api/projects')
  const revision=first.headers.get('X-Registry-Revision')
  assert.match(revision,/^[0-9a-f]{32}$/)
  const check=()=>request('/api/projects',null,{'X-Registry-Revision':revision})
  assert.equal((await check()).status,204)
  assert.equal((await request('/api/projects',null,{'X-Registry-Revision':revision,Authorization:''})).status,403)
  registry.projects.another={root:path.join(root,'another')}
  save()
  const changed=await check()
  assert.equal(changed.status,200)
  assert.notEqual(changed.headers.get('X-Registry-Revision'),revision)
  assert.equal((await changed.json()).projects.length,3)
  assert.equal(fs.existsSync(path.join(dir,'data')),false)
  assert.equal((await request('/api/projects')).status,200)
})
test('the manager hub ships offline and is explicitly selected in the CLI or launcher menu',t=>{
  const {run,a}=fixture(t)
  assert.match(run('cli',['help']),/manage --all/)
  for(const argv of [['manage','--all','-p','alpha'],['manage','--all','--demo'],['list','--all']]){
    run('cli',argv,'',a.root,1)
  }
  const output=run('browse',[],'/hub\n\n1\n/check\n/q\n')
  assert.match(output,/127\.0\.0\.1/)
  assert.match(output,/5 条记录/)
  const entries=sources()
  for(const file of ['ui/hub.html','ui/hub.js','ui/hub.css','tests/hub.test.mjs','lib/auto-onboard.mjs','tests/auto-onboard.test.mjs'])assert.ok(entries.has(file),file)
})

test('CLI opens a hub from the installation registry even inside one registered project',async t=>{
  const {a,dir}=fixture(t)
  const child=spawn(process.execPath,[path.join(dir,'cli.mjs'),'manage','--all'],{
    cwd:a.root,windowsHide:true,timeout:15000,stdio:['ignore','pipe','ignore']})
  const exit=once(child,'exit')
  const lines=createInterface({input:child.stdout})
  try{
    let checked=false
    for await(const url of lines){
      if(!/^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/.test(url))continue
      const {list}=client({url})
      assert.deepEqual((await list()).map(x=>x.id),['alpha','bravo'])
      checked=true
      break
    }
    assert.ok(checked)
  }finally{
    lines.close()
    child.kill()
    await exit
  }
})
test('bad note content stays isolated and browsing metadata never parses or returns it',async t=>{
  const {a,b,list,request,json}=await open(t)
  fs.writeFileSync(path.join(a.root,'memory','profile.md'),'broken note sentinel')
  const rows=await list()
  assert.equal(rows.length,2)
  assert.doesNotMatch(JSON.stringify(rows),/sentinel/)
  const bad=await request(rows[0].route+'/api/state')
  assert.equal(bad.status,400)
  assert.doesNotMatch(await bad.text(),/sentinel/)
  assert.equal((await json(rows[1].route+'/api/state')).project,b.id)
  fs.unlinkSync(path.join(a.root,'memory','profile.md'))
  assert.equal((await list())[0].status,'incomplete')
  assert.equal((await request(rows[0].route+'/api/action',{op:'mode',mode:'standard'})).status,404)
  assert.equal(fs.existsSync(path.join(a.root,'memory','profile.md')),false)
})
