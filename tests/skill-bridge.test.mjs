import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import processes from 'node:child_process'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {fixture} from './helpers.mjs'
import {bridgeReady,consult} from '../lib/skill-bridge.mjs'

const win=process.platform==='win32'
const codex='codex-secondary',gemini='gemini-web-delegate'
const request={skill:codex,question:'示例文字 · "A&B"\n第二行',requestId:'demo-1'}
const answer='合成回答 🔍'
const success={ok:true,state:'succeeded',sent:true,attempted:true,error:null,next_offset:null,
  total_chars:[...answer].length,answer,task:'task_marker',session:'session_marker'}

// Never execute the placeholder files or contact a provider.
function setup(t){
  const {dir:root}=fixture(t)
  const script=path.join(root,'run_bridge.py')
  const bin=path.join(root,'.venv',win?'Scripts':'bin')
  const python=path.join(bin,win?'python.exe':'python')
  fs.mkdirSync(bin,{recursive:true})
  fs.writeFileSync(script,'')
  fs.writeFileSync(python,'',{mode:0o700})
  const calls=[]
  t.mock.method(processes,'spawn',(file,args,options)=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),
      kill:t.mock.fn()})
    calls.push({file,args,options,child})
    return child
  })
  return {root,python,script,calls,ask:(patch={})=>consult({...request,root,...patch})}
}
function complete(child,value,code=0){
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+'\n')
  child.stdout.write(bytes.subarray(0,1))
  child.stdout.end(bytes.subarray(1))
  child.emit('close',code)
}

test('bridge checks only local files and rejects links in fixed paths',t=>{
  const {root,script,python,calls}=setup(t)
  for(const skill of [codex,gemini])assert.equal(bridgeReady(root,skill),true)
  assert.equal(bridgeReady('.',codex),false)
  assert.equal(bridgeReady(root,'unexpected'),false)
  const target=path.join(root,'python3.13')
  fs.renameSync(python,target)
  assert.equal(bridgeReady(root,codex),false)
  if(!win){
    fs.symlinkSync(target,python)
    assert.equal(bridgeReady(root,codex),true)
  }else fs.renameSync(target,python)
  const stat=fs.lstatSync
  t.mock.method(fs,'lstatSync',(file,...args)=>{
    const info=stat(file,...args)
    if(file===script)info.nlink=2
    return info
  })
  assert.equal(bridgeReady(root,gemini),false)
  assert.equal(calls.length,0)
})

test('only an independent question and server request metadata reach the bridge via stdin',async t=>{
  const {ask,root,python,calls}=setup(t)
  for(const skill of [codex,gemini]){
    const job=ask({skill,project:'hidden',session:'earlier',files:['ignore'],timeout:600,command:'ignored'})
    const {file,args,options,child}=calls.at(-1)
    assert.equal(file,python)
    assert.deepEqual(args,['-I','-B','run_bridge.py',...skill===codex?['--secondary']:[],'ask'])
    assert.equal(options.cwd,root)
    assert.equal(options.shell,false)
    assert.equal(options.windowsHide,true)
    assert.deepEqual(options.stdio,['pipe','pipe','ignore'])
    assert.ok(!Object.keys(options.env).some(k=>/agent_memory|^codex|^openai|^python|node_options/iu.test(k)))
    assert.deepEqual(JSON.parse(child.stdin.read()),{question:request.question,request_id:'demo-1',timeout:180})
    complete(child,success)
    assert.deepEqual(await job,{status:'succeeded',answer})
  }
  assert.equal(calls.length,2)
})

test('no invocation for unknown skills, invalid requests or unavailable installations',async t=>{
  const {ask,calls,script}=setup(t)
  for(const question of ['',{},'   ','x'.repeat(8001),'token=EXAMPLE','sample\u200btext','\0','\ud800'])
    assert.deepEqual(await ask({question}),{status:'failed'})
  for(const requestId of ['','a'.repeat(65),'a b','-flag','a\n',12])
    assert.deepEqual(await ask({requestId}),{status:'failed'})
  assert.deepEqual(await ask({skill:'unknown'}),{status:'unavailable'})
  fs.unlinkSync(script)
  assert.deepEqual(await ask(),{status:'unavailable'})
  assert.equal(calls.length,0)
})

test('no retries, IDs, stderr, leaked secrets or partial replies on failure or uncertain delivery',async t=>{
  const {ask,calls}=setup(t)
  const cases=[
    [{ok:false,state:'failed',error:'hidden',attempted:false,sent:false},1,'failed'],
    [{ok:false,state:'failed',error:'hidden',attempted:true,sent:null},1],
    [{ok:false,state:'uncertain',attempted:true,sent:null},1],
    [success,1],[{...success,next_offset:2}],[{...success,total_chars:3}],[{...success,ok:false}],
    [{...success,state:'running'}],[{...success,answer:'token=EXAMPLE',total_chars:13}],
    [Buffer.from([0xff])],[Buffer.from('not a reply')],[Buffer.alloc(131073)]
  ]
  for(const [reply,code,expected='uncertain'] of cases){
    const job=ask()
    complete(calls.at(-1).child,reply,code)
    assert.deepEqual(await job,{status:expected})
  }
  assert.equal(calls.at(-1).child.kill.mock.callCount(),1)
  assert.equal(calls.length,cases.length)
})

test('launch error, broken pipe and hard timeout end the single attempt',async t=>{
  const {ask,calls}=setup(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const missing=ask()
  calls[0].child.emit('error',new Error('hidden'))
  assert.deepEqual(await missing,{status:'unavailable'})
  const broken=ask()
  calls[1].child.stdin.emit('error',new Error('hidden'))
  assert.deepEqual(await broken,{status:'uncertain'})
  const stalled=ask()
  t.mock.timers.tick(210000)
  assert.deepEqual(await stalled,{status:'uncertain'})
  assert.equal(calls[2].child.kill.mock.callCount(),1)
  assert.equal(calls.length,3)
})
