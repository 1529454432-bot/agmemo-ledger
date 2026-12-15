#!/usr/bin/env node
// Optional real ACP verification. No account probing, files or network without
// an explicit --live. No tool requests are granted and replies are not logged.
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {projects,selectProject,hash,safeText,requireThat,errorText} from '../lib/base.mjs'
import {render,context,search} from '../lib/search.mjs'
import {verifyTurn} from '../lib/turns.mjs'
import {policy} from '../lib/policy.mjs'
import {configuration} from '../lib/acp.mjs'

export function transport(p,chooseOnce=null,bridge=false) {
  const cli=bridge?configuration(p):{command:process.platform==='win32'?'agy.exe':'agy',args:['acp','--stdio','--disable-telemetry']}
  const proc=spawn(cli.command,cli.args,
    {cwd:p.root,windowsHide:true,stdio:['pipe','pipe','pipe']})
  const pending=new Map()
  let seq=0,text='',toolCalls=0,permissions=0,dead=false
  const closed=once(proc,'close').catch(()=>{})
  const end=()=>{dead=true;for(const fn of pending.values())fn({error:{code:'exit'}});pending.clear()}
  proc.on('error',end).on('close',end)
  proc.stderr.resume()
  proc.stdin.on('error',end)
  const send=x=>{if(!dead)proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...x})+'\n')}
  createInterface({input:proc.stdout}).on('line',line=>{
    let raw
    try {raw=JSON.parse(line)}catch{return}
    const {method,id,params}=raw
    if(id!=null&&!method){pending.get(id)?.(raw);pending.delete(id);return}
    if(method==='session/update'){
      const u=params.update
      if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text'&&text.length<3000)text+=u.content.text
      if(u.sessionUpdate==='tool_call')toolCalls++
    }
    if(id!=null&&method){
      if(method==='session/request_permission'){
        permissions++
        const match=chooseOnce?.(params.toolCall)===true?params.options?.find(o=>o.kind==='allow_once'):undefined
        send({id,result:{outcome:match?{outcome:'selected',optionId:match.optionId}:{outcome:'cancelled'}}})
      }else send({id,error:{code:-32601,message:'Unsupported client method'}})
    }
  })
  const request=(method,params,ms=50000)=>new Promise((resolve,reject)=>{
    if(dead)return reject(Error('客户端已退出'))
    const id=++seq
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('请求超时 '+method))},ms)
    pending.set(id,response=>{
      clearTimeout(timer)
      if(response.error){
        const code=String(response.error.code).replace(/[^\da-z-]/gi,'').slice(0,12)
        reject(Error('请求失败 '+method+' '+code))
      }else resolve(response.result)
    })
    send({id,method,params})
  })
  return {request,receipt:()=>({text,toolCalls,permissions}),finish:async()=>{
    proc.stdin.end()
    const terminate=setTimeout(()=>proc.kill(),3500)
    await closed
    clearTimeout(terminate)
  }}
}
async function main(){
  const {values:v}=parseArgs({options:{project:{type:'string'},topic:{type:'string'},phrase:{type:'string'},model:{type:'string'},live:{type:'boolean'},bridge:{type:'boolean'}}})
  if(!v.live){
    console.log('显式指定 --live --project ID --topic 主题 [--phrase 已知关键词] 才会调用已登录的 Gemini。会发送一个问题和工作区的自动上下文。')
    return
  }
  const p=selectProject(projects(),v.project)
  const topic=v.topic
  requireThat(topic&&topic.length<=70&&/^[\p{L}\p{N} _-]+$/u.test(topic),'请提供安全的短主题')
  safeText(topic)
  const text=topic+'。只读，禁止使用任何工具。只根据工作区自动附带的资料，逐字列出 AM-START 与 AM-RECALL 两个标记的完整内容，含末尾摘要字符。再用一句话写明相关记录中的具体要点和来源行号。没有资料请写无。'
  const {query}=policy(text)
  const match=await search(p,{query,limit:5})
  match.hits=match.hits.filter(r=>!['progress','project'].includes(r.kind)).slice(0,3)
  requireThat(match.hits.length,'该主题未命中记录，已停止在线验收')
  const expected=(name,data,budget)=>'AM-'+name+'-'+hash(p.id+'\0'+render(data,budget,{contextOnly:true})).slice(0,10)
  const markers=[expected('START',context(p),2200),expected('RECALL',match,1680)]
  const tr=transport(p,null,v.bridge)
  try{
    const hello=await tr.request('initialize',{protocolVersion:1,clientInfo:{name:'AgentMemory-IDE-test',version:'0.2.1'},clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false}})
    requireThat(hello.protocolVersion===1,'协议版本不支持')
    const session=await tr.request('session/new',{cwd:p.root,mcpServers:[]})
    const {sessionId}=session
    requireThat(typeof sessionId==='string'&&sessionId,'会话启动失败')
    const mode=session.modes?.availableModes?.find(v=>v.id==='plan')
    if(mode)await tr.request('session/set_mode',{sessionId,modeId:'plan'})
    const model=v.model??'client-default'
    if(v.model!==undefined){
      requireThat(/^gemini-[a-z0-9.-]+$/.test(model),'请选择 Gemini 型号')
      await tr.request('session/set_model',{sessionId,modelId:model})
    }
    const answer=await tr.request('session/prompt',{sessionId,prompt:[{type:'text',text}]},105000)
    const receipt=tr.receipt()
    const actual=verifyTurn(p,sessionId,query,receipt.text,[match.hits[0].id])
    requireThat(actual,'无法比对钩子会话')
    const stats={project:p.id,transport:v.bridge?'agent-memory acp':'agy acp',protocol:1,model,stopReason:answer.stopReason,
      tools:receipt.toolCalls,permissions:receipt.permissions,
      ...actual,localStartMatched:receipt.text.includes(markers[0]),localRecallMatched:receipt.text.includes(markers[1]),
      detailMatched:!v.phrase||receipt.text.includes(v.phrase)}
    console.log(JSON.stringify(stats))
    requireThat(stats.tools===0&&stats.permissions===0&&stats.stopReason==='end_turn'&&stats.startMatched&&stats.localStartMatched&&stats.recallMatched&&stats.sourceMatched&&stats.detailMatched&&stats.stopped&&!stats.attemptedWrites&&(!stats.sameInput||stats.localRecallMatched),'自动加载验收未通过')
  }finally{await tr.finish()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(e=>{console.error(errorText(e));process.exitCode=1})
