import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {runInNewContext} from 'node:vm'
import {fixture,append} from './helpers.mjs'
import {hub,manage,reviewLauncher} from '../lib/manager.mjs'

function http(url){
  const {origin,hash}=new URL(url)
  const token=hash.slice(1).split(':')[0]
  const request=(route,data,extra={})=>fetch(origin+route,{
    method:data===undefined?'GET':'POST',
    headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...extra},
    body:data===undefined?undefined:JSON.stringify(data)
  })
  return {origin,token,request,open:(body={view:'global'},extra)=>request('/api/open',body,extra)}
}

async function launch(t){
  const f=fixture(t),calls=[]
  const service=await reviewLauncher(f.a,url=>calls.push(url))
  t.after(service.close)
  const link=id=>service.link(id,'global')
  return {...f,service,calls,link}
}

test('global opener is a single-use launch only, isolated from project operations and approvals',async t=>{
  const {service,link,calls}=await launch(t)
  const project=http(service.link())
  const url=link(),jump=http(url)
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/global#[a-f0-9]{48}$/)
  assert.notEqual(jump.token,project.token)
  assert.throws(()=>link('more'))
  assert.throws(()=>link('a'.repeat(32)+':other'))
  assert.throws(()=>link('11111111-1111-1111-1111-111111111111'))
  assert.throws(()=>service.link('b'.repeat(32),'review'))
  assert.equal((await jump.request('/api/global')).status,404)
  assert.equal((await jump.request('/api/state')).status,403)
  assert.equal((await jump.request('/api/action',{op:'clear'})).status,403)
  assert.equal((await jump.open(undefined,{origin:''})).status,403)
  assert.equal((await jump.open(undefined,{origin:'https://example.invalid'})).status,403)
  assert.equal((await jump.request('/api/open?view=global',{})).status,404)
  assert.equal((await project.open({view:'global',id:''})).status,400)
  for(const data of [{},{view:'review',id:''},{view:'global',id:''},{view:'global',action:'approve'}])
    assert.equal((await jump.open(data)).status,400)
  assert.equal(calls.length,0)
  const pair=await Promise.all([jump.open(),jump.open()])
  assert.equal(pair.filter(r=>r.status===200).length,1)
  assert.equal(calls.length,1)
  const opened=pair.find(r=>r.status===200)
  assert.deepEqual(await opened.json(),{opened:true})
  assert.equal(opened.headers.get('location'),null)
  assert.equal((await jump.open()).status,403)
  const admin=http(calls[0])
  assert.notEqual(admin.origin,jump.origin)
  assert.notEqual(admin.token,jump.token)
  assert.match(calls[0],/\/#[a-f0-9]{64}:global$/)
  assert.equal((await admin.request('/api/projects',undefined,{authorization:'Bearer '+jump.token})).status,403)
  assert.equal((await admin.request('/api/global',undefined,{authorization:'Bearer '+project.token})).status,403)
  assert.equal((await admin.request('/api/projects')).status,200)
  assert.equal((await jump.request('/api/state',undefined,{authorization:'Bearer '+admin.token})).status,403)
})

test('queue links launch the authenticated hub once and grant no inline or model execution rights',async t=>{
  const {link,calls}=await launch(t)
  const url=link('queue'),jump=http(url)
  assert.match(url,/\/queue#[a-f0-9]{48}$/)
  assert.equal((await jump.request('/api/inline/start',{view:'queue',pair:''})).status,403)
  assert.equal((await jump.request('/api/global',{action:'assessNow'})).status,404)
  assert.equal((await jump.open({view:'global'})).status,400)
  assert.equal((await jump.open({view:'queue',action:'assessNow'})).status,400)
  assert.equal(calls.length,0)
  assert.equal((await jump.open({view:'queue'})).status,200)
  assert.equal((await jump.open({view:'queue'})).status,403)
  assert.equal(calls.length,1)
  assert.match(calls[0],/\/#[a-f0-9]{64}:global:queue$/)
  const state=await (await http(calls[0]).request('/api/global')).json()
  assert.equal(state.focusProject,'alpha')
})

for(const view of ['auto','diagnosis'])test('single-use administrator shortcut opens the '+view+' view without disclosing the hub token',async t=>{
  const {link,calls}=await launch(t)
  const url=link(view),jump=http(url)
  assert.doesNotMatch(url,/auto|diagnosis/)
  assert.equal((await jump.open()).status,200)
  assert.ok(calls[0].endsWith(':global:'+view))
  assert.equal((await jump.open()).status,403)
})

test('landing page clears the fragment and waits for user interaction before contacting the launcher',async t=>{
  const {link,calls}=await launch(t)
  const url=link(),client=http(url)
  const page=await fetch(url)
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal(page.headers.get('referrer-policy'),'no-referrer')
  assert.doesNotMatch(await page.text(),/alpha|bravo|profile|summary/)
  const script=await (await fetch(client.origin+'/open-review.js')).text()
  const elements=new Map(),location=new URL(url)
  const document={querySelector(key){
    if(!elements.has(key))elements.set(key,{})
    return elements.get(key)
  }}
  const history={replaceState(value,title,path){location.href=location.origin+path}}
  runInNewContext(script,{document,location,history,fetch:(route,opts)=>fetch(client.origin+route,{
    ...opts,headers:{...opts.headers,origin:client.origin}
  })})
  assert.equal(location.hash,'')
  const button=elements.get('button')
  assert.equal(button.hidden,false)
  assert.match(button.textContent,/共享记忆中心/)
  assert.equal(calls.length,0)
  await button.onclick()
  assert.equal(calls.length,1)
  assert.equal(button.hidden,true)
  assert.doesNotMatch(elements.get('[role=status]').textContent,/127\.0\.0\.1|alpha|bravo/)
})

test('global jumps expire even with a live launcher and reject a replacement project at the same path',async t=>{
  const {link,calls,a}=await launch(t)
  const expired=http(link())
  const time=Date.now()+31*60*1000
  const clock=t.mock.method(Date,'now',()=>time)
  assert.equal((await expired.open()).status,410)
  clock.mock.restore()
  const stale=http(link())
  fs.renameSync(a.root,a.root+'-old')
  fs.cpSync(a.root+'-old',a.root,{recursive:true})
  assert.equal((await stale.open()).status,404)
  assert.equal(calls.length,0)
})

test('only the authenticated hub serves global data, assets and actions',async t=>{
  const {a,dir}=fixture(t)
  const admin=await hub(dir),project=await manage(a)
  t.after(admin.close)
  t.after(project.close)
  const many=http(admin.url),one=http(project.url)
  const route=(await (await many.request('/api/projects')).json()).projects[0].route
  for(const name of ['/global.js','/global.css','/api/global']){
    assert.equal((await one.request(name)).status,404)
    assert.equal((await many.request(route+name)).status,404)
    assert.equal((await many.request(name)).status,200)
  }
  assert.equal((await one.request('/api/global',{action:'approve'})).status,404)
  assert.equal((await many.request('/api/global',undefined,{authorization:''})).status,403)
  assert.equal((await many.request('/api/global',{}, {authorization:'Bearer '+one.token})).status,403)
  assert.equal((await many.request('/api/global',{}, {origin:''})).status,403)
  assert.equal((await many.request('/api/global',{}, {origin:'https://example.invalid'})).status,403)
  assert.equal((await many.request('/api/global',{}, {'content-type':'text/plain'})).status,400)
  assert.equal((await many.request('/api/global',{action:'unknown'})).status,400)
  assert.equal((await many.request('/api/global?project=alpha')).status,404)
})

test('the hub reports assessment usage and rejects the retired daily limit action',async t=>{
  const {a,dir}=fixture(t)
  const admin=await hub(dir)
  t.after(admin.close)
  const {request}=http(admin.url)
  const script=await (await request('/global.js')).text()
  assert.match(script,/usage\.calls/)
  assert.match(script,/usage\.tokens/)
  assert.doesNotMatch(script,/assessmentBudget|dailyCalls|dailyTokens|调整每日上限|今日额度不足/)
  const state=async()=>(await request('/api/global')).json()
  const {queues,revision}=await state()
  assert.equal(queues.length,2)
  for(const q of queues){
    assert.deepEqual(q.usage,{calls:0,tokens:0})
    assert.equal(q.budget,undefined)
  }
  const old={action:'assessmentBudget',project:a.id,revision,dailyCalls:1,dailyTokens:48000}
  assert.equal((await request('/api/global',old)).status,400)
  assert.equal((await state()).revision,revision)
})

test('only a live pending candidate from the bound project can be focused; the chat link hides its ID',async t=>{
  const {pendingGlobal}=await import('../lib/global-memory.mjs')
  const {a,b,link,calls}=await launch(t)
  for(const p of [a,b]){
    const summary='在所有项目中，生成图表时应当逐项核对量纲并在图注中写明计量单位。'
    fs.writeFileSync(path.join(p.root,'proof.md'),summary)
    append(p,{kind:'request',target:'profile',title:'图表单位标注规范',summary,source:'图表校对说明',ref:'proof.md'})
  }
  const [{id}]=pendingGlobal(a),[foreign]=pendingGlobal(b)
  assert.notEqual(id,foreign.id)
  assert.equal((await http(link(foreign.id)).open()).status,410)
  const stale=http(link(id))
  fs.appendFileSync(path.join(a.root,'proof.md'),' 修订')
  assert.equal((await stale.open()).status,410)
  assert.equal(calls.length,0)
  const right=await reviewLauncher(b,url=>calls.push(url))
  t.after(right.close)
  const url=right.link(foreign.id,'global')
  const older=right.link(foreign.id,'global')
  assert.ok(!url.includes(foreign.id))
  assert.deepEqual(await (await http(url).open()).json(),{opened:true})
  assert.equal(calls.length,1)
  assert.ok(calls[0].endsWith(':global:'+foreign.id))
  const admin=http(calls[0])
  const {revision,candidates}=await (await admin.request('/api/global')).json()
  assert.equal(candidates.some(x=>x.id===foreign.id),true)
  const ignore={action:'ignore',id:foreign.id,revision}
  assert.equal((await admin.request('/api/global',ignore,{authorization:'Bearer '+http(older).token})).status,403)
  assert.equal((await admin.request('/api/global',ignore)).status,200)
  assert.equal((await admin.request('/api/global',ignore)).status,400)
  assert.deepEqual(pendingGlobal(b),[])
  const time=Date.now()+3000
  t.mock.method(Date,'now',()=>time)
  assert.equal((await http(older).open()).status,410)
  assert.equal(calls.length,1)
})
