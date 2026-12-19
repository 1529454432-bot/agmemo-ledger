import fs from 'node:fs'
import path from 'node:path'
import {hash,home,trustedPath} from './base.mjs'
import {snapshot,supportsWorker,supportsRouter} from './skill-release.mjs'

export const workerSkill='gemini-web-delegate'
export const workerActions=Object.freeze(['metrics','warmup','shutdown'])
export const workerChanges=Object.freeze(['warmup','shutdown'])

// The verified interpreter and snapshot can live in different directories.
// Scope the worker to this installation, engine, runtime and adapter. A guide
// update can reuse the same reviewed code without contending for its profile.
export function workerArgs(root,stamp,command){
  try{
    if(!stamp||!['ask','route',...workerActions].includes(command))return
    const base=path.resolve(root,'../../..')
    const release=snapshot(base,path.basename(root))
    if(release.root!==root||!supportsWorker(release))return
    if(command==='route'&&!supportsRouter(release))return
    const adapter=trustedPath(home,'lib/skill-worker.py')
    const scope=hash(JSON.stringify([base,release.engine,stamp,hash(fs.readFileSync(adapter))]))
    return ['-I','-B',adapter,scope,command]
  }catch{}
}

// Never relay provider errors, identifiers, text, active session counts or
// timing of other users' requests. Acknowledging warmup does not mean ready.
export function workerResult(action,code,r){
  const unknown={status:'uncertain'}
  if(!workerActions.includes(action)||!r||typeof r!=='object'||Array.isArray(r)||
    ('sent' in r&&r.sent!==false)||('attempted' in r&&r.attempted!==false))return unknown
  if(code===1&&r.ok===false&&typeof r.error==='string'&&r.error){
    if(action==='shutdown'&&r.error==='worker_busy')return {status:'failed',reason:'worker_busy'}
    return {status:'failed'}
  }
  if(code!==0||r.ok!==true||r.error!=null)return unknown
  if(action==='shutdown')return r.stopped===true&&!r.running&&!r.ready&&!r.warming&&!r.active&&!r.sessions?
    {status:'succeeded',stopped:true}:unknown
  if(action==='warmup'&&(r.sent!==false||r.running!==true))return unknown
  if(typeof r.running!=='boolean'||typeof r.browser_started!=='boolean'||r.stopped===true)return unknown
  if(!r.running){
    if(r.browser_started||r.ready||r.warming)return unknown
    return {status:'succeeded',running:false,browserStarted:false,ready:false,warming:false}
  }
  if(typeof r.ready!=='boolean'||typeof r.warming!=='boolean'||r.ready&&!r.browser_started)return unknown
  const value={status:'succeeded',running:true,browserStarted:r.browser_started,ready:r.ready,warming:r.warming}
  if(r.warmup_error||r.page_error)value.problem=true
  for(const [name,key] of [['idle_seconds','idleSeconds'],['launch_ms','launchMs'],['page_ready_ms','pageReadyMs']]){
    if(Number.isSafeInteger(r[name])&&r[name]>=0&&r[name]<=3600000)value[key]=r[name]
  }
  return value
}

export function workerNotice(action,result){
  const notice=result.reason==='worker_busy'?'有委派会话仍在使用，未关闭。请先结束会话。':
    result.status==='uncertain'?'无法核实本次操作结果，请勿重复执行。':
    result.status!=='succeeded'?'本次操作未成功，请检查稳定版和本机运行环境。':
    action==='shutdown'?'已受理关闭请求或进程原本未运行，可用 metrics 核对。':
    result.problem?'网页预热遇到问题，请本人核对专用浏览器。':
    action==='warmup'?'已受理预热请求，未发送问题。请用 metrics 核对就绪状态。':
    '仅反映当前稳定版共享进程的状态。'
  return {action,...result,notice}
}
