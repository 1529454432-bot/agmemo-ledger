import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append} from './helpers.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {browserReview} from '../lib/global-browser.mjs'
import {applyLocalRatings,prepareSharedMigration,pendingGlobal,manageGlobal} from '../lib/global-memory.mjs'

function seed(p){
  const summary='在所有项目中，生成图表时应当逐项核对量纲并在图注中写明计量单位。'
  fs.writeFileSync(path.join(p.root,'proof.md'),summary)
  append(p,{kind:'request',target:'profile',title:'图表单位标注规范',summary,source:'图表校对说明',ref:'proof.md'})
  return pendingGlobal(p)[0].id
}
async function setup(t){
  const f=fixture(t),calls=[]
  const server=await reviewLauncher(f.a,url=>calls.push(new URL(url)))
  t.after(server.close)
  const {origin}=new URL(server.link())
  const link=id=>new URL(server.link(id,'global'))
  const request=(key,route,input={},headers={})=>fetch(origin+route,{method:'POST',
    headers:{origin,authorization:'Bearer '+key,'content-type':'application/json',...headers},body:JSON.stringify(input)})
  const api=(key,op,input,headers)=>request(key,'/api/inline/'+op,input,headers)
  const begin=(jump,pair='')=>api(jump.hash.slice(1),'start',{view:'global',pair})
  async function challenge(jump){
    const migration=jump.pathname==='/migration'
    const response=migration?await api(jump.hash.slice(1),'start',{view:'migration',pair:''}):await begin(jump)
    assert.equal(response.status,200)
    const first=await response.json()
    assert.deepEqual(Object.keys(first).sort(),['challenge','tag'])
    const display=calls.at(-1)
    assert.equal(display.pathname,'/pair')
    const windowKey=display.hash.slice(1)
    assert.notEqual(windowKey,first.challenge)
    const answer=await (await api(windowKey,'code')).json()
    assert.equal(answer.tag,first.tag)
    assert.equal(answer.migration,migration)
    assert.match(answer.code,/^[0-9]{6}$/)
    assert.equal((await api(windowKey,'code')).status,403)
    return {...first,...answer}
  }
  async function pair(jump){
    const {challenge:key,code}=await challenge(jump)
    const res=await api(key,'pair',{code})
    assert.equal(res.status,200)
    assert.equal((await api(key,'pair',{code})).status,403)
    return res.json()
  }
  const view=()=>manageGlobal(f.dir,p=>({id:p.id,label:p.id,status:'ready'}))
  return {...f,calls,link,request,api,begin,challenge,pair,view}
}

test('migration links cannot be redeemed as ordinary reviews and can still open in the trusted manager',async t=>{
  const {link,begin,request,calls}=await setup(t)
  const jump=link('migration'),key=jump.hash.slice(1)
  assert.equal(jump.pathname,'/migration')
  assert.equal((await fetch(jump)).status,200)
  assert.equal((await begin(jump)).status,403)
  assert.equal(calls.length,0)
  assert.equal((await request(key,'/api/open',{view:'global'})).status,200)
  assert.equal((await request(key,'/api/open',{view:'global'})).status,403)
  assert.match(calls[0].hash,/^#[a-f0-9]{64}:global:migration$/)
  assert.notEqual(calls[0].origin,jump.origin)
  assert.equal((await fetch(calls[0].origin+'/api/global',{headers:{authorization:'Bearer '+key}})).status,403)
})

test('the opener cannot read or approve, and a scoped pair can only act on the focused recommendation',async t=>{
  const {a,b,link,pair,api,view,request}=await setup(t)
  const id=seed(a),other=seed(b)
  const jump=link(id),chat=jump.hash.slice(1)
  assert.equal((await api(chat,'start',{view:'global',pair:''},{origin:'https://example.invalid'})).status,403)
  assert.equal((await api(chat,'start',{view:'global',pair:'',id:other})).status,400)
  const {session,pair:pairing,data}=await pair(jump)
  assert.deepEqual(data.items.map(x=>x.id),[id])
  assert.doesNotMatch(JSON.stringify(data),/proof\.md|图表校对说明|alpha|bravo|original|binding|grants|history/)
  const op={id,revision:data.revision,action:'approve'}
  for(const k of [chat,pairing]){
    assert.equal((await api(k,'read')).status,403)
    assert.equal((await api(k,'decide',op)).status,403)
  }
  assert.equal((await request(session,'/api/global',op)).status,404)
  assert.equal((await request(session,'/api/action',op)).status,403)
  assert.equal((await api(session,'decide',{...op,grants:[a.id]})).status,400)
  assert.equal((await api(session,'decide',{...op,id:other})).status,409)
  assert.equal((await api(session,'decide',{...op,action:'settings'})).status,409)
  assert.equal((await api(session,'decide',op,{origin:''})).status,403)
  assert.equal(view().entries.length,0)
  const done=await api(session,'decide',op)
  assert.equal(done.status,200)
  assert.equal((await done.json()).data.items.length,0)
  assert.equal((await api(session,'decide',op)).status,409)
  assert.equal(view().entries[0].id,id)
  assert.equal(pendingGlobal(b)[0].id,other)
})
test('pairing can be reused for a fresh queue, while the grant and the pairing expire independently',async t=>{
  const {a,b,link,api,pair,begin,calls}=await setup(t)
  const id=seed(a)
  const start=Date.now()
  let now=start
  t.mock.method(Date,'now',()=>now)
  const first=await pair(link(''))
  const other=seed(b)
  const refreshed=await (await api(first.session,'read')).json()
  assert.deepEqual(refreshed.data.items.map(x=>x.id),[id])
  now+=3000
  const jump=link('')
  const second=await (await begin(jump,first.pair)).json()
  assert.equal(calls.length,1)
  assert.notEqual(first.session,second.session)
  assert.equal((await begin(jump,first.pair)).status,403)
  assert.deepEqual(new Set(second.data.items.map(x=>x.id)),new Set([id,other]))
  const act=await api(second.session,'decide',{action:'ignore',id,revision:second.data.revision})
  assert.equal(act.status,200)
  assert.deepEqual((await act.json()).data.items.map(x=>x.id),[other])
  now+=30*60*1000
  assert.equal((await api(first.session,'read')).status,403)
  assert.equal((await api(second.session,'read')).status,403)
  const again=await (await begin(link(''),first.pair)).json()
  assert.ok(again.challenge)
  assert.equal(calls.length,2)
})
test('failed attempts, expired requests and replaced projects invalidate pending pairing windows',async t=>{
  const {a,link,api,challenge}=await setup(t)
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const first=await challenge(link('auto'))
  for(const expected of [400,400,410])assert.equal((await api(first.challenge,'pair',{code:'000000'})).status,expected)
  assert.equal((await api(first.challenge,'pair',{code:first.code})).status,403)
  now+=3000
  const second=await challenge(link('auto'))
  now+=181000
  assert.equal((await api(second.challenge,'pair',{code:second.code})).status,403)
  const third=await challenge(link('auto'))
  fs.renameSync(a.root,a.root+'-previous')
  fs.cpSync(a.root+'-previous',a.root,{recursive:true})
  assert.equal((await api(third.challenge,'pair',{code:third.code})).status,410)
})
test('scoped approvals use only the displayed policy and allow undo solely on that session',async()=>{
  const id='a'.repeat(32),other='b'.repeat(32)
  const item={kind:'standard',id,title:'检查迁移依据',summary:'迁移资料时保留原始版本和可供复核的依据。',
    policy:{mode:'category',category:'software',excluded:[]},grants:['app'],reason:'可以直接复用。'}
  const initial={revision:'one',categories:{software:'软件开发'},candidates:[item],entries:[{id:other,auto:true,grants:[]}]}
  let state=initial,last,display
  const client=browserReview({launch:url=>{display=new URL(url).hash.slice(1)},registered:()=>true,
    manage:input=>{
      if(input){
        last=input
        state=input.action==='undo'?{...initial,revision:'three'}:
          {...initial,revision:'two',candidates:[],undo:{action:'approve',id}}
      }
      return state
    }})
  const send=(status,data)=>({status,...data})
  const open=(id,pair='')=>client.begin({id,expires:Date.now()+30000},pair,'http://127.0.0.1',send)
  const call=(op,key,input={})=>client.handle(op,key,input,send)
  const {challenge}=await open('')
  const {code}=await call('code',display)
  const {session,pair,data}=await call('pair',challenge,{code})
  assert.deepEqual(data.items[0].audience,{mode:'category',category:'软件开发',count:1})
  const second=await open('',pair)
  const approve={action:'approve',id,revision:'one'}
  const result=await call('decide',session,approve)
  const {reason,...fields}=item
  assert.deepEqual(last,{...fields,...approve})
  assert.equal(result.data.undo,id)
  const undo={action:'undo',id,revision:'two'}
  assert.equal((await call('decide',second.session,undo)).status,409)
  assert.equal((await call('decide',session,undo)).data.items[0].id,id)
  const automatic=await open('auto',pair)
  assert.equal(automatic.data.items[0].id,other)
  assert.equal((await call('decide',automatic.session,{action:'ignore',id:other,revision:'three'})).status,409)
  assert.equal((await call('decide',automatic.session,{action:'cancel',id:other,revision:'three'})).status,200)
  assert.equal(last.action,'cancel')
  await call('close',session,{pair})
  assert.equal((await call('read',session)).status,403)
  assert.ok((await open('',pair)).challenge)
})

function stage({a,b,dir,view}){
  const summary='数据库迁移失败时，先核对备份并测试数据恢复，再检查表结构是否一致。'
  fs.writeFileSync(path.join(a.root,'evidence.md'),summary)
  append(a,{target:'mistakes',title:'数据库迁移排查',summary,kind:'verified',ref:'evidence.md',source:'合成验证记录'})
  const {id}=view().candidates[0]
  const reason='恢复备份有可核对的排查流程。'
  const card={kind:'experience',title:'数据库迁移排查',summary}
  applyLocalRatings(a,[{id,reason,scores:[28,18,18,14,14],scope:'数据迁移',...card,facts:[1]}])
  const rating={category:'software',globalScores:[20,10,10,8,7],categoryScores:[32,18,18,13,9],transfer:[8,6,6],
    scenarios:[],boundary:'适用于需要核验恢复步骤的数据库迁移。'}
  const suggestions=[a,b].map(p=>({id:p.id,suggested:'software',reason:'开发工具和自动化。'}))
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  prepareSharedMigration(dir,describe,view().revision,suggestions,[{id,reason,rating}])
}

test('an independently paired migration accepts only a fresh preview, classification and its exact staged batch',async t=>{
  const f=await setup(t)
  stage(f)
  const {link,pair,api,view,request}=f
  const now=Date.now()
  let time=now
  t.mock.method(Date,'now',()=>time)
  const ordinary=await pair(link('auto'))
  time+=3000
  const jump=link('migration'),opener=jump.hash.slice(1)
  assert.equal((await api(opener,'start',{view:'migration',pair:ordinary.pair})).status,403)
  assert.equal((await api(opener,'start',{view:'global',pair:ordinary.pair})).status,403)
  const {session,data,pair:trusted}=await pair(jump)
  assert.ok(!trusted)
  assert.equal(data.migration.phase,'pending')
  assert.equal(data.migration.rows.length,0)
  assert.equal(data.projects.length,2)
  const categories={alpha:'software',bravo:'research'}
  const preview={action:'previewMigration',revision:data.revision,categories}
  const apply={...preview,action:'migrate',confirm:'a'.repeat(64)}
  const post=body=>api(session,'migration',body)
  for(const token of [opener,ordinary.pair,ordinary.session])
    assert.equal((await api(token,'migration',preview)).status,403)
  assert.equal((await request(session,'/api/global',apply)).status,404)
  for(const route of ['read','decide'])assert.equal((await api(session,route,{})).status,403)
  assert.equal((await post(apply)).status,409)
  for(const patch of [{action:'rollbackMigration'},{action:'settings'},{grants:[]},{categories:{alpha:'research'}},{confirm:'opaque'}])
    assert.equal((await post({...preview,...patch})).status,400)
  const proposal=await (await post(preview)).json()
  assert.deepEqual(proposal.migration.rows[0].targets,['alpha'])
  assert.match(proposal.migration.confirm,/^[0-9a-f]{64}$/u)
  assert.doesNotMatch(JSON.stringify(proposal),/evidence\.md|合成验证记录|original|history|binding|assessment|entries|candidates|memory\/mistakes|canRollback/)
  assert.equal(view().entries[0].grants.length,0)
  const save={...preview,action:'categories',confirm:proposal.migration.confirm}
  assert.equal((await post({...save,categories:{...categories,bravo:'software'}})).status,409)
  const saved=await (await post(save)).json()
  assert.equal(saved.migration.phase,'pending')
  assert.equal(view().entries[0].grants.length,0)
  assert.equal((await post(save)).status,409)
  const next=await (await post({...preview,revision:saved.revision})).json()
  const exact={...apply,revision:saved.revision,confirm:next.migration.confirm}
  const success=await (await post(exact)).json()
  assert.equal(success.migration.phase,'applied')
  assert.deepEqual(view().entries[0].grants,['alpha'])
  assert.equal((await post(exact)).status,409)
  assert.equal((await post({...preview,revision:success.revision})).status,409)
})
test('outstanding migration codes are invalidated when the original review changes',async t=>{
  const f=await setup(t)
  stage(f)
  const {challenge,link,api,view,dir}=f
  const waiting=await challenge(link('migration'))
  const state=view()
  manageGlobal(dir,p=>({id:p.id,label:p.id,status:'ready'}),{action:'disable',id:state.entries[0].id,revision:state.revision})
  assert.equal((await api(waiting.challenge,'pair',{code:waiting.code})).status,409)
})
