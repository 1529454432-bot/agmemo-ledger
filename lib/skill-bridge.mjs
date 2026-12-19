import fs from 'node:fs'
import path from 'node:path'
import processes from 'node:child_process'
import {hash,safeText,trustedPath} from './base.mjs'
import {workerActions,workerArgs,workerResult,workerSkill} from './skill-worker.mjs'

const win=process.platform==='win32'
const timeout=180

// The installation chooses a trusted local bridge. No project, tool argument
// or skill text may supply an executable, interpreter option or working path.
function interpreter(root,skill,runtimeRoot=root){
  try{
    if(!['codex-secondary','gemini-web-delegate','agy-delegate','multi-agent-orchestrator'].includes(skill)||
      typeof root!=='string'||!path.isAbsolute(root)||/^[\\/]{2}/u.test(root)||
      path.resolve(root)===path.parse(root).root||path.relative(root,fs.realpathSync.native(root)))return
    trustedPath(root,'run_bridge.py')
    if(!path.isAbsolute(runtimeRoot)||/^[\\/]{2}/u.test(runtimeRoot)||runtimeRoot!==fs.realpathSync.native(runtimeRoot))return
    trustedPath(runtimeRoot,'.venv','directory')
    const bin=trustedPath(runtimeRoot,win?'.venv/Scripts':'.venv/bin','directory')
    if(win)return trustedPath(bin,'python.exe')
    // Standard POSIX venvs link the final interpreter to a system Python.
    // Invoke the venv path so Python keeps its isolated package directory.
    const python=path.join(bin,'python')
    const target=fs.realpathSync.native(python)
    if(!/^python(?:\d+(?:\.\d+)?)?t?$/u.test(path.basename(target))||!fs.statSync(target).isFile())return
    fs.accessSync(python,fs.constants.X_OK)
    return python
  }catch{}
}

export function bridgeReady(root,skill,runtimeRoot){
  return !!interpreter(root,skill,runtimeRoot)
}

// The operator selects the Python installation separately. A replaced
// launcher or environment binding requires another CLI review.
export function runtimeStamp(root,runtimeRoot){
  try{
    const exe=interpreter(root,'codex-secondary',runtimeRoot)
    if(!exe||fs.statSync(exe).size>32*1024*1024)return null
    const cfg='.venv/pyvenv.cfg'
    const file=fs.lstatSync(path.join(runtimeRoot,cfg),{throwIfNoEntry:false})&&trustedPath(runtimeRoot,cfg)
    if(file&&fs.statSync(file).size>65536)return null
    return hash(JSON.stringify([fs.realpathSync.native(exe),hash(fs.readFileSync(exe)),file?hash(fs.readFileSync(file)):null]))
  }catch{return null}
}

// Do not inherit memory encryption keys, API credentials, client state or
// executable-loading overrides from the caller.
function environment(){
  const keys=new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','SYSTEMDRIVE','PROGRAMFILES','PROGRAMFILES(X86)',
    'PROGRAMDATA','PROCESSOR_ARCHITECTURE','COMSPEC','USERPROFILE','LOCALAPPDATA','APPDATA','HOMEDRIVE','HOMEPATH',
    'USERDOMAIN','USERNAME','HOME','TEMP','TMP','TMPDIR','LANG','LC_ALL','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR',
    'HTTP_PROXY','HTTPS_PROXY','NO_PROXY','ALL_PROXY','GWD_BROWSER'])
  return Object.fromEntries(Object.entries(process.env).filter(([name])=>keys.has(name.toUpperCase())))
}

const geminiId=id=>typeof id==='string'&&/^gemini-[a-z0-9][a-z0-9._-]{0,88}$/.test(id)&&!id.includes('orchestrator')
function result(command,code,bytes,providers,pin){
  try{
    const r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    if(!['ask','route'].includes(command))return workerResult(command,code,r)
    let observation
    if(command==='route'&&r.provider==='agy_gemini'&&providers.includes(r.provider)&&geminiId(r.model)&&
      (!pin||r.model===pin)&&['simple','standard','deep','complex'].includes(r.group)&&r.attempted===true&&
      Number.isSafeInteger(r.ms)&&r.ms>=0&&r.ms<=600000){
      observation=[r.group,r.model,r.ms,false]
    }
    if(code===1&&r.ok===false&&r.state==='failed'&&r.attempted===false&&r.sent===false)return {status:'failed'}
    const answer=r.answer
    if(code===0&&r.ok===true&&r.state==='succeeded'&&r.sent===true&&r.attempted===true&&
      r.error===null&&r.next_offset===null&&typeof answer==='string'&&answer.length<=24000&&
      answer.trim()&&answer.isWellFormed()&&r.total_chars===[...answer].length){
      safeText(answer)
      if(command==='route'){
        if(!providers.includes(r.provider)||pin&&(!observation||r.model!==pin))return {status:'uncertain'}
        if(observation)observation[3]=true
        return {status:'succeeded',answer,provider:r.provider,...observation?{observation,model:r.model}:{}}
      }
      return {status:'succeeded',answer}
    }
    if(observation)return {status:'uncertain',observation}
  }catch{}
  // Delivery may already have occurred. Never expose IDs or provider errors,
  // relay a partial answer, or fall back to a different account.
  return {status:'uncertain'}
}

// Only call after local approval of this question for this skill. The CLI
// creates one fresh session and handles result pagination before exiting.
export async function consult({root,runtimeRoot,skill,question,requestId,worker=false,route,observations}){
  if(typeof requestId!=='string'||!/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/u.test(requestId)||
    typeof question!=='string'||question.length>8000||!question.trim()||!question.isWellFormed()||
    /[\u007f-\u009f\u200b-\u200f\u2066-\u2069\ufeff]/u.test(question))return {status:'failed'}
  try{safeText(question)}catch{return {status:'failed'}}
  if(route!==undefined&&!['agy-delegate','multi-agent-orchestrator'].includes(skill))return {status:'failed'}
  if(skill==='agy-delegate'||skill==='multi-agent-orchestrator'){
    if(skill==='agy-delegate'){
      if(route!==undefined&&(!route||Object.keys(route).some(k=>!['mode','model'].includes(k))))return {status:'failed'}
      route={providers:['agy_gemini'],mode:'balanced',...route}
    }
    if(!route||Object.keys(route).some(k=>!['providers','mode','prefer','model'].includes(k))||
      !Array.isArray(route.providers)||!route.providers.length||route.providers.length>3||
      new Set(route.providers).size!==route.providers.length||
      !route.providers.every(k=>['agy_gemini','secondary','gemini_web'].includes(k))||
      !['speed','quality','economy','balanced'].includes(route.mode)||
      (route.prefer!==undefined&&!route.providers.includes(route.prefer))||
      (route.model!==undefined&&(!geminiId(route.model)||route.providers.length!==1||route.providers[0]!=='agy_gemini')))return {status:'failed'}
    const providers=[...route.providers]
    const input=JSON.stringify({providers,mode:route.mode,prefer:route.prefer,model:route.model,observations,
      request:{question,request_id:requestId,timeout}})
    return invoke(root,runtimeRoot,skill,'route',true,input,providers,route.model)
  }
  return invoke(root,runtimeRoot,skill,'ask',worker,JSON.stringify({question,request_id:requestId,timeout}))
}

// Only metrics is read-only. Warmup and shutdown use the same one-use
// approval gate as a question. All three run with stdin disconnected.
export async function workerControl(input){
  if(!input||Object.keys(input).sort().join(',')!=='action,root,runtimeRoot,skill'||
    input.skill!==workerSkill||!workerActions.includes(input.action))return {status:'failed'}
  return invoke(input.root,input.runtimeRoot,input.skill,input.action,true)
}

function invoke(root,runtimeRoot,skill,command,worker,input,providers,pin){
  const python=interpreter(root,skill,runtimeRoot)
  if(!python)return {status:'unavailable'}
  const ask=command==='ask'||command==='route'
  const args=worker?(skill===workerSkill||command==='route')&&workerArgs(root,runtimeStamp(root,runtimeRoot),command):
    ['-I','-B','run_bridge.py',...skill==='codex-secondary'?['--secondary']:[],command]
  if(!args)return {status:'unavailable'}
  return new Promise(resolve=>{
    let child
    try{
      child=processes.spawn(python,args,{cwd:root,env:environment(),
        shell:false,windowsHide:true,stdio:[ask?'pipe':'ignore','pipe','ignore']})
    }catch{return resolve({status:'unavailable'})}
    const chunks=[]
    let bytes=0,done=false
    const finish=value=>{
      done=true
      clearTimeout(timer)
      resolve(value)
    }
    const abort=()=>{
      if(done)return
      finish({status:'uncertain'})
      try{child.kill('SIGKILL')}catch{}
    }
    const timer=setTimeout(abort,(ask?timeout+30:35)*1000)
    child.on('error',()=>{if(!done)finish({status:child.pid?'uncertain':'unavailable'})})
    if(ask&&!child.stdin||!child.stdout)return abort()
    if(ask)child.stdin.on('error',abort)
    child.stdout.on('error',abort)
    child.stdout.on('data',chunk=>{
      if(done)return
      bytes+=chunk.length
      if(bytes>(ask?128:8)*1024)return abort()
      chunks.push(chunk)
    })
    child.once('close',code=>{if(!done)finish(result(command,code,Buffer.concat(chunks),providers,pin))})
    if(ask)try{child.stdin.end(input,'utf8')}catch{abort()}
  })
}
