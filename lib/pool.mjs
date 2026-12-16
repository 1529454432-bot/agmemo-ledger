import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createConnection,createServer} from 'node:net'
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {spawn} from 'node:child_process'
import {setTimeout as pause} from 'node:timers/promises'
import {hash,home,requireThat,trustedPath} from './base.mjs'
import {dimension,modelId} from './embed.mjs'

export function idleMs(){
  const ms=Number(process.env.AGENT_MEMORY_IDLE_MS)
  return Number.isInteger(ms)&&ms>=1000&&ms<=3600000?ms:60000
}

// Scope is derived by the client. Unbound checks use a process-private namespace.
const unbound=randomBytes(32).toString('hex')
export const scope=(p,archive=false)=>p?hash(JSON.stringify([p.id,p.root,!!archive])):unbound

// A single loader and serialized runs. Clear rejected loads, and relinquish the
// session only when every queued run has finished. A worker owns its own timer.
export function sessionPool(load,ms){
  let session,tail=Promise.resolve(),timer,pending=0,closed=false
  async function release(){
    const old=session
    session=undefined
    await old?.release()
  }
  const close=()=>{
    closed=true
    clearTimeout(timer)
    return tail=tail.then(release)
  }
  function run(ids){
    requireThat(!closed,'语义会话已关闭')
    clearTimeout(timer)
    pending++
    const task=tail.then(async()=>{
      session??=await load()
      return session.run(ids)
    }).finally(()=>{
      if(--pending===0&&ms&&!closed){
        timer=setTimeout(()=>{tail=tail.then(release).catch(()=>{})},ms).unref()
      }
    })
    // Retain only a completion signal. A catch-only chain would hold the last
    // vector as the fulfilled value until the next task or shutdown.
    tail=task.then(()=>{},()=>{})
    return task
  }
  return {run,close,get loaded(){return !!session},get pending(){return pending}}
}

// Each trusted installation and OS user has a separate, random channel key.
// It is independent of any project credentials and never appears in argv.
export function channel(base,create=false){
  const {homedir,username,uid}=os.userInfo()
  const account=hash(JSON.stringify([uid,username,homedir])).slice(0,24)
  const data=path.join(base,'data')
  const name='.inference-'+account+'.key'
  if(!create&&!fs.existsSync(path.join(data,name)))return null
  if(create)fs.mkdirSync(data,{recursive:true,mode:0o700})
  trustedPath(base,'data','directory')
  const file=path.join(data,name)
  if(create&&!fs.existsSync(file)){
    try {fs.writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600})}
    catch(e){if(e.code!=='EEXIST')throw e}
  }
  const target=trustedPath(data,name)
  const stat=fs.statSync(target)
  requireThat(stat.size===32&&(process.platform==='win32'||(stat.uid===uid&&!(stat.mode&0o077))),'本机语义服务密钥无效')
  const key=fs.readFileSync(target)
  const id=hash(JSON.stringify(['v1',modelId,fs.realpathSync.native(base),account,hash(key)])).slice(0,40)
  const prefix=process.platform==='win32'?'\\\\.\\pipe\\':process.platform==='linux'?'\0':os.tmpdir()+path.sep
  return {path:prefix+'agentmemory-'+id,key}
}
export async function clientChannel(){
  try {return channel(home,true)}
  catch {
    // Another client may still be writing the exclusively created key.
    await pause(15)
    return channel(home,true)
  }
}

// One bounded authenticated frame per connection. A response is bound to its
// request nonce, including when different projects submit identical inputs.
const limit=4096, requestTag=Buffer.from('agentmemory-request-v1')
function frame(key,plain,aad){
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(aad)
  const encrypted=Buffer.concat([cipher.update(plain),cipher.final()])
  const size=Buffer.alloc(2)
  size.writeUInt16BE(28+encrypted.length)
  return Buffer.concat([size,iv,cipher.getAuthTag(),encrypted])
}
function read(socket,key,aad){
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error('语义服务未返回有效响应'))
    socket.once('close',fail)
    let bytes=Buffer.alloc(0)
    function receive(chunk){
      try {
        if(bytes.length+chunk.length>limit)throw Error()
        bytes=Buffer.concat([bytes,chunk])
        if(bytes.length<2)return
        const total=bytes.readUInt16BE()+2
        if(total<31||total>limit||bytes.length>total)throw Error()
        if(bytes.length<total)return
        socket.off('data',receive)
        socket.off('close',fail)
        const iv=bytes.subarray(2,14)
        const decipher=createDecipheriv('aes-256-gcm',key,iv)
        decipher.setAAD(aad)
        decipher.setAuthTag(bytes.subarray(14,30))
        resolve({body:Buffer.concat([decipher.update(bytes.subarray(30)),decipher.final()]),iv})
      } catch {socket.destroy();fail()}
    }
    socket.on('data',receive)
  })
}

const unavailable=e=>['ENOENT','ECONNREFUSED','EBUSY','EPIPE','ECONNRESET'].includes(e.code)
export async function request(endpoint,id,ids){
  // Windows can briefly report a missing pipe while accepting a burst.
  for(let i=0;;i++){
    try {return await exchange(endpoint,id,ids)}
    catch(e){
      if(i===3||!unavailable(e))throw e
      await pause(2**i)
    }
  }
}
async function exchange(endpoint,id,ids){
  const {key}=endpoint
  const packet=frame(key,Buffer.from(JSON.stringify(id===undefined?null:[id,ids])),requestTag)
  const socket=createConnection(endpoint.path)
  socket.setTimeout(8000,()=>socket.destroy(new Error('语义服务响应超时')))
  try {
    const connection=new Promise((resolve,reject)=>{
      socket.on('error',reject)
      socket.once('connect',resolve)
    })
    await connection
    const response=read(socket,key,packet.subarray(2,14))
    socket.write(packet)
    const {body}=await response
    if(id===undefined)return JSON.parse(body)
    requireThat(body.length===4*dimension,'语义服务响应无效')
    const result=new Float32Array(Uint8Array.from(body).buffer)
    requireThat(result.every(Number.isFinite),'语义服务向量无效')
    return result
  } finally {socket.destroy()}
}

export async function listen(endpoint,load,ms){
  const pool=sessionPool(load,0)
  const services=new Map(),sockets=new Set()
  let timer,closing
  function reset(){
    clearTimeout(timer)
    timer=setTimeout(()=>close().catch(()=>{}),ms)
  }
  function close(){
    if(!closing){
      clearTimeout(timer)
      for(const s of sockets)s.destroy()
      services.clear()
      closing=Promise.all([new Promise(resolve=>server.close(resolve)),pool.close()])
    }
    return closing
  }
  function infer(message,body){
    requireThat(Array.isArray(message)&&message.length===2,'请求无效')
    const [id,ids]=message
    requireThat(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&
      Array.isArray(ids)&&ids.length>=2&&ids.length<=384&&ids[0]===101&&ids.at(-1)===102&&
      ids.every(n=>Number.isInteger(n)&&n>=0&&n<21128),'输入无效')
    // Only in-flight, identical work within the same binding can be joined.
    // No results or token sequences are retained on completion.
    const now=Date.now()
    for(const [name,svc] of services)if(!svc.jobs.size&&now-svc.used>=ms)services.delete(name)
    let service=services.get(id)
    if(!service){
      if(services.size>=128){
        const free=[...services].find(([,s])=>!s.jobs.size)
        requireThat(free,'语义服务忙')
        services.delete(free[0])
      }
      service={jobs:new Map(),used:now}
      services.set(id,service)
    }
    const key=hash(body)
    if(service.jobs.has(key))return service.jobs.get(key)
    requireThat(pool.pending<64,'语义服务忙')
    clearTimeout(timer)
    const job=pool.run(ids).finally(()=>{
      service.jobs.delete(key)
      service.used=Date.now()
      if(!pool.pending&&!closing)reset()
    })
    service.jobs.set(key,job)
    return job
  }
  const server=createServer(async socket=>{
    socket.on('error',()=>socket.destroy())
    if(closing||sockets.size>=128)return socket.destroy()
    sockets.add(socket)
    socket.once('close',()=>sockets.delete(socket))
    socket.setTimeout(8000,()=>socket.destroy())
    try {
      const {body,iv}=await read(socket,endpoint.key,requestTag)
      const message=JSON.parse(body)
      if(closing)return socket.destroy()
      let data
      if(message===null){
        data=Buffer.from(JSON.stringify({pid:process.pid,loaded:pool.loaded,services:services.size,pending:pool.pending,idleMs:ms}))
      } else {
        const v=await infer(message,body)
        requireThat(v instanceof Float32Array&&v.length===dimension,'向量维度异常')
        data=Buffer.from(v.buffer,v.byteOffset,v.byteLength)
      }
      if(!socket.destroyed)socket.end(frame(endpoint.key,data,iv))
    } catch {socket.destroy()}
  })
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(endpoint.path,resolve)
  })
  reset()
  return {close}
}

function launch(){
  const env={AGENT_MEMORY_IDLE_MS:String(idleMs())}
  for(const name of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA'])
    if(process.env[name])env[name]=process.env[name]
  const child=spawn(process.execPath,[trustedPath(home,'lib/inference.mjs')],{
    cwd:home,stdio:'ignore',env,windowsHide:true,detached:true
  })
  child.on('error',()=>{})
  child.unref()
}

// Hold a short-lived pipe during startup to prevent a burst of clients from
// spawning a burst of Node processes. The worker independently binds its pipe
// before touching the model, even if the launcher itself exits unexpectedly.
export async function shared(endpoint,id,ids,start=launch){
  try {return await request(endpoint,id,ids)}catch(e){
    if(!unavailable(e))throw e
  }
  const gate=createServer(socket=>socket.destroy())
  const owner=await new Promise(resolve=>{
    gate.once('error',()=>resolve(false))
    gate.listen(endpoint.path+'-starting',()=>resolve(true))
  })
  try {
    if(owner){
      try {return await request(endpoint,id,ids)}
      catch(e){if(!unavailable(e))throw e}
      await start()
    }
    for(let n=0;n<30;n++){
      await pause(Math.min(10+n*5,50))
      try {return await request(endpoint,id,ids)}
      catch(e){if(!unavailable(e))throw e}
    }
    throw Error('本机语义服务未启动')
  } finally {
    if(owner)gate.close()
  }
}
