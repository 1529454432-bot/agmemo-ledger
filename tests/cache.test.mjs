import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fixture,init,req,rpc} from './helpers.mjs'
import {databaseFile} from '../lib/store.mjs'
import {readNotes} from '../lib/notes.mjs'

const H=3600000
function client(t){
  const f=fixture(t)
  let turn=0
  const cli=(...args)=>JSON.parse(f.run('cli',['cache',...args]))
  const hook=(hook_event_name,args={})=>JSON.parse(f.run('hooks',['--project','alpha'],JSON.stringify({
    hook_event_name,cwd:f.a.root,turn_id:String(turn),session_id:'test-SESSION-MARKER',...args
  })))
  const prompt=(text,extra)=>{turn++;return hook('UserPromptSubmit',{prompt:text,...extra})}
  const stop=(text='可以比较两套地图的配色方案。',extra)=>hook('Stop',{stop_hook_active:false,last_assistant_message:text,...extra})
  return {...f,cli,hook,prompt,stop}
}
test('temporary history is opt-in, scoped and never stored in Markdown or the permanent index',t=>{
  const {a,b,cli,run,prompt,stop}=client(t)
  const old=readNotes(a)
  const q='地图配色是选蓝色还是橙色？'
  prompt(q);stop()
  assert.equal(cli('status').mode,'strict')
  assert.equal(cli('mode','standard').applied,false)
  assert.equal(cli('status').mode,'strict')
  cli('mode','standard','--apply')
  prompt(q)
  assert.equal(cli('list').items.length,0)
  stop()
  const list=cli('list')
  assert.equal(list.items.length,1)
  assert.match(list.items[0].summary,/地图.*配色/)
  assert.equal(list.items[0].state,'discussion')
  assert.deepEqual(readNotes(a),old)
  assert.equal(JSON.parse(run('cli',['search','配色','--json'])).hits.length,0)
  assert.equal(JSON.parse(run('cli',['cache','status','-p',b.id])).short,0)
  const dir=path.dirname(databaseFile(a))
  for(const file of fs.readdirSync(dir)){
    const data=fs.readFileSync(path.join(dir,file))
    for(const text of [q,'test-SESSION-MARKER','可以比较两套地图的配色方案。'])assert.ok(!data.includes(text))
  }
  assert.equal(cli('clear').applied,false)
  assert.equal(cli('status').short,1)
  cli('clear','--apply')
  assert.equal(cli('status').short,0)
  assert.equal(cli('status').mode,'standard')
})

test('the stage follows a revised choice and does not keep obsolete alternatives as the current choice',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history,recall}=await import('../lib/recent.mjs')
  const at=Date.now()
  const add=(i,q)=>{
    beginRecent(a,'codex','demo',String(i),q,at+i)
    endRecent(a,'codex','demo',String(i),'核对了路线方案。',at+i)
  }
  add(1,'我决定选择地图配色方案 A。')
  assert.match(recall(a,'地图配色',{},at+1),/方案 ?A/i)
  add(2,'我决定选择地图配色方案 B。')
  const result=recall(a,'地图配色',{},at+2)
  assert.doesNotMatch(result,/方案 ?A/i)
  assert.match(result,/方案 ?B/i)
  const stages=history(a,at+169*H)
  assert.equal(stages.length,1)
  assert.doesNotMatch(stages[0].summary,/方案 ?A/i)
  assert.equal(stages[0].count,2)
})
test('a lone ordinary topic expires without becoming a stage, and a missed maintenance window preserves repeated topics',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history}=await import('../lib/recent.mjs')
  const at=Date.now()
  for(const [i,q] of ['指南针偏转如何调整？','地图配色如何微调？','地图配色需要调整吗？'].entries()){
    beginRecent(a,'codex','one',String(i),q,at+i)
    endRecent(a,'codex','one',String(i),'继续讨论。',at+i)
  }
  const rows=history(a,at+8*24*H)
  assert.equal(rows.length,1)
  assert.equal(rows[0].count,2)
  assert.doesNotMatch(rows[0].summary,/指南针/)
  assert.match(rows[0].summary,/地图/)
  assert.deepEqual(history(a,at+15*24*H),[])
})
test('short context can be recalled by topic in another session and client without upgrading a proposal',t=>{
  const {a,run,cli,prompt,stop}=client(t)
  cli('mode','standard','--apply')
  prompt('我倾向于蓝色地图配色，暂时没决定。');stop()
  assert.equal(cli('list').items[0].state,'pending')
  const fresh={session_id:'other-session'}
  assert.doesNotMatch(JSON.stringify(prompt('如何修改相册标签？',fresh)),/蓝色/)
  assert.match(JSON.stringify(prompt('上次地图配色怎么说的？',fresh)),/待决定.*蓝色/)
  const other={cwd:a.root,workspacePaths:[a.root],hookEventName:'PreInvocation',conversationId:'gemini',lastUserInput:'地图配色'}
  assert.match(run('antigravity',['--project','alpha'],JSON.stringify(other)),/待决定.*蓝色/)
  const search=(recent)=>rpc(run,[...init,req(2,'tools/call',{name:'memory_search',arguments:{query:'地图配色',recent}})]).at(-1).result
  assert.match(search(true).content[0].text,/待决定.*蓝色/)
  assert.doesNotMatch(search(false).content[0].text,/蓝色/)
  const event=(hookEventName,args={})=>run('antigravity',['--project','alpha'],JSON.stringify({...other,hookEventName,...args}))
  event('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0})
  event('PreInvocation',{lastUserInput:'指南针偏转如何调整？'})
  event('Stop',{lastUserInput:'指南针偏转如何调整？',terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0})
  assert.match(JSON.stringify(prompt('上次指南针偏转如何处理？',fresh)),/指南针/)
})
test('no cache on opt-out, private input, read-only, interruption, restricted answer or stale turn',t=>{
  const {cli,prompt,stop,hook}=client(t)
  cli('mode','standard','--apply')
  for(const q of ['不要缓存这次地图配色讨论','地图配色这轮别记录','只读分析地图配色','地图配色 token=FAKE_DATA',
    '不要保存这条地图配色','off the record map design','no cache map colors','How to cache images? Do not cache this.',
    '地图配色 13800000000','联系 example@test.invalid','你好','明白了']){
    prompt(q);stop()
    assert.equal(cli('status').short,0,q)
  }
  prompt('地图配色讨论');hook('Interrupt');stop()
  prompt('更换地图主题');stop('含密码=FAKE_RESULT')
  prompt('地图纹理质量');stop(undefined,{turn_id:'old'})
  prompt('采用灰色地图',{permission_mode:'plan'});stop()
  assert.equal(cli('list').items.length,0)
})
test('capacity, compaction and TTL are independent of the permanent project notes',async t=>{
  const {a,cli}=client(t)
  cli('retention','--short-limit','30','--apply')
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history,cacheAction,recall}=await import('../lib/recent.mjs')
  const now=Date.now()
  function add(i,text,session='one',at=now+i){
    beginRecent(a,'codex',session,String(i),text,at)
    endRecent(a,'codex',session,String(i),'蓝色地图设计比较。',at)
  }
  for(let i=0;i<36;i++)add(i,'地图配色比较：使用蓝色还是绿色？')
  add(37,'我倾向于蓝色地图配色，暂时没决定。')
  add(38,'我决定采用绿色地图配色。','two')
  add(39,'先讨论地图配色，暂时不确定。','three')
  const items=history(a,now+50)
  assert.equal(items.filter(x=>x.layer==='short').length,30)
  assert.ok(items.some(x=>x.layer==='stage'&&x.count>=6))
  assert.ok(items.some(x=>x.layer==='stage'&&x.state==='selected'))
  assert.ok(items.every(x=>x.count<39))
  assert.match(recall(a,'地图配色',{},now+100),/地图/)
  assert.equal(recall(a,'望远镜',{},now+100),'')
  assert.ok(!history(a,now+169*H).some(x=>x.layer==='short'))
  const stages=history(a,now+170*H)
  assert.ok(stages.length>=2&&stages.length<=4)
  assert.equal(history(a,now+15*24*H).length,0)
  add(40,'比较蓝色地图和白色地图。','last',now+16*24*H)
  const row=history(a,now+16*24*H)[0]
  cacheAction(a,'forget',{id:row.id,apply:true},now+16*24*H)
  assert.deepEqual(history(a,now+16*24*H),[])
  assert.equal(readNotes(a).length,5)
})

test('bare continue stays within one thread, explicit handoff can request the latest project topic',async t=>{
  const {a,b,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history,recall}=await import('../lib/recent.mjs')
  for(const [sid,q] of [['route','旅行路线如何计算？'],['map','蓝色地图主题如何绘制？']]){
    beginRecent(a,'codex',sid,'turn',q)
    endRecent(a,'codex',sid,'turn','还需核对。')
  }
  const fresh={client:'codex',sid:'fresh'}
  assert.equal(recall(a,'继续',fresh),'')
  assert.match(recall(a,'接着上次',fresh),/地图/)
  assert.match(recall(a,'继续',{...fresh,sid:'route'}),/旅行/)
  const file=p=>path.join(path.dirname(databaseFile(p)),'recent.sqlite')
  fs.mkdirSync(path.dirname(file(b)),{recursive:true})
  fs.copyFileSync(file(a),file(b))
  assert.throws(()=>history(b),/项目/)
})
test('stage keeps options and an unresolved constraint while avoiding invented agreement or unrelated details',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history}=await import('../lib/recent.mjs')
  for(const [i,q] of ['先讨论地图配色，考虑蓝色和绿色。','地图配色还没决定，先别做。'].entries()){
    beginRecent(a,'codex','one',String(i),q)
    endRecent(a,'codex','one',String(i),'建议先比较两种颜色。')
  }
  const stage=history(a).find(x=>x.layer==='stage')
  assert.equal(stage.count,2)
  assert.match(stage.summary,/蓝色.*绿色/)
  assert.match(stage.summary,/待决定/)
  assert.match(stage.summary,/暂缓执行/)
  assert.doesNotMatch(stage.summary,/已选定|先别做/)
})
test('same-turn opt-out cannot be undone by a second prompt or a delayed stop',t=>{
  const {cli,prompt,hook,stop}=client(t)
  cli('mode','standard','--apply')
  prompt('只读，不要缓存本轮。')
  hook('UserPromptSubmit',{prompt:'地图配色能否更换？'})
  stop()
  assert.equal(cli('status').short,0)
})

test('rolling compression counts a pair spanning the daily boundary exactly once',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history}=await import('../lib/recent.mjs')
  const start=Date.now()
  for(const [i,q] of ['地图配色如何选择？','地图配色如何比较？'].entries()){
    const at=start+i*18*H
    beginRecent(a,'codex','one',String(i),q,at)
    endRecent(a,'codex','one',String(i),'要考虑光线。',at)
  }
  const stages=at=>history(a,at).filter(x=>x.layer==='stage')
  assert.equal(stages(start+25*H)[0].count,2)
  const result=stages(start+100*H)
  assert.equal(result.length,1)
  assert.equal(result[0].count,2)
})
test('irrelevant common verbs do not cause cross-thread recall, pending state does not leak into unrelated questions',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,recall}=await import('../lib/recent.mjs')
  beginRecent(a,'codex','one','a','如何调整地图配色？')
  endRecent(a,'codex','one','a','需要比较光线。')
  assert.equal(recall(a,'如何调整音量？',{client:'codex',sid:'two'}),'')
  assert.match(recall(a,'如何调整地图？',{client:'codex',sid:'two'}),/地图/)
})
test('a later question about a pending choice does not overwrite the stage with a claimed completion',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history}=await import('../lib/recent.mjs')
  beginRecent(a,'codex','one','a','先讨论地图配色，蓝色方案先别做。')
  endRecent(a,'codex','one','a','需要比较光线。')
  beginRecent(a,'codex','one','b','地图配色测试通过了吗？')
  endRecent(a,'codex','one','b','之前的测试通过了。')
  const stage=history(a).find(x=>x.layer==='stage')
  assert.equal(stage.state,'pending')
  assert.match(stage.summary,/暂缓执行/)
})

test('an explicit handoff resumes the latest topic even after a past decision, without caching the handoff itself',async t=>{
  const {a,cli}=client(t)
  cli('mode','standard','--apply')
  const {beginRecent,endRecent,history,recall}=await import('../lib/recent.mjs')
  const now=Date.now()
  for(const [i,q] of ['我决定采用蓝色地图。','音量如何切换？'].entries()){
    beginRecent(a,'codex','thread-'+i,'a',q,now+i)
    endRecent(a,'codex','thread-'+i,'a','需要核对。',now+i)
  }
  const fresh={client:'codex',sid:'thread-0'}
  assert.match(recall(a,'接着上次',fresh,now+2),/音量/)
  assert.match(recall(a,'继续',fresh,now+2),/地图/)
  const before=history(a,now+2)
  for(const prompt of ['接着上次','上次聊到哪了？','继续之前','resume']){
    beginRecent(a,'codex','thread-2',prompt,prompt,now+3)
    endRecent(a,'codex','thread-2',prompt,'上次的话题。',now+3)
  }
  assert.deepEqual(history(a,now+4),before)
})

test('retention defaults to seven and fourteen days, with exact independent expiry and no recovery after expiry',async t=>{
  const {a,cli}=client(t)
  const {beginRecent,endRecent,history,cacheAction,recall}=await import('../lib/recent.mjs')
  const day=24*H,now=Date.now()
  assert.deepEqual(cli('status').retention,{shortDays:7,stageDays:14})
  cli('mode','standard','--apply')
  beginRecent(a,'codex','atlas','1','我决定采用蓝色地图。',now)
  endRecent(a,'codex','atlas','1','需要复核。',now)
  const [short,stage]=history(a,now+7*day-1)
  assert.equal(short.expires,now+7*day)
  assert.equal(stage.expires,now+14*day)
  assert.equal(history(a,now+7*day).length,1)
  cacheAction(a,'retention',{shortDays:21,apply:true},now+7*day)
  assert.equal(history(a,now+7*day)[0].layer,'stage')
  assert.ok(recall(a,'地图',{},now+14*day-1))
  assert.equal(recall(a,'地图',{},now+14*day),'')
})
test('retention can be set one field at a time before opting in, survives clear and does not affect another project',t=>{
  const {a,b,cli,run}=client(t)
  const file=path.join(path.dirname(databaseFile(a)),'recent.sqlite')
  const preview=cli('retention','--short-days','12')
  assert.equal(preview.applied,false)
  assert.deepEqual(preview.requestedRetention,{shortDays:12,stageDays:14})
  assert.equal(fs.existsSync(file),false)
  assert.equal(cli('retention','--short-days','12','--apply').mode,'strict')
  cli('retention','--stage-days','24','--apply')
  assert.deepEqual(cli('status').retention,{shortDays:12,stageDays:24})
  assert.deepEqual(cli('status','-p',b.id).retention,{shortDays:7,stageDays:14})
  for(const args of [[],['--short-days','0'],['--stage-days','1.5'],['--stage-days','1e2'],['--short-days','-1'],
    ['--short-days','999999999999'],['--short-days','3','--short-days','6'],['--mode','standard','--short-days','3']]){
    run('cli',['cache','retention',...args,'--apply'],'',a.root,1)
  }
  run('cli',['cache','clear','--stage-days','9','--apply'],'',a.root,1)
  assert.equal(cli('status').mode,'strict')
  cli('mode','standard','--apply')
  cli('clear','--apply')
  cli('mode','strict','--apply')
  assert.deepEqual(cli('status').retention,{shortDays:12,stageDays:24})
})
test('retention permits shorter stage life without dropping short topics early or rebuilding an expired stage',async t=>{
  const {a,cli}=client(t)
  const {beginRecent,endRecent,history,cacheAction}=await import('../lib/recent.mjs')
  const day=24*H,now=Date.now()
  cli('retention','--short-days','11','--stage-days','2','--apply')
  cli('mode','standard','--apply')
  beginRecent(a,'codex','one','a','我决定采用蓝色地图。',now)
  endRecent(a,'codex','one','a','待验证。',now)
  assert.equal(history(a,now+2*day-1).length,2)
  cacheAction(a,'compact',{apply:true},now+2*day)
  const [row]=history(a,now+10*day)
  assert.equal(row.layer,'short')
  assert.equal(row.expires,now+11*day)
  assert.deepEqual(history(a,now+11*day),[])
})
test('retention preview counts immediate expiry, refuses changed deadlines and applies from original timestamps',async t=>{
  const {a,cli}=client(t)
  const {beginRecent,endRecent,history,cacheAction}=await import('../lib/recent.mjs')
  const day=24*H,now=Date.now()
  cli('mode','standard','--apply')
  beginRecent(a,'codex','one','a','我决定采用蓝色地图。',now)
  endRecent(a,'codex','one','a','待验证。',now)
  const change={shortDays:2,stageDays:5,review:true}
  const preview=cacheAction(a,'retention',change,now+day)
  assert.deepEqual(preview.expiring,{short:0,stage:0})
  assert.throws(()=>cacheAction(a,'retention',{...change,apply:true,confirm:preview.confirm},now+2*day))
  const next=cacheAction(a,'retention',change,now+2*day)
  assert.deepEqual(next.expiring,{short:1,stage:0})
  assert.equal(history(a,now+2*day).length,2)
  cacheAction(a,'retention',{...change,apply:true,confirm:next.confirm},now+2*day)
  const [only]=history(a,now+2*day)
  assert.equal(only.layer,'stage')
  assert.equal(only.expires,now+5*day)
  assert.deepEqual(history(a,now+5*day),[])
})

test('legacy cache migration honors old expiry before using the seven-day default',async t=>{
  const {a,cli}=client(t)
  const {beginRecent,endRecent,history,cacheAction}=await import('../lib/recent.mjs')
  const now=Date.now(),day=24*H
  cli('mode','standard','--apply')
  for(const [i,q] of ['旧地图如何显示？','如何选择音量？'].entries()){
    const at=now-(4-2*i)*day
    beginRecent(a,'codex','s',String(i),q,at)
    endRecent(a,'codex','s',String(i),'待复核。',at)
  }
  const db=new DatabaseSync(path.join(path.dirname(databaseFile(a)),'recent.sqlite'))
  try{
    const legacy=JSON.parse(db.prepare('SELECT payload FROM recent').get().payload)
    delete legacy.retention
    db.prepare('UPDATE recent SET payload=?').run(JSON.stringify(legacy))
  }finally{db.close()}
  const current=history(a,now)
  assert.equal(current.length,1)
  assert.match(current[0].summary,/音量/)
  assert.equal(current[0].expires,now+5*day)
  assert.deepEqual(cacheAction(a,'status',{},now).retention,{shortDays:7,stageDays:14})
})
