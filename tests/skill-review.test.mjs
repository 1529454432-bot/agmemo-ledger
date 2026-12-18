import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:http'
import {skillReview} from '../lib/skill-review.mjs'

const content={project:'天文样例',skill:'测试顾问',question:'比较两种轨道。\n<script>不执行</script>'}
const yes={decision:'approve'},no={decision:'decline'}
async function page(t,options={}){
  const launches=[],decisions=[]
  const app=await skillReview({...content,approve:()=>decisions.push('yes'),decline:()=>decisions.push('no'),
    launch:url=>launches.push(url),...options})
  t.after(app.close)
  const {origin,hash}=new URL(app.link)
  const opener=hash.slice(1)
  const send=(route,key,input,headers={})=>fetch(origin+route,{
    method:input?'POST':'GET',headers:{authorization:'Bearer '+key,origin,'content-type':'application/json',...headers},
    body:input?JSON.stringify(input):undefined
  })
  const open=async()=>{
    const res=await send('/api/open',opener,{})
    assert.deepEqual(await res.json(),{opened:true})
    const url=new URL(launches.at(-1))
    assert.equal(url.origin,origin)
    assert.equal(url.pathname,'/')
    assert.equal(url.search,'')
    assert.match(url.hash,/^#[a-f0-9]{64}$/)
    return url.hash.slice(1)
  }
  return {...app,opener,origin,launches,decisions,send,open}
}

test('the delegated chat link can only open an independent confirmation window',async t=>{
  const {link,opener,origin,send,open,launches,decisions}=await page(t)
  assert.match(link,/^http:\/\/127\.0\.0\.1:\d+\/skill-review#[a-f0-9]{48}$/)
  const html=await fetch(link)
  assert.equal(html.headers.get('cache-control'),'no-store')
  assert.equal(html.headers.get('referrer-policy'),'no-referrer')
  assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.doesNotMatch(await html.text(),/天文样例|测试顾问|比较两种轨道/)
  const js=await fetch(origin+'/skill-review.js')
  assert.doesNotMatch(await js.text(),/innerHTML|localStorage|sessionStorage/)
  assert.equal((await fetch(origin+'/skill-review.css')).status,200)
  assert.equal((await send('/api/state',opener)).status,403)
  assert.equal((await send('/api/decision',opener,yes)).status,403)
  assert.equal((await send('/api/open',opener,{}, {origin:'https://example.invalid'})).status,403)
  assert.equal((await send('/api/open',opener,{decision:'approve'})).status,400)
  assert.equal((await send('/api/open','invalid',{})).status,403)
  assert.equal((await send('/api/open',opener)).status,404)
  assert.equal((await send('/api/projects',opener)).status,404)
  assert.equal((await send('/api/open?decision=approve',opener,{})).status,404)
  const host=await new Promise((resolve,reject)=>{
    const req=request(origin+'/skill-review',{headers:{host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode)})
    req.on('error',reject)
    req.end()
  })
  assert.equal(host,403)
  assert.equal(launches.length,0)
  const key=await open()
  assert.notEqual(opener,key)
  assert.equal((await send('/api/open',key,{})).status,403)
  assert.equal((await send('/api/decision',key,yes)).status,403)
  assert.equal(launches.length,1)
  assert.deepEqual(decisions,[])
})

test('only one same-origin choice after a full preview can authorize the immutable text',async t=>{
  const {send,open,decisions,opener}=await page(t)
  const key=await open()
  const {expiresAt,...data}=await (await send('/api/state',key)).json()
  assert.deepEqual(data,content)
  assert.ok(expiresAt>Date.now()&&expiresAt<=Date.now()+600000)
  for(const headers of [{origin:''},{origin:'https://example.invalid'},{authorization:'Bearer '+opener}]){
    assert.equal((await send('/api/decision',key,yes,headers)).status,403)
  }
  for(const input of [{},[],{...yes,project:'bravo'},{...yes,question:'extra'},{decision:['approve']}]){
    assert.equal((await send('/api/decision',key,input)).status,400)
  }
  assert.equal((await send('/api/decision',key,yes,{'content-type':'text/plain'})).status,400)
  assert.deepEqual(decisions,[])
  const responses=await Promise.all([yes,no,yes].map(input=>send('/api/decision',key,input)))
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,410,410])
  const choice=await responses.find(r=>r.status===200).json()
  assert.deepEqual(decisions,[choice.decision==='approve'?'yes':'no'])
  assert.equal((await send('/api/state',key)).status,410)
  assert.equal((await send('/api/open',opener,{})).status,410)
})

test('declines, rejected permissions and interrupted launches cannot cause a resend or reveal callback errors',async t=>{
  const a=await page(t)
  const key=await a.open()
  await a.send('/api/state',key)
  assert.deepEqual(await (await a.send('/api/decision',key,no)).json(),no)
  assert.equal((await a.send('/api/decision',key,yes)).status,410)
  assert.deepEqual(a.decisions,['no'])
  const b=await page(t,{approve:()=>{throw Error('private')}})
  const second=await b.open()
  assert.equal((await a.send('/api/state',second)).status,403)
  await b.send('/api/state',second)
  const failed=await b.send('/api/decision',second,yes)
  assert.equal(failed.status,409)
  assert.deepEqual(await failed.json(),{})
  assert.equal((await b.send('/api/decision',second,yes)).status,410)
  const c=await page(t,{launch:async()=>{throw Error('private')}})
  const response=await c.send('/api/open',c.opener,{})
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{})
  assert.deepEqual(c.decisions,[])
  await assert.rejects(page(t,{question:'隐藏\u202e文字'}),/可见/)
})
