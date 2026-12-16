import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createConnection} from 'node:net'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {setTimeout as pause} from 'node:timers/promises'
import {fixture,init,req,sample} from './helpers.mjs'
import {dimension,tokenizer} from '../lib/embed.mjs'
import {home} from '../lib/base.mjs'
import {cacheAction,beginRecent,endRecent} from '../lib/recent.mjs'
import * as protocol from '../lib/protocol.mjs'
import {sources} from '../scripts/package.mjs'

const load=()=>import('../lib/pool.mjs')
const tokens=n=>[101,n,102]
const vector=n=>{const v=new Float32Array(dimension);v[n]=1;return v}

test('tokenization preserves exact, unknown, partial and truncated WordPiece sequences',()=>{
  const words=[...Array.from({length:100},(_,i)=>'t'+i),'[UNK]','[CLS]','[SEP]','中','文','A','abc','##d','!','🚀']
  for(const eol of ['\n','\r\n']){
    const encode=tokenizer(words.join(eol)+eol)
    assert.deepEqual(encode('中文 A abcd!🚀'),[101,103,104,105,106,107,108,109,102])
    assert.deepEqual(encode('t0 t99 abcde'),[101,0,99,100,102])
    assert.deepEqual(encode('中文 abcd',5),[101,103,104,106,102])
    assert.deepEqual(encode(''),[101,102])
    assert.deepEqual(encode('x'.repeat(101)),[101,100,102])
  }
})

test('a live MCP binding cannot follow a reassigned project or read or write after removal',async t=>{
  const {a,b,dir}=fixture(t)
  const dispatch=protocol.protocol(a,'codex')
  for(const message of init)await dispatch(message)
  const send=async(name,args={})=>(await dispatch(req(7,'tools/call',{name,arguments:args}))).result
  const preview=JSON.parse((await send('memory_record',sample)).content[0].text)
  assert.equal(preview.status,'preview')
  const file=path.join(dir,'projects.local.json')
  for(const projects of [{alpha:{root:b.root}},{bravo:{root:b.root}}]){
    fs.writeFileSync(file,JSON.stringify({projects}))
    for(const [name,args] of [['memory_context'],['memory_search',{query:'护甲'}],['memory_status'],['memory_record',{...sample,confirm:preview.confirm}]]){
      const result=await send(name,args)
      assert.equal(result.isError,true)
      assert.doesNotMatch(result.content[0].text,/alpha|bravo|补给恢复生命|装备更换网格/)
    }
  }
  for(const p of [a,b])assert.doesNotMatch(fs.readFileSync(path.join(p.root,'memory','decisions.md'),'utf8'),/装备并行计时校验/)
})

test('service diagnostics work outside projects, never create state and never load or prolong the model',async t=>{
  const {dir,run}=fixture(t)
  const {channel,listen}=await load()
  const status=()=>JSON.parse(run('cli',['inference','status'],'',dir))
  assert.equal(status().running,false)
  assert.equal(channel(dir),null)
  const server=await listen(channel(dir,true),()=>assert.fail('status warmed model'),3000)
  t.after(()=>server.close())
  // A synchronous child would block the in-process mock server.
  const {stdout}=await promisify(execFile)(process.execPath,[path.join(dir,'cli.mjs'),'inference','status'],{cwd:dir,windowsHide:true})
  const live=JSON.parse(stdout)
  assert.equal(live.running,true)
  assert.equal(live.loaded,false)
  assert.equal(live.pid,process.pid)
  assert.equal(live.idleMs,3000)
  assert.equal(live.services,0)
  await server.close()
  assert.equal(status().running,false)
})

test('a shared model serves isolated project services, coalesces only within scope and forgets finished requests',async t=>{
  const {a,b,dir}=fixture(t)
  const {channel,listen,request,scope}=await load()
  let loads=0,releases=0
  const jobs=[]
  const endpoint=channel(dir,true)
  const server=await listen(endpoint,async()=>{
    loads++
    return {run:async ids=>{jobs.push(ids[1]);await pause(35);return vector(ids[1])},release:async()=>{releases++}}
  },1500)
  t.after(()=>server.close())
  const another=channel(dir,false)
  assert.equal(endpoint.path,another.path)
  assert.notEqual(scope(a),scope(b))
  assert.notEqual(scope(a),scope({...a,root:b.root}))
  assert.notEqual(scope(a),scope(a,true))
  const run=(p,n)=>request(another,scope(p),tokens(n))
  const items=await Promise.all([run(a,4),run(a,4),run(b,4),run(a,5),run(b,6)])
  assert.deepEqual(items,[4,4,4,5,6].map(vector))
  assert.equal(loads,1)
  assert.deepEqual(jobs.toSorted(),[4,4,5,6])
  const status=await request(another)
  assert.equal(status.services,2)
  assert.equal(status.pending,0)
  assert.equal(status.loaded,true)
  assert.doesNotMatch(JSON.stringify(status),/alpha|bravo|memory-home|project|token|root|query|input/i)
  await run(a,4)
  assert.equal(jobs.length,5)
  await server.close()
  assert.equal(releases,1)
  await assert.rejects(request(another))
})

test('an idle project scope expires independently while another project keeps the same model busy',async t=>{
  const {a,b,dir}=fixture(t)
  const {channel,listen,request,scope}=await load()
  const endpoint=channel(dir,true)
  let loads=0
  const server=await listen(endpoint,async()=>{
    loads++
    return {run:async ids=>{
      if(ids[1]===7)await pause(500)
      return vector(ids[1])
    },release:async()=>{}}
  },350)
  t.after(()=>server.close())
  await request(endpoint,scope(b),tokens(3))
  await request(endpoint,scope(a),tokens(7))
  await request(endpoint,scope(b,true),tokens(4))
  assert.equal((await request(endpoint)).services,2)
  await request(endpoint,scope(b),tokens(5))
  assert.equal((await request(endpoint)).services,3)
  assert.equal(loads,1)
})

test('idle expiry waits for running work, status does not keep the worker alive, a new owner can reclaim it',async t=>{
  const {a,dir}=fixture(t)
  const {channel,listen,request,scope}=await load()
  const endpoint=channel(dir,true)
  let releases=0
  const loadModel=async()=>({
    run:async ids=>{await pause(400);return vector(ids[1])},
    release:async()=>{releases++}
  })
  const server=await listen(endpoint,loadModel,250)
  t.after(()=>server.close())
  await assert.rejects(listen(endpoint,loadModel,250))
  assert.deepEqual(await request(endpoint,scope(a),tokens(3)),vector(3))
  await pause(135)
  assert.equal((await request(endpoint)).pending,0)
  await pause(155)
  assert.equal(releases,1)
  await assert.rejects(request(endpoint))
  const second=await listen(endpoint,loadModel,1500)
  t.after(()=>second.close())
  assert.equal((await request(endpoint)).loaded,false)
  assert.deepEqual(await request(endpoint,scope(a),tokens(7)),vector(7))
})

test('bad keys, malformed frames and invalid token sequences cannot run or read another service',async t=>{
  const {a,dir,root}=fixture(t)
  const {channel,listen,request,scope}=await load()
  const endpoint=channel(dir,true)
  const otherFolder=path.join(root,'another-home')
  fs.mkdirSync(otherFolder)
  assert.equal(channel(otherFolder,false),null)
  assert.deepEqual(fs.readdirSync(otherFolder),[])
  const other=channel(otherFolder,true)
  assert.notEqual(endpoint.path,other.path)
  let calls=0
  const server=await listen(endpoint,async()=>({run:async()=>{calls++;return vector(1)},release:async()=>{}}),2000)
  t.after(()=>server.close())
  await assert.rejects(request({...other,path:endpoint.path},scope(a),tokens(4)))
  const bad=createConnection(endpoint.path)
  bad.on('error',()=>{})
  const closed=new Promise(resolve=>bad.once('close',resolve))
  await once(bad,'connect')
  bad.write(Buffer.alloc(5000,255))
  await closed
  for(const ids of [[],[101,-1,102],[101,99999,102],[101,1.2,102],[101,2,1],Array(385).fill(1)]){
    await assert.rejects(request(endpoint,scope(a),ids))
  }
  assert.equal(calls,0)
  assert.deepEqual(await request(endpoint,scope(a),tokens(1)),vector(1))
  assert.equal(calls,1)
})

test('only the requested vector is sent, even when native storage contains other data',async t=>{
  const {a,dir}=fixture(t)
  const {channel,listen,request,scope}=await load()
  const endpoint=channel(dir,true)
  const storage=new Float32Array(dimension+2)
  storage[0]=9
  storage.set(vector(11),1)
  storage[dimension+1]=13
  const server=await listen(endpoint,async()=>({run:async()=>storage.subarray(1,dimension+1),release:async()=>{}}),1500)
  t.after(()=>server.close())
  assert.deepEqual(await request(endpoint,scope(a),tokens(11)),vector(11))
})

test('concurrent cold starts elect one launcher without holding a lock after shutdown',async t=>{
  const {a,b,dir}=fixture(t)
  const {channel,shared,listen,scope}=await load()
  const endpoint=channel(dir,true)
  let launches=0,server
  const start=async()=>{
    launches++
    await pause(50)
    server=await listen(endpoint,async()=>({run:async ids=>vector(ids[1]),release:async()=>{}}),1500)
  }
  t.after(()=>server?.close())
  for(let round=1;round<=2;round++){
    const items=await Promise.all([a,b,a,b,a,b].map((p,i)=>shared(endpoint,scope(p),tokens(i),start)))
    assert.equal(launches,round)
    assert.deepEqual(items,[0,1,2,3,4,5].map(vector))
    await server.close()
  }
})

test('the fallback session unloads on idle, retries after a failure and never releases during inference',async()=>{
  const {sessionPool}=await load()
  let loads=0,releases=0
  const pool=sessionPool(async()=>{
    if(++loads===1)throw Error('synthetic unavailable')
    return {run:async n=>{await pause(90);return n},release:async()=>{releases++}}
  },50)
  await assert.rejects(pool.run(1))
  assert.deepEqual(await Promise.all([pool.run(2),pool.run(3)]),[2,3])
  assert.equal(loads,2)
  assert.equal(releases,0)
  await pause(90)
  assert.equal(releases,1)
  assert.equal(await pool.run(4),4)
  assert.equal(loads,3)
  await pool.close()
  assert.equal(releases,2)
})

test('an active queue retains no previous result while waiting for the next project',async()=>{
  // Use a separate VM with explicit collection so the suite itself needs no flags.
  const code=[
    "import {sessionPool} from './lib/pool.mjs'",
    "import {setImmediate} from 'node:timers/promises'",
    "const pool=sessionPool(async()=>({run:()=>new Float32Array(512),release:async()=>{}}),0)",
    "let ref",
    "async function use(){ref=new WeakRef(await pool.run([101,102]))}",
    "await use()",
    "for(let i=0;i<3;i++){await setImmediate();global.gc()}",
    "console.log(pool.loaded,!!ref.deref())",
    "await pool.close()"
  ].join('\n')
  const {stdout}=await promisify(execFile)(process.execPath,['--expose-gc','--input-type=module','-e',code],{cwd:home,windowsHide:true})
  assert.equal(stdout.trim(),'true false')
})

test('the service and offline tests ship in the package and public MCP tools cannot specify an engine or scope',()=>{
  const manifest=sources()
  for(const name of ['lib/pool.mjs','lib/inference.mjs','tests/pool.test.mjs'])assert.ok(manifest.has(name),name)
  for(const tool of protocol.tools){
    for(const name of ['scope','runtime','engine','project','root','socket','client'])assert.equal(tool.inputSchema.properties[name],undefined)
  }
})

test('native model is reused by independent MCP processes, then exits and restarts without crossing bindings',{
  skip:!fs.existsSync(path.join(home,'runtime','model.onnx'))
},async t=>{
  const {a,b,dir}=fixture(t)
  const {channel,request}=await load()
  for(const name of ['model.onnx','vocab.txt','node_modules']){
    fs.cpSync(path.join(home,'runtime',name),path.join(dir,'runtime',name),{recursive:true})
  }
  const env={...process.env,AGENT_MEMORY_SHARED_MODEL:'1',AGENT_MEMORY_IDLE_MS:'2000'}
  function call(p,name,args,expectError=false){
    const child=promisify(execFile)(process.execPath,[path.join(dir,'mcp.mjs'),'--project',p.id,'--client','codex'],
      {env,cwd:p.root,windowsHide:true,timeout:15000})
    child.child.stdin.end([...init,req(2,'tools/call',{name,arguments:args})].map(x=>JSON.stringify(x)).join('\n')+'\n')
    return child.then(({stdout,stderr})=>{
      assert.equal(stderr,'')
      const result=JSON.parse(stdout.trim().split('\n').at(-1)).result
      assert.equal(result.isError,expectError)
      return result.content[0].text
    })
  }
  async function waitForExit(){
    const endpoint=channel(dir)
    if(!endpoint)return
    const end=Date.now()+6500
    while(Date.now()<end){
      await pause(150)
      try {await request(endpoint)}
      catch(e){
        if(!['ENOENT','ECONNREFUSED'].includes(e.code))throw e
        // The process releases the DLL immediately after the pipe is closed.
        await pause(150)
        return
      }
    }
    assert.fail('idle worker retained its model')
  }
  const query={query:'护甲',mode:'vector'}
  const vectorSearch=async p=>{
    const result=await call(p,'memory_search',query)
    assert.ok(result.includes(p.id))
    assert.ok(!result.includes(p===a?b.id:a.id))
  }
  try {
    await call(a,'memory_search',{query:'护甲',mode:'keyword'})
    assert.equal(channel(dir),null)
    await Promise.all([a,a,b,b].map(vectorSearch))
    const endpoint=channel(dir)
    const first=await request(endpoint)
    assert.equal(first.loaded,true)
    assert.equal(first.services,2)
    assert.equal(first.idleMs,2000)
    // Measure the three active scopes together. Spawning several unrelated
    // writers first can legitimately expire a scope on a busy machine.
    const [archive]=await Promise.all([
      call(b,'memory_search',{query:'旧装置',archive:true,mode:'vector'}),vectorSearch(a),vectorSearch(b)
    ])
    assert.match(archive,/旧装置/)
    assert.doesNotMatch(archive,/补给恢复生命|装备更换网格/)
    const second=await request(endpoint)
    assert.equal(second.pid,first.pid)
    assert.equal(second.services,3)
    const preview=JSON.parse(await call(a,'memory_record',sample))
    assert.equal(preview.status,'preview')
    const write={...sample,confirm:preview.confirm}
    await call(b,'memory_record',write,true)
    assert.equal(JSON.parse(await call(a,'memory_record',write)).status,'saved')
    assert.doesNotMatch(fs.readFileSync(path.join(b.root,'memory','decisions.md'),'utf8'),/相邻节拍/)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    beginRecent(a,'codex','same-session','same-turn','旅行保险箱的图例需要什么颜色？')
    endRecent(a,'codex','same-session','same-turn','建议使用蓝色以便辨认。')
    const recent={query:'保险箱',recent:true}
    assert.match(await call(a,'memory_search',recent),/保险/)
    assert.doesNotMatch(await call(b,'memory_search',recent),/保险/)
    await waitForExit()
    await vectorSearch(b)
    const fresh=await request(endpoint)
    assert.equal(fresh.services,1)
    assert.equal(fresh.loaded,true)
  } finally {await waitForExit()}
})
