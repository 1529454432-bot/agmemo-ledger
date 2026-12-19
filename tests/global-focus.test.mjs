import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {pair,result,rootCause} from './batch-client.mjs'
import {day} from '../lib/base.mjs'
import {localMark} from '../lib/notes.mjs'
import {blockedAssessment,manageGlobal} from '../lib/global-memory.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {call} from '../lib/protocol.mjs'
import {settings} from '../lib/organize.mjs'

const describe=p=>({id:p.id,label:p.id,status:'ready'})
function blocked(p){
  const file=path.join(p.root,'memory','progress.md')
  const raw='## '+day()+' · 合成的限制项\n\n【已验证】测量报告中包含对照误差。'+localMark+'\n\n来源见[报告](../README.md)。\n'
  fs.appendFileSync(file,'\n'+raw)
  const rows=manageGlobal(p.base,describe).assessment.rows
  const row=rows.find(r=>r.source.id===p.id&&r.code==='PRIVATE')
  assert.ok(row)
  return {file,raw,...row}
}
async function setup(t){
  const {a,b}=fixture(t),target=blocked(a),foreign=blocked(b),opened=[]
  const server=await reviewLauncher(a,url=>opened.push(new URL(url)))
  t.after(server.close)
  const {origin}=new URL(server.link())
  const issue=(id=target.id)=>new URL(server.link('diagnosis-'+id,'global')).hash.slice(1)
  const post=(key,route,body={})=>fetch(origin+'/api/'+route,{method:'POST',
    headers:{origin,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)})
  const start=key=>post(key,'inline/start',{view:'global',pair:''})
  const open=key=>post(key,'open',{view:'global'})
  async function challenge(key){
    const response=await start(key)
    assert.equal(response.status,200)
    const {challenge,tag,...rest}=await response.json()
    assert.deepEqual(rest,{})
    const page=opened.at(-1)
    assert.equal(page.pathname,'/pair')
    const code=await (await post(page.hash.slice(1),'inline/code')).json()
    assert.equal(code.tag,tag)
    return ()=>post(challenge,'inline/pair',{code:code.code})
  }
  return {a,b,target,foreign,issue,server,open,start,opened,challenge,post}
}
test('focused diagnostic links are single use, source bound and opaque outside the manager',async t=>{
  const {a,b,target,foreign,issue,server,open,opened,post}=await setup(t)
  assert.ok(blockedAssessment(a,target.id))
  assert.equal(blockedAssessment(b,target.id),false)
  for(const id of [foreign.id,'a'.repeat(32),'','auto',target.id+':auto'])assert.throws(()=>issue(id))
  const url=server.link('diagnosis-'+target.id,'global')
  assert.match(url,/\/global#[a-f0-9]{48}$/)
  assert.doesNotMatch(url,/alpha|PRIVATE|diagnosis|报告/)
  const key=new URL(url).hash.slice(1)
  assert.equal((await post(key,'open',{view:'global',id:foreign.id})).status,400)
  assert.deepEqual(await (await open(key)).json(),{opened:true})
  assert.equal((await open(key)).status,403)
  assert.equal(opened.length,1)
  const [{hash,origin}]=opened
  assert.ok(hash.endsWith(':global:diagnosis-'+target.id))
  const read=token=>fetch(origin+'/api/global',{headers:{authorization:'Bearer '+token}})
  assert.equal((await read(key)).status,403)
  const state=await (await read(hash.slice(1).split(':')[0])).json()
  assert.equal(state.focusProject,a.id)
  const rows=state.assessment.rows.filter(r=>r.id===target.id&&r.status==='blocked')
  assert.equal(rows.length,1)
  assert.equal(rows[0].source.id,a.id)
  assert.doesNotMatch(JSON.stringify(rows),/合成的限制项|对照误差/)
})
test('paired diagnostics show a single safe explanation, never a foreign count, note or edit',async t=>{
  const {target,issue,challenge,post,start,opened}=await setup(t)
  const key=issue(),verify=await challenge(key)
  assert.equal((await start(key)).status,403)
  const {session,data}=await (await verify()).json()
  assert.deepEqual(data,{view:'diagnosis',focused:true,issues:[{code:'PRIVATE',reason:target.reason,count:1}]})
  assert.deepEqual((await (await post(session,'inline/read')).json()).data,data)
  assert.equal((await post(session,'inline/decide',{action:'approve',id:target.id,revision:'guess'})).ok,false)
  assert.equal((await post(session,'global')).status,404)
  fs.writeFileSync(target.file,'# progress\n')
  assert.equal((await post(session,'inline/read')).status,410)
  assert.equal((await post(session,'inline/external')).ok,false)
  assert.equal(opened.length,1)
})
test('a revoked source while pairing cannot fall back to any other blocked item',async t=>{
  const {target,issue,challenge,opened}=await setup(t)
  const verify=await challenge(issue())
  fs.writeFileSync(target.file,'# progress\n')
  assert.equal((await verify()).status,410)
  assert.equal(opened.length,1)
  assert.throws(()=>issue())
})
test('duplicate, expired and stale targets never open a manager or pair window',async t=>{
  const {target,issue,open,start,opened}=await setup(t)
  const expired=issue()
  const now=Date.now()+31*60*1000
  const clock=t.mock.method(Date,'now',()=>now)
  assert.equal((await open(expired)).status,410)
  clock.mock.restore()
  const stale=issue(),ambiguous=issue()
  fs.appendFileSync(target.file,'\n'+target.raw)
  assert.throws(()=>issue())
  assert.equal((await open(ambiguous)).status,410)
  fs.writeFileSync(target.file,'# progress\n')
  assert.equal((await start(stale)).status,410)
  assert.equal(opened.length,0)
})

const route=(id,view)=>'/'+view+'#'+id
test('saved records link exactly to their own blocked diagnostic while status keeps the aggregate',async t=>{
  const f=pair(t,'codex')
  const item={...result,summary:result.summary+'另一组结论待验证。'}
  fs.writeFileSync(path.join(f.a.root,item.ref),item.summary)
  f.start()
  const {candidate}=f.call({candidates:[item]}).items[0]
  const draft=f.call({...item,candidate})
  assert.equal(draft.status,'preview')
  const confirmed={...item,candidate,confirm:draft.confirm,...draft.reviewRequired?{review:'checked'}:{}}
  assert.deepEqual(f.before(confirmed,'commit'),{})
  const receipt=JSON.parse(await call(f.a,'memory_record',confirmed,'codex',route))
  assert.equal(receipt.status,'saved')
  const {id,code}=receipt.globalAssessment
  assert.equal(code,'UNVERIFIED')
  assert.ok(blockedAssessment(f.a,id))
  assert.ok(receipt.globalDiagnosticsLink.endsWith('/global#diagnosis-'+id+')'))
  const status=JSON.parse(await call(f.a,'memory_status',{},'codex',route))
  assert.ok(status.globalDiagnosticsLink.endsWith('/global#diagnosis)'))
})

test('a single submitted rejection exposes one focused shortcut for both old and new clients',async t=>{
  const f=pair(t,'codex'),opts={mode:'session'}
  settings(f.a,opts,settings(f.a,opts).confirm)
  f.start()
  const {candidate}=f.call({candidates:[result]}).items[0]
  const {ticket}=f.save(result,candidate).globalAssessment
  const calls=[]
  const act=async args=>JSON.parse(await call(f.a,'memory_organize',{ticket,...args},'codex',
    (id,view)=>{calls.push(id);return route(id,view)}))
  const {token,items:[{id}]}=await act({action:'global_now'})
  const receipt=await act({action:'global_submit',token,result:JSON.stringify({items:[]})})
  assert.equal(receipt.items[0].code,'MISSING')
  assert.equal(receipt.globalDiagnosticsLink,receipt.items[0].globalDiagnosticsLink)
  assert.deepEqual(calls,['diagnosis-'+id,'queue'])
})

test('only persisted split rejections get individual links, with aggregate fallback for stale or invalid results',async t=>{
  const f=pair(t,'codex'),opts={mode:'session'}
  settings(f.a,opts,settings(f.a,opts).confirm)
  f.start()
  const plan=f.call({candidates:[result,rootCause]})
  f.save(result,plan.items[0].candidate)
  const {ticket}=f.save(rootCause,plan.items[1].candidate).globalAssessment
  const act=async args=>JSON.parse(await call(f.a,'memory_organize',{ticket,...args},'codex',route))
  const {token,items:batch}=await act({action:'global_now'})
  const {id}=batch.find(x=>x.title===result.title)
  const stale=batch.find(x=>x.title===rootCause.title).id
  fs.writeFileSync(path.join(f.a.root,rootCause.ref),'新表格已替换旧版。')
  const items=[{id},{id},{id},{id},{id:'a'.repeat(32)},{id:stale}]
  const receipt=await act({action:'global_submit',token,result:JSON.stringify({items})})
  assert.equal(receipt.summary.blocked,6)
  assert.ok(receipt.globalDiagnosticsLink.endsWith('/global#diagnosis)'))
  assert.ok(receipt.items.some(i=>i.id===stale&&i.code==='SOURCE_CHANGED'&&!i.globalDiagnosticsLink))
  assert.ok(receipt.items.some(i=>i.id===id&&i.code==='INVALID'&&!i.globalDiagnosticsLink))
  assert.ok(receipt.items.some(i=>!i.id&&!i.globalDiagnosticsLink))
  const links=receipt.items.filter(i=>i.globalDiagnosticsLink)
  assert.equal(links.length,3)
  assert.equal(new Set(links.map(i=>i.id)).size,3)
  for(const part of links){
    assert.equal(part.persisted,true)
    assert.ok(blockedAssessment(f.a,part.id))
    assert.ok(part.globalDiagnosticsLink.endsWith('/global#diagnosis-'+part.id+')'))
  }
})
