import http from 'node:http'
import https from 'node:https'
import {setTimeout as delay} from 'node:timers/promises'
import {isIP} from 'node:net'
import {requireThat,safeText} from './base.mjs'
import {binding,digest,get,ledger,put,registered} from './ledger.mjs'
import {claim,exact,release} from './organize.mjs'
import {contract,submit} from './review.mjs'

// No secrets in CLI arguments, browser requests, project files or SQLite.
// A credential name is scoped to this project AND the pinned destination.
function normalize(p,options){
  exact(options,['mode','endpoint','model'])
  const {mode,endpoint,model}=options
  if(mode==='off'){exact(options,['mode']);return null}
  requireThat(['remote','local'].includes(mode),'请选择本机模型或远程接口')
  requireThat(typeof endpoint==='string'&&endpoint.length<=320&&
    typeof model==='string'&&/^[a-z0-9][a-z0-9._:/-]{0,95}$/iu.test(model),'请检查模型名称与端点')
  safeText(model)
  let url
  try{url=new URL(endpoint)}catch{throw Error('模型端点格式错误')}
  requireThat(url.href===endpoint&&!url.username&&!url.password&&!url.hash&&!url.search&&
    url.pathname==='/v1/chat/completions'&&endpoint===url.origin+url.pathname,'仅支持完整的兼容端点路径，且不能包含凭据或查询参数')
  if(mode==='local'){
    requireThat(url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname)&&Number(url.port)>0,
      '本机模型只允许带端口的 HTTP 回环地址')
  }else{
    requireThat(url.protocol==='https:'&&!isIP(url.hostname)&&
      /^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(url.hostname)&&!/\.(?:localhost|local)$/.test(url.hostname),
    '远程模型需要明确的 HTTPS 主机名')
  }
  const pin=digest('provider-v1',binding(p),mode,endpoint,model).slice(0,24)
  return {mode,endpoint,model,pin,...(mode==='remote'?{keyEnv:'AGENT_MEMORY_MODEL_'+pin.toUpperCase()}:{})}
}
function read(p,db){
  const config=get(db,'provider',null)
  if(!config)return null
  const {mode,endpoint,model}=config
  const canonical=normalize(p,{mode,endpoint,model})
  requireThat(canonical&&digest(config)===digest(canonical),'模型绑定不一致，请重新配置')
  return canonical
}
export function providerStatus(p){
  registered(p)
  return ledger(p,db=>read(p,db),false)
}
export function provider(p,options,confirm){
  registered(p)
  const next=normalize(p,options)
  return ledger(p,db=>{
    const before=read(p,db),prefs=get(db,'settings',null)
    requireThat(digest(before)!==digest(next),'模型配置未变化')
    const q=get(db,'queue',{})
    const check=digest(binding(p),before,next,prefs,q.job??null).slice(0,32)
    const preview=(next?'配置'+(next.mode==='remote'?'远程接口':'本机模型')+' · '+next.model+'\n'+next.endpoint+
      '\n执行时将发送本项目的长期笔记标题、分类和摘录，不发送个人偏好、临时缓存或聊天原文。'+
      (next.keyEnv?'\n远程调用可能产生费用。仅从进程环境变量 '+next.keyEnv+' 读取凭据。':''):'移除独立模型配置。')+
      '\n变更会取消已有任务，独立模式需重新启用。请另行启动执行器。'
    if(!confirm)return {status:'preview',provider:next,preview,confirm:check}
    requireThat(check===confirm,'模型配置已变化，请重新预览')
    put(db,'provider',next)
    if(prefs?.mode==='independent')put(db,'settings',{...prefs,mode:'manual'})
    put(db,'queue',{...q,job:null})
    return {status:'saved',provider:next}
  },!!confirm)
}
function approved(p,pin){
  registered(p)
  return ledger(p,db=>{
    const target=read(p,db)
    requireThat(target&&target.pin===pin&&get(db,'settings',null)?.mode==='independent','请核对项目、独立模式及本次启动的模型指纹')
    return target
  },false)
}

function completion(target,key,entries,guide=contract){
  const local=target.mode==='local'
  const body=JSON.stringify({model:target.model,messages:[
    {role:'system',content:guide},
    {role:'user',content:JSON.stringify({entries})}
  ],max_completion_tokens:1536,stream:false,response_format:{type:'json_object'},...(!local?{store:false}:{})})
  safeText(body)
  requireThat(!key||!body.includes(key),'摘录疑似包含凭据，已停止')
  const headers={'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'Accept':'application/json'}
  if(key)headers.Authorization='Bearer '+key
  const transport=local?http:https
  // Direct request only. Do not follow redirects, process tool calls, log
  // remote errors or let a response choose a URL, model, or project.
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('模型未返回可用的整理结果'))
    const req=transport.request(target.endpoint,{method:'POST',headers,agent:false,
      signal:AbortSignal.timeout(local?120000:60000),rejectUnauthorized:true},res=>{
      res.on('error',fail)
      if(res.statusCode!==200||!/^application\/json(?:;|$)/i.test(res.headers['content-type']||'')){
        res.destroy();fail();return
      }
      const parts=[]
      let size=0
      res.on('data',bytes=>{
        size+=bytes.length
        if(size>65536){res.destroy();fail();return}
        parts.push(bytes)
      })
      res.on('end',()=>{
        try{
          const text=new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(parts))
          const output=JSON.parse(text)
          const [choice]=output.choices
          const content=choice.message.content
          if(output.choices.length!==1||choice.finish_reason!=='stop'||choice.message.tool_calls||
            choice.message.function_call||choice.message.refusal||typeof content!=='string'||key&&content.includes(key))return fail()
          const value=JSON.parse(content)
          if(key&&JSON.stringify(value).includes(key))return fail()
          resolve(value)
        }catch{fail()}
      })
    })
    req.on('error',fail)
    req.end(body)
  })
}
function credential(target){
  const key=target.keyEnv&&process.env[target.keyEnv]
  if(target.mode==='remote')requireThat(typeof key==='string'&&/^[\x21-\x7e]{8,1024}$/.test(key),
    '请通过本次进程的专用环境变量提供模型凭据')
  return key
}
export function auditConnection(p,pin,authorize,guide,entries){
  const target=providerStatus(p)
  requireThat(target&&target.pin===pin&&registered(p).writeback?.auditEnabled,'请先启用当前项目的独立成果复核并核对端点指纹')
  const key=credential(target)
  authorize()
  return completion(target,key,entries,guide)
}
export async function runOnce(p,pin){
  const target=approved(p,pin)
  const key=credential(target)
  const work=claim(p,'provider')
  if(work.status!=='claimed')return work
  try{
    approved(p,pin)
    const result=await completion(target,key,work.entries)
    approved(p,pin)
    return submit(p,'provider',work.token,result)
  }catch{
    try{release(p,'provider',work.token)}catch{}
    throw Error('独立整理未完成。请核对模型配置、输出格式、来源和连接。未应用建议，保留待整理进度。')
  }
}
// Only runs while this explicit foreground CLI process lives. There is no
// login task, scheduler registration, background service or project loop.
export async function worker(p,pin,show){
  const stop=new AbortController()
  const close=()=>stop.abort()
  process.once('SIGINT',close)
  process.once('SIGTERM',close)
  try{
    let last
    while(!stop.signal.aborted){
      approved(p,pin)
      const result=await runOnce(p,pin).catch(()=>({status:'unavailable'}))
      if(last!==result.status||result.status==='completed')show(result)
      last=result.status
      await delay(60000,null,{signal:stop.signal}).catch(()=>{})
    }
  }finally{
    process.off('SIGINT',close)
    process.off('SIGTERM',close)
  }
}
