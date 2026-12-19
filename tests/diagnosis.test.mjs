import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {runInNewContext} from 'node:vm'
import {fixture,client} from './helpers.mjs'
import {pair,result} from './batch-client.mjs'
import {receipt,recentReports,update} from '../lib/turns.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {explain} from '../lib/rejections.mjs'
import {insights} from '../lib/quality.mjs'

const fault={kind:'verified',title:'空序列截断问题',target:'mistakes',ref:'proof.md',source:'对照样例',
  summary:'复现空序列输入后列表截断，定位到末行的错误判断。'}
const issue='已复现空序列输入失败，已定位到具体根因。'
const request=body=>({op:'writeback',request:JSON.stringify(body)})
function user(t){
  const f=fixture(t),{a,run}=f
  let n=0
  const file=path.join(a.root,fault.ref)
  fs.writeFileSync(file,fault.summary)
  const hook=(event,opts)=>JSON.parse(run('hooks',['--project','alpha'],JSON.stringify({
    cwd:a.root,turn_id:'ticket'+n,session_id:'private-synthetic-label',hook_event_name:event,...opts})))
  const start=prompt=>{n++;return hook('UserPromptSubmit',{prompt})}
  const stop=(text,repeat=false)=>hook('Stop',{last_assistant_message:text,stop_hook_active:repeat})
  const missed=()=>{
    start('请修复空序列错误。')
    assert.equal(stop(issue).decision,'block')
    stop(issue,true)
  }
  const pre=tool_input=>hook('PreToolUse',{tool_name:'mcp__agent_memory__memory_record',tool_input,tool_use_id:'try'})
  return {...f,file,start,stop,missed,pre}
}

test('recent activity distinguishes an empty Codex interruption from open, superseded and uncertain turns',t=>{
  const {a,b,start,hook,before}=pair(t,'codex')
  start()
  const first=recentReports(a)[0]
  assert.equal(first.activity,'open')
  hook('Interrupt')
  const [closed]=recentReports(a)
  assert.equal(closed.id,first.id)
  assert.deepEqual([closed.activity,closed.status,closed.closed,closed.items,closed.samples],['interrupted','unknown',true,[],[]])
  assert.equal(receipt(a).outcome.activity,'interrupted')
  assert.equal(writebackStatus(a).insights.unknown,1)
  assert.deepEqual(recentReports(b),[])

  start()
  const second=recentReports(a)[0]
  assert.equal(second.activity,'open')
  assert.equal(recentReports(a).find(r=>r.id===first.id).activity,'interrupted')
  start()
  assert.equal(recentReports(a).find(r=>r.id===second.id).activity,undefined)
  hook('Stop',{error:true})
  assert.equal(recentReports(a)[0].activity,undefined)
  start()
  hook('Interrupt')
  assert.equal(recentReports(a)[0].activity,'interrupted')
  // Old data has no explicit marker. Stop counters span the session and
  // cannot distinguish an earlier Stop from a current error.
  update(a,'codex:sandbox',s=>{delete s.outcome.interrupted})
  assert.equal(recentReports(a)[0].activity,undefined)
  start(undefined,'legacy')
  hook('Interrupt')
  update(a,'codex:legacy',s=>{delete s.outcome.interrupted})
  assert.equal(recentReports(a)[0].activity,'interrupted')
  assert.equal(receipt(a).outcome.activity,undefined)

  start(undefined,'preview')
  assert.deepEqual(before(result),{})
  assert.equal(recentReports(a)[0].activity,undefined)
  hook('Interrupt')
  assert.equal(recentReports(a)[0].activity,undefined)

  start(undefined,'uncertain')
  const live=recentReports(a)[0]
  for(const [key,value] of Object.entries({pending:{},inspect:{},attempts:1,lastPreAt:live.at,startCounts:null})){
    const previous=update(a,'codex:uncertain',s=>{const prev=s[key];s[key]=value;return prev})
    assert.equal(recentReports(a)[0].activity,undefined)
    update(a,'codex:uncertain',s=>{s[key]=previous})
  }
  assert.equal(recentReports(a)[0].activity,'open')
})

// Exercise the browser script's rendering and filter callbacks with a
// minimal DOM. Health checks never reach the network in this fixture.
function receiptView(w){
  const noop=()=>{}
  const el=(tagName,cls,...childNodes)=>({tagName,cls,childNodes,classList:{add:noop,remove:noop},setAttribute:noop,
    append(...kids){childNodes.push(...kids)},prepend(...kids){childNodes.unshift(...kids)},
    replaceChildren(...kids){childNodes.splice(0,childNodes.length,...kids)},
    get text(){return childNodes.map(x=>x?.text??x).join(' ')}})
  const workspace=el('main'),search={}
  const data={writeback:w,recent:[],versions:[],receipt:{},cache:{mode:'strict'}}
  const script=fs.readFileSync(new URL('../ui/writeback.js',import.meta.url),'utf8')
  const panel=runInNewContext(script+'\n;writebackPanel',{el,data,search,group:'',nav:workspace,document:{body:workspace,querySelector:noop},
    $:()=>workspace,render:()=>panel.render(),stamp:String,button:text=>el('button','',text),empty:text=>el('p','',text),
    Option:class{},categories:{},modes:{},clients:{codex:'Codex'},kinds:{},projectRoute:'',secret:'',fetch:async()=>({ok:false}),
    diagnostics:noop,settings:noop,categorySettings:noop})
  const nodes=node=>[node,...node.childNodes.filter(c=>c?.childNodes).flatMap(nodes)]
  panel.open('trends')
  const trends=workspace.text
  return (filter='',query='',id=null)=>{
    panel.open('all',id)
    const select=nodes(workspace).find(n=>n.tagName==='select')
    search.value=query
    select.value=filter
    select.onchange()
    const rows=nodes(workspace).filter(n=>n.cls==='wb-event org-box')
    return {text:workspace.text,trends,ids:rows.map(n=>n.id.slice('diagnosis-'.length)),card:id=>rows.find(n=>n.id==='diagnosis-'+id).text}
  }
}

test('receipt labels, groups and search separate interruptions, unfinished turns, failures and input limits',t=>{
  const {a}=fixture(t)
  const w=writebackStatus(a)
  const base={client:'codex',status:'unknown',closed:true,items:[],at:Date.now()}
  w.recent=[
    {id:'paused',activity:'interrupted'},{id:'active',closed:false,activity:'open'},{id:'uncertain'},
    {id:'error',activity:'interrupted',failures:[{stage:'preview',help:explain('TOOL_ERROR')}]},
    {id:'private',status:'blocked',inputBlocked:'SENSITIVE_INPUT',help:explain('SENSITIVE_INPUT',undefined,undefined,undefined,'contact')},
    {id:'restricted',status:'blocked',inputBlocked:'NO_WRITE',help:explain('NO_WRITE')},
    {id:'refused',status:'blocked',inputBlocked:'NO_WRITE',refusal:'READ_ONLY',refusalStage:'preview',help:explain('READ_ONLY')}
  ].map(r=>({...base,...r}))
  w.insights=insights(w.recent)
  const view=receiptView(w),all=view()
  assert.match(all.trends,/1 轮中断且无写回记录 · 2 轮回执不完整/)
  assert.match(all.text,/中断且无写回记录 · 1 条/)
  assert.match(all.text,/回执不完整 · 1 条/)
  assert.match(all.card('paused'),/中断/)
  assert.match(all.card('active'),/任务可能仍在进行/)
  assert.match(all.card('error'),/AM_TOOL_ERROR/)
  assert.match(all.card('private'),/输入检查 · AM_SENSITIVE_INPUT/)
  assert.match(all.card('private'),/疑似联系方式/)
  assert.match(all.card('restricted'),/输入检查 · AM_NO_WRITE/)
  assert.match(all.card('refused'),/预览 · AM_READ_ONLY/)
  assert.doesNotMatch(all.card('refused'),/输入检查/)
  assert.deepEqual(view('interrupted').ids,['paused'])
  assert.deepEqual(view('open').ids,['active'])
  assert.deepEqual(view('unknown').ids,['uncertain','error'])
  assert.deepEqual(view('','回执不完整').ids,['uncertain','error'])
  assert.deepEqual(view('','无写回记录').ids,['paused'])
  assert.deepEqual(view('','AM_SENSITIVE_INPUT').ids,['private'])
  assert.doesNotMatch(view('','','paused').card('paused'),/回执不完整/)
  assert.match(view('','','uncertain').card('uncertain'),/回执不完整，无需判断/)
})

test('weak association creates a warning while empty and unsafe references remain blocked',t=>{
  const {a,file,start,stop,pre}=user(t)
  fs.writeFileSync(file,'画布上有三个红色图形。')
  start('为什么列表会被截断？')
  assert.deepEqual(pre(fault),{})
  assert.ok(receipt(a).outcome.items[0].risks.includes('SOURCE_UNRELATED'))
  stop('')
  for(const [body,code] of [['','INVALID_REFERENCE'],['密码=FAKE_CONTENT','SENSITIVE_RECORD']]){
    fs.writeFileSync(file,body)
    start('为什么列表会被截断？')
    assert.match(JSON.stringify(pre(fault)),new RegExp('AM_'+code))
    assert.deepEqual(stop(issue),{})
    assert.equal(receipt(a).outcome.status,code==='SENSITIVE_RECORD'?'blocked':'review')
  }
  fs.writeFileSync(file,fault.summary)
  start('为什么列表被截断？')
  assert.deepEqual(pre(fault),{})
})

test('software, learning and writing select project-specific verified outcomes and leave ordinary questions alone',async t=>{
  const {a,b,run,start,pre,stop}=user(t)
  const {send,apply}=await client(t,a)
  for(const [category,question,summary] of [
    ['software','构造最小复现用例。','通过最小复现定位到空序列截断的根因。'],
    ['learning','订正这一组错题。','逐题订正后发现负号遗漏，复算结果一致。'],
    ['writing','统一本章术语。','逐条校对后确认本章名词与术语表一致。']
  ]){
    const before=(await send()).cache
    await apply({op:'category',category})
    const state=await send()
    assert.equal(state.category,category)
    assert.equal(state.cache.mode,before.mode)
    assert.equal(JSON.parse(run('cli',['category','status','-p',b.id])).category,'general')
    fs.writeFileSync(path.join(a.root,fault.ref),summary)
    assert.match(JSON.stringify(start(question)),/verified/)
    assert.deepEqual(pre({...fault,summary}),{})
    stop('')
    start('你觉得写哪种更好？')
    assert.match(JSON.stringify(pre({...fault,summary,target:'decisions'})),/AM_QUESTION/)
    stop('')
    start('只读。'+question)
    assert.match(JSON.stringify(pre({...fault,summary})),/AM_READ_ONLY/)
  }
})

test('a missed outcome survives later turns as metadata, needs human evidence, preview and current confirmation',async t=>{
  const {a,b,file,start,stop,missed}=user(t)
  const {send}=await client(t,a),other=await client(t,b)
  const original=fs.readFileSync(path.join(a.root,'memory/mistakes.md'))
  missed()
  start('什么是几何数列？')
  stop('普通解释。')
  const state=await send()
  assert.ok(state.writeback)
  const {recent,pending}=state.writeback
  assert.equal(recent.length,2)
  assert.equal(recent[0].status,'skipped')
  assert.equal(recent[1].status,'missed')
  assert.equal(pending,1)
  assert.doesNotMatch(JSON.stringify(recent),/空序列|private-synthetic|ticket|\.md|普通解释/)
  const item=recent[1].items[0]
  assert.equal(item.target,'mistakes')
  const action=request({action:'record',id:item.id,entry:fault})
  const plan=await send(action)
  assert.match(plan.preview,/空序列截断问题/)
  assert.deepEqual(fs.readFileSync(path.join(a.root,'memory/mistakes.md')),original)
  await assert.rejects(other.send({...action,confirm:plan.confirm}))
  await assert.rejects(send(request({action:'record',id:item.id,entry:{...fault,kind:'request'}})))
  await assert.rejects(send(request({action:'record',id:item.id,entry:{...fault,target:'progress'}})))
  fs.writeFileSync(file,'此文档只列出颜色名称')
  await assert.rejects(send({...action,confirm:plan.confirm}))
  fs.writeFileSync(file,fault.summary)
  const saved=await send({...action,confirm:(await send(action)).confirm})
  assert.equal(saved.status,'saved')
  const after=await send()
  assert.equal(after.writeback.pending,0)
  assert.equal(after.writeback.recent[1].items[0].version,saved.version)
  assert.ok(after.notes.some(n=>n.title===fault.title))
  await assert.rejects(send({...action,confirm:plan.confirm}))
})

test('manager dismissals resolve only the addressed candidate and historical backfill never bypasses duplicate checks',async t=>{
  const {a,missed}=user(t)
  missed()
  const {send,apply}=await client(t,a)
  const state=await send()
  assert.ok(state.writeback)
  const id=state.writeback.recent[0].items[0].id
  const dismiss=request({action:'dismiss',id})
  const stale=await send(dismiss)
  await apply(dismiss)
  await assert.rejects(send({...dismiss,confirm:stale.confirm}))
  assert.equal((await send()).writeback.recent[0].items[0].status,'skipped')
  const manual=request({action:'record',entry:fault})
  await apply(manual)
  await assert.rejects(send(manual),/已有|重复|相近/)
  await assert.rejects(send(request({action:'record',entry:{...fault,ref:'../other.md'}})))
  assert.equal((await send()).notes.filter(x=>x.title===fault.title).length,1)
})

test('per-project review rules need a current preview, bound limits and never loosen a privacy decision',async t=>{
  const {a,b,run,start,pre,stop}=user(t)
  const {send,apply}=await client(t,a)
  const settings=values=>request({action:'settings',values})
  const config=(await send()).writeback.settings
  assert.equal(config.taskMinutes,60)
  assert.equal(config.maxEntries,0)
  assert.equal(config.auditEnabled,false)
  const change=settings({maxEntries:1,taskMinutes:20,reviewOnly:['mistakes']})
  const plan=await send(change)
  await assert.rejects(send({...settings({maxEntries:4}),confirm:plan.confirm}))
  for(const fields of [...[-1,1.5,'0',null,false,Number.MAX_SAFE_INTEGER+1].map(maxEntries=>({maxEntries})),
    {taskMinutes:1.5},{reviewOnly:['profile']},{auditEnabled:1},{allowReadOnly:true}]){
    await assert.rejects(send(settings(fields)))
  }
  await apply(change)
  await assert.rejects(send({...change,confirm:plan.confirm}))
  const read=p=>JSON.parse(run('cli',['writeback','status','-p',p.id])).settings
  assert.deepEqual(read(a),{...config,maxEntries:1,taskMinutes:20,reviewOnly:['mistakes']})
  await apply(settings({maxEntries:25}))
  assert.equal(read(a).maxEntries,25)
  const reset=settings({maxEntries:0})
  const preview=await send(reset)
  assert.match(preview.preview,/25 项/)
  assert.match(preview.preview,/不限量/)
  assert.equal(read(a).maxEntries,25)
  await apply(reset)
  assert.deepEqual(read(a),{...config,taskMinutes:20,reviewOnly:['mistakes']})
  assert.deepEqual(read(b),config)
  start('为什么输入会被截断？')
  assert.deepEqual(stop(issue),{})
  assert.equal(receipt(a).outcome.items[0].reason,'rule')
  start('请检查空序列分支。')
  assert.match(JSON.stringify(pre(fault)),/AM_RULE_FILTERED/)
  stop('')
  start('请检查空序列，不要记录。')
  assert.match(JSON.stringify(pre(fault)),/AM_NO_WRITE/)
})
