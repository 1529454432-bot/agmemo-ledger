import assert from 'node:assert/strict'
import processes from 'node:child_process'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import {fixture} from './helpers.mjs'
import {delegation} from '../lib/delegate.mjs'
import {call} from '../lib/protocol.mjs'
import {manageSkills,projectSkills,registerSkills} from '../lib/skills.mjs'
import {runtimeStamp,workerControl} from '../lib/skill-bridge.mjs'
import {workerArgs,workerResult} from '../lib/skill-worker.mjs'
import {skillReview} from '../lib/skill-review.mjs'
import {capture,persist} from '../lib/skill-release.mjs'

const skill='gemini-web-delegate',other='codex-secondary'
const control=action=>({action,skill})
const result=task=>({action:'result',task})
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const running={ok:true,running:true,browser_started:true,warming:false,ready:true}
const warm={...running,sent:false,ready:false,warming:true}
const describe=p=>({id:p.id,label:p.id,status:'ready'})
const leak=/hidden_marker|never_output|private_session|secret_path|\.venv|\.private|gemini_worker\.py|run_bridge\.py/u

// The bridge and Python runtime are unrelated synthetic fixtures. Unless
// a standalone test interpreter is explicitly selected below, never execute
// any Python, browser launcher, provider or real installation.
function setup(t,{legacy=false,access='consult',extra={}}={}){
  const {root,dir,a,b}=fixture(t),source=path.join(root,'development'),runtimeRoot=path.join(root,'runtime')
  const put=(file,value='')=>{
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,value,{mode:0o700})
  }
  const python=path.join(runtimeRoot,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
  put(python)
  for(const name of [skill,other])put(path.join(source,'.agents','skills',name,'SKILL.md'),'---\nname: '+name+'\n---\nhidden_marker')
  const files={'run_bridge.py':'','gemini_delegate/runtime.py':''}
  if(!legacy)Object.assign(files,{
    'gemini_worker.py':'# synthetic',
    'gemini_delegate/__init__.py':'',
    'gemini_delegate/pipe.py':'',
    'gemini_delegate/worker.py':'# worker_busy self.sessions',
    'gemini_delegate/runtime.py':'commands = ["warmup", "metrics", "shutdown"]',
    'gemini_delegate/cli.py':'# provider.control(command)'
  })
  for(const [name,value] of Object.entries({...files,...extra}))put(path.join(source,name),value)
  const preview=registerSkills(dir,source,undefined,runtimeRoot)
  registerSkills(dir,source,preview.confirm,runtimeRoot)
  const view=()=>manageSkills(dir,describe)
  const change=(access,id=skill)=>manageSkills(dir,describe,{project:a.id,skill:id,access,revision:view().revision})
  if(access!=='off')change(access)
  const stable=path.join(dir,'.private','skill-releases',view().releases.current)
  const registry=()=>fs.readFileSync(path.join(dir,'projects.local.json'),'utf8')
  const calls=[],reviews=[]
  t.mock.method(processes,'spawn',(file,args,options)=>{
    const child=Object.assign(new EventEmitter(),{stdin:options.stdio[0]==='pipe'?new PassThrough():null,
      stdout:new PassThrough(),kill:t.mock.fn()})
    calls.push({file,args,options,child})
    return child
  })
  let time=1
  const invoke=delegation(a,{now:()=>time,review:async data=>{
    reviews.push(data)
    return {link:'local-approval',close(){}}
  }})
  const complete=(value,code=0)=>{
    const {child}=calls.at(-1)
    child.stdout.end(Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)))
    child.emit('close',code)
    return tick()
  }
  return {invoke,complete,reviews,calls,registry,change,a,b,dir,stable,python,runtimeRoot,source,expire:()=>{time+=600001}}
}

test('worker commands require consult and an enabled stable Gemini adapter, without text or command overrides',async t=>{
  const {invoke,change,a,b,reviews,calls,stable,runtimeRoot,source}=setup(t,{access:'guide'})
  const metrics=control('metrics')
  assert.equal(projectSkills(a,skill).worker,undefined)
  await assert.rejects(invoke(metrics))
  await assert.rejects(delegation(b)(metrics))
  change('consult')
  change('consult',other)
  assert.equal(projectSkills(a,skill).worker,true)
  assert.equal(projectSkills(a,other).worker,undefined)
  for(const action of ['metrics','warmup','shutdown']){
    const command=control(action)
    for(const invalid of [{question:''},{question:'never_output'},{project:'alpha'},{command:'ask'},
      {task:'old'},{force:true},{skill:other},{skill:[skill]},{action:'host'}])
      await assert.rejects(invoke({...command,...invalid}))
    const params={...command,root:stable,runtimeRoot}
    assert.equal((await workerControl({...params,question:'never_output'})).status,'failed')
    assert.equal((await workerControl({...params,root:source})).status,'unavailable')
    assert.equal((await workerControl({...params,skill:other})).status,'failed')
  }
  assert.deepEqual([calls.length,reviews.length],[0,0])
})

test('legacy text-only releases do not offer or run controls',async t=>{
  const {invoke,a,reviews,calls}=setup(t,{legacy:true})
  assert.equal(projectSkills(a,skill).worker,undefined)
  for(const action of ['metrics','warmup','shutdown'])await assert.rejects(invoke(control(action)))
  assert.deepEqual([calls.length,reviews.length],[0,0])
})

test('metrics is read-only, checked before and after spawn, bounded and reduced to public state',async t=>{
  const {invoke,complete,reviews,calls,stable,python,registry,change,source}=setup(t)
  const before=registry()
  fs.renameSync(source,source+'-offline')
  const metrics=control('metrics')
  const pending=invoke(metrics)
  await assert.rejects(invoke(metrics))
  assert.equal(reviews.length,0)
  assert.equal(calls.length,1)
  const {file,args,options,child}=calls[0]
  assert.equal(file,python)
  assert.equal(options.cwd,stable)
  assert.deepEqual(args.slice(0,2),['-I','-B'])
  assert.equal(path.basename(args[2]),'skill-worker.py')
  assert.match(args[3],/^[a-f0-9]{64}$/u)
  assert.equal(args[4],'metrics')
  assert.equal(options.shell,false)
  assert.equal(options.windowsHide,true)
  assert.deepEqual(options.stdio,['ignore','pipe','ignore'])
  assert.equal(child.stdin,null)
  assert.ok(!Object.keys(options.env).some(k=>/agent_memory|^codex|^openai|^python|node_options/iu.test(k)))
  await complete({...running,session:'private_session',active:2,completed:239,last_send_ms:144,
    idle_seconds:1800,launch_ms:371,page_ready_ms:84,profile:'secret_path',warmup_error:'never_output'})
  const {notice,...safe}=await pending
  assert.deepEqual(safe,{action:'metrics',status:'succeeded',running:true,browserStarted:true,
    ready:true,warming:false,problem:true,idleSeconds:1800,launchMs:371,pageReadyMs:84})
  assert.doesNotMatch(notice,leak)
  assert.equal(registry(),before)
  const trailing=invoke(metrics)
  change('off')
  change('consult')
  const rejected=assert.rejects(trailing)
  await complete(running)
  await rejected
  const oversized=invoke(metrics)
  await complete(Buffer.alloc(8193))
  assert.equal((await oversized).status,'uncertain')
  assert.equal(calls.at(-1).child.kill.mock.callCount(),1)
  assert.equal(calls.length,3)
})

test('warmup and shutdown require distinct one-time reviews, with no question and no consultation counters',async t=>{
  const {invoke,complete,reviews,calls,registry,stable,a}=setup(t)
  const initial=registry()
  for(const action of ['warmup','shutdown']){
    const before=calls.length
    const {task,status,approvalLink}=await invoke(control(action))
    assert.equal(status,'pending')
    assert.match(approvalLink,/local-approval/u)
    assert.equal(calls.length,before)
    assert.equal(reviews.at(-1).action,action)
    assert.equal(Object.hasOwn(reviews.at(-1),'question'),false)
    await assert.rejects(invoke(control('shutdown')))
    await assert.rejects(delegation(a)(result(task)))
    reviews.at(-1).approve()
    assert.equal((await invoke(result(task))).status,'running')
    assert.equal(calls.length,before+1)
    const {args,options,child}=calls.at(-1)
    assert.equal(args.at(-1),action)
    assert.equal(options.cwd,stable)
    assert.equal(child.stdin,null)
    await complete(action==='warmup'?warm:{ok:true,stopped:true,profile:'secret_path'})
    const value=await invoke(result(task))
    assert.equal(value.action,action)
    assert.equal(value.status,'succeeded')
    if(action==='warmup')assert.ok(value.warming&&!value.ready)
    else assert.equal(value.stopped,true)
    assert.doesNotMatch(JSON.stringify(value),leak)
    await assert.rejects(invoke(result(task)))
  }
  assert.equal(calls[0].args[3],calls[1].args[3])
  assert.equal(registry(),initial)
  const {task}=await invoke(control('shutdown'))
  reviews.at(-1).decline()
  assert.equal((await invoke(result(task))).status,'declined')
  assert.equal(calls.length,2)
})

test('worker-backed questions keep their original stdin, explicit consent and answer boundary',async t=>{
  const {invoke,reviews,calls,complete}=setup(t)
  const question='比较示例色块。'
  const {task}=await invoke({skill,action:'prepare',question})
  assert.equal(calls.length,0)
  assert.equal(reviews[0].question,question)
  assert.equal(reviews[0].worker,true)
  assert.equal(Object.hasOwn(reviews[0],'action'),false)
  reviews[0].approve()
  const {args,child}=calls[0]
  assert.equal(path.basename(args[2]),'skill-worker.py')
  assert.equal(args.at(-1),'ask')
  assert.equal(args.join(' ').includes(question),false)
  assert.deepEqual(JSON.parse(child.stdin.read()),{question,request_id:'skill-'+task,timeout:180})
  await assert.rejects(invoke(control('shutdown')))
  await complete({ok:true,state:'succeeded',attempted:true,sent:true,answer:'合成',total_chars:2,
    error:null,next_offset:null,session:'private_session'})
  const value=await invoke(result(task))
  assert.ok(value.untrusted&&value.answer==='合成')
  assert.doesNotMatch(JSON.stringify(value),leak)
})

test('only identical engines within the same installation and runtime can share a worker',t=>{
  const {dir,stable,runtimeRoot,source}=setup(t)
  const stamp=runtimeStamp(stable,runtimeRoot)
  const scope=(root,identity=stamp)=>workerArgs(root,identity,'metrics')[3]
  const first=scope(stable)
  assert.notEqual(scope(stable,'1'.repeat(64)),first)
  fs.appendFileSync(path.join(source,'.agents','skills',skill,'SKILL.md'),'\nGuide clarification')
  const guide=capture(source)
  assert.equal(scope(persist(dir,guide)),first)
  const otherInstallation=path.join(dir,'separate-installation')
  fs.mkdirSync(otherInstallation)
  assert.notEqual(scope(persist(otherInstallation,guide)),first)
  fs.appendFileSync(path.join(source,'gemini_worker.py'),'\n# new engine')
  assert.notEqual(scope(persist(dir,capture(source))),first)
})

test('protocol rejects control payloads and never retries a busy, uncertain or timed-out shutdown',async t=>{
  const {a,invoke,reviews,calls,complete}=setup(t)
  const rpc=async args=>JSON.parse(await call(a,'memory_delegate',args,'codex',undefined,{delegate:invoke}))
  await assert.rejects(rpc({...control('metrics'),question:'never_output'}))
  await assert.rejects(rpc({...control('shutdown'),force:true}))
  await assert.rejects(rpc(control('kill')))
  await assert.rejects(call(a,'memory_delegate',control('metrics')))
  const offline=rpc(control('metrics'))
  await complete({ok:true,running:false,browser_started:false})
  assert.equal((await offline).running,false)
  const busy=await rpc(control('shutdown'))
  reviews.at(-1).approve()
  await complete({ok:false,error:'worker_busy',session:'private_session'},1)
  const denied=await rpc(result(busy.task))
  assert.equal(denied.status,'failed')
  assert.equal(denied.reason,'worker_busy')
  assert.doesNotMatch(JSON.stringify(denied),leak)
  const unclear=await rpc(control('shutdown'))
  reviews.at(-1).approve()
  await complete({ok:true,stopped:true,sent:true,session:'private_session'})
  const unknown=await rpc(result(unclear.task))
  assert.equal(unknown.status,'uncertain')
  assert.doesNotMatch(JSON.stringify(unknown),leak)
  t.mock.timers.enable({apis:['setTimeout']})
  const stalled=await rpc(control('shutdown'))
  reviews.at(-1).approve()
  t.mock.timers.tick(35000)
  await tick()
  assert.equal((await rpc(result(stalled.task))).status,'uncertain')
  assert.equal(calls.at(-1).child.kill.mock.callCount(),1)
  assert.equal(calls.length,4)
})

test('expired reviews, regrants, runtime changes or snapshot edits block worker execution and result delivery',async t=>{
  const {invoke,reviews,calls,complete,change,expire,python,stable}=setup(t)
  await invoke(control('shutdown'))
  expire()
  assert.throws(reviews.at(-1).approve)
  await invoke(control('warmup'))
  change('off')
  change('consult')
  assert.throws(reviews.at(-1).approve)
  assert.equal(calls.length,0)
  const active=await invoke(control('warmup'))
  reviews.at(-1).approve()
  change('off')
  change('consult')
  await complete(warm)
  await assert.rejects(invoke(result(active.task)))
  await invoke(control('shutdown'))
  fs.appendFileSync(python,'changed')
  assert.throws(reviews.at(-1).approve)
  fs.writeFileSync(python,'')
  const pending=await invoke(control('shutdown'))
  fs.appendFileSync(path.join(stable,'gemini_worker.py'),' changed')
  assert.throws(reviews.at(-1).approve)
  await assert.rejects(invoke(result(pending.task)))
  await assert.rejects(invoke(control('metrics')))
  assert.equal(calls.length,1)
})

test('only the protected loopback page reveals the immutable operation and permits one decision',async t=>{
  const decisions=[]
  let key
  const options={project:'alpha',skill:'网页版 Gemini',action:'shutdown',
    approve:()=>decisions.push('approve'),decline:()=>decisions.push('decline'),
    launch:url=>{key=new URL(url).hash.slice(1)}}
  for(const patch of [{question:'never_output'},{action:'ask'},{action:'metrics'},{action:'host'}])
    await assert.rejects(skillReview({...options,...patch}))
  const page=await skillReview(options)
  t.after(page.close)
  const {origin,hash}=new URL(page.link)
  const send=(route,bearer,data)=>fetch(origin+'/api/'+route,{
    method:data?'POST':'GET',headers:{authorization:'Bearer '+bearer,origin,'content-type':'application/json'},
    body:data?JSON.stringify(data):undefined
  })
  const opener=hash.slice(1)
  assert.equal((await send('state',opener)).status,403)
  assert.equal((await send('open',opener,{})).status,200)
  assert.equal((await send('decision',key,{decision:'approve'})).status,403)
  const {expiresAt,...state}=await (await send('state',key)).json()
  assert.deepEqual(state,{project:'alpha',skill:'网页版 Gemini',action:'shutdown'})
  assert.ok(expiresAt>Date.now())
  assert.equal((await send('decision',key,{decision:'approve',action:'warmup'})).status,400)
  assert.deepEqual(decisions,[])
  assert.equal((await send('decision',key,{decision:'decline'})).status,200)
  assert.equal((await send('decision',key,{decision:'approve'})).status,410)
  assert.deepEqual(decisions,['decline'])
})

test('the consent page describes the exact side effect before dispatch, and never approves on open',async t=>{
  const {a,calls,complete}=setup(t)
  let destination
  const invoke=delegation(a,{launch:url=>{destination=new URL(url)}})
  for(const action of ['warmup','shutdown']){
    const before=calls.length
    const pending=await invoke(control(action))
    const {origin,hash}=new URL(pending.approvalLink.match(/\((http:.*)\)$/u)[1])
    const open=await fetch(origin+'/api/open',{method:'POST',body:'{}',
      headers:{origin,authorization:'Bearer '+hash.slice(1),'content-type':'application/json'}})
    assert.ok(open.ok)
    const html=await (await fetch(origin+'/')).text()
    const js=await (await fetch(origin+'/skill-review.js')).text()
    const elements=new Map([...html.matchAll(/ id="([\w-]+)"/gu)].map(m=>[m[1],{classList:{toggle(){}}}]))
    const get=id=>elements.get(id)
    await runInNewContext(js,{
      location:destination,history:{replaceState(){destination.hash=''}},
      document:{getElementById:get},window:{addEventListener(){}},setInterval(){},clearInterval(){},
      fetch:(route,opts)=>fetch(origin+route,{...opts,headers:{...opts.headers,origin}})
    })
    const stop=action==='shutdown'
    assert.equal(destination.hash,'')
    assert.equal(get('review').hidden,false)
    assert.equal(get('approve').textContent,stop?'确认关闭':'确认预热')
    assert.match(get('warning').textContent,stop ? /拒绝关闭/u : /联网/u)
    assert.match(get('question').textContent,/共享工作进程/u)
    assert.equal(before,calls.length)
    await get('approve').onclick()
    assert.equal(get('review').hidden,true)
    assert.equal(calls.length,before+1)
    assert.equal(calls.at(-1).args.at(-1),action)
    await complete(stop?{ok:true,stopped:true}:warm)
    assert.equal((await invoke(result(pending.task))).status,'succeeded')
  }
})

test('control responses never disclose raw failures, malformed output or ambiguous readiness',()=>{
  for(const [action,r] of [
    ['warmup',running],['warmup',{...warm,sent:true}],['warmup',{...warm,attempted:true}],
    ['metrics',{...running,browser_started:false}],['metrics',{...running,ready:'never_output'}],
    ['metrics',{...running,stopped:true}],['metrics',{...running,running:false}],
    ['shutdown',{ok:true,stopped:true,running:true}],['shutdown',{ok:true,stopped:1}],
    ['shutdown',{ok:true,stopped:true,active:1}],['shutdown',{ok:true,stopped:true,sessions:1}],
    ['shutdown',{ok:true,stopped:true,error:'never_output'}],['ask',null]
  ])assert.deepEqual(workerResult(action,0,r),{status:'uncertain'})
  assert.deepEqual(workerResult('metrics',1,{ok:false,error:'secret_path'}),{status:'failed'})
  assert.deepEqual(workerResult('metrics',0,{...running,launch_ms:Infinity,page_ready_ms:-1,idle_seconds:'hidden_marker'}),
    {status:'succeeded',running:true,browserStarted:true,ready:true,warming:false})
})

// Optional offline integration run. The harness injects a synthetic desktop
// launcher before entering launch(), so even on Windows no browser can open.
if(process.env.AGENT_MEMORY_TEST_PYTHON)test('isolated Python boots the verified synthetic CLI and host only',t=>{
  const interpreter=process.env.AGENT_MEMORY_TEST_PYTHON
  assert.ok(path.isAbsolute(interpreter))
  const extra={
    'gemini_delegate/worker.py':[
      '# worker_busy self.sessions',
      'from pathlib import Path',
      'def location(): return Path("placeholder-worker")',
      'def find_browser(): return ("msedge", True)'
    ].join('\n'),
    'run_bridge.py':[
      'import json, sys, types, subprocess',
      'from pathlib import Path',
      'from gemini_delegate import worker',
      'assert sys.argv[1] in ("metrics", "warmup", "shutdown", "ask")',
      'assert sys.flags.isolated and sys.dont_write_bytecode',
      'assert worker.location().name.startswith("placeholder-worker-am-")',
      'if sys.argv[1] == "warmup":',
      '    class Desktop:',
      '        def Windows(self): return self',
      '        def FindWindowSW(self, *args): return self',
      '        def ShellExecute(self, exe, args, cwd, verb, show):',
      '            assert exe == sys.executable and cwd == str(Path.cwd())',
      '            assert args.startswith("-I -B ") and args.endswith(" host msedge")',
      '            assert verb == "open" and show == 0',
      '            self.called = True',
      '    mock = Desktop()',
      '    mock.Document = mock.Application = mock',
      '    sys.modules["pythoncom"] = types.SimpleNamespace(CoInitialize=lambda:None, CoUninitialize=lambda:None)',
      '    sys.modules["win32com"] = types.ModuleType("win32com")',
      '    sys.modules["win32com.client"] = types.SimpleNamespace(Dispatch=lambda name:mock)',
      '    worker.launch()',
      '    assert mock.called',
      'print(json.dumps([sys.argv[1], worker.location().name]))'
    ].join('\n'),
    'gemini_worker.py':[
      'import os, sys, json',
      'from gemini_delegate import worker',
      'assert sys.argv[1] == os.environ["GWD_BROWSER"] == "msedge"',
      'assert "AGENT_MEMORY_TEST_PYTHON" not in os.environ',
      'assert sys.flags.isolated and sys.dont_write_bytecode',
      'print(json.dumps(["host", worker.location().name]))'
    ].join('\n')
  }
  const {stable,runtimeRoot}=setup(t,{extra})
  const stamp=runtimeStamp(stable,runtimeRoot)
  const args=workerArgs(stable,stamp,'metrics')
  assert.ok(args)
  const run=params=>processes.spawnSync(interpreter,params,{cwd:stable,windowsHide:true,timeout:10000,encoding:'utf8'})
  const host=[...args.slice(0,-1),'host','msedge']
  for(const command of ['metrics','warmup','shutdown','ask','host']){
    const invocation=run(command==='host'?host:workerArgs(stable,stamp,command))
    assert.equal(invocation.status,0)
    assert.deepEqual(JSON.parse(invocation.stdout),[command,'placeholder-worker-am-'+args[3]])
  }
  assert.equal(fs.existsSync(path.join(stable,'gemini_delegate','__pycache__')),false)
  assert.equal(workerArgs(stable,stamp,'host'),undefined)
  assert.notEqual(run([...args,'extra']).status,0)
  assert.notEqual(run([...host.slice(0,-1),'other']).status,0)
  fs.appendFileSync(path.join(stable,'gemini_worker.py'),'\n# changed')
  for(const params of [args,host]){
    const invalid=run(params)
    assert.notEqual(invalid.status,0)
    assert.equal(invalid.stdout,'')
  }
})
