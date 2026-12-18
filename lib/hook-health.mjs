import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {home,trustedPath,within} from './base.mjs'
import {codexConfig} from './setup.mjs'
import {callbacks} from './turns.mjs'

// Never execute commands found in a workspace hook file. Resolve a native
// Codex binary only in installation locations, without a shell or cwd lookup.
function executable(p){
  const win=process.platform==='win32'
  const roots=win?[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean):
    ['/usr/bin','/usr/local','/opt','/Applications/Codex.app/Contents/Resources']
  const dirs=[...(process.env.PATH||'').split(path.delimiter),...roots]
  if(win&&process.env.LOCALAPPDATA)dirs.push(path.join(process.env.LOCALAPPDATA,'Microsoft','WindowsApps'))
  for(const dir of dirs){
    if(!path.isAbsolute(dir)||dir.startsWith('\\\\')||within(p.root,dir))continue
    try{
      const file=path.join(dir,win?'codex.exe':'codex')
      const alias=win&&process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Microsoft','WindowsApps')
      if(alias&&!path.relative(dir,alias)&&fs.existsSync(file))return file
      if(!roots.some(root=>within(root,dir)))continue
      const real=fs.realpathSync.native(file)
      if(roots.some(root=>within(root,real))&&!within(p.root,real)&&fs.statSync(real).isFile())return real
    }catch{}
  }
}

// One local, read-only RPC. No thread, login, trust update or tool call.
// Discard the raw response (including unrelated hooks, paths and commands).
async function listHooks(p){
  const binary=executable(p)
  if(!binary)return null
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'am-health-'))
  return new Promise(resolve=>{
    const child=spawn(binary,['app-server','--log-dir',dir],{cwd:home,windowsHide:true,stdio:['pipe','pipe','ignore']})
    let done=false,initialized=false,buffer=''
    const finish=result=>{
      if(done)return
      done=true
      clearTimeout(timer)
      child.stdin.end()
      setTimeout(()=>{if(child.exitCode===null)child.kill()},500).unref()
      resolve(result)
    }
    const timer=setTimeout(()=>finish(null),5000)
    child.on('close',()=>{
      finish(null)
      try{fs.rmSync(dir,{recursive:true,force:true})}catch{}
    })
    child.on('error',()=>finish(null))
    child.stdin.on('error',()=>finish(null))
    const send=value=>child.stdin.write(JSON.stringify(value)+'\n')
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',data=>{
      if(done)return
      buffer+=data
      if(buffer.length>2*1024*1024)return finish(null)
      const lines=buffer.split('\n')
      buffer=lines.pop()
      for(const line of lines){
        if(!line.trim())continue
        try{
          const r=JSON.parse(line)
          if(r.error)return finish(null)
          if(!initialized&&r.id===1&&r.result){
            initialized=true
            send({method:'initialized',params:{}})
            send({id:2,method:'hooks/list',params:{cwds:[p.root]}})
          }else if(initialized&&r.id===2){
            const rows=r.result?.data,row=rows?.[0]
            return finish(rows?.length===1&&!row.errors?.length&&Array.isArray(row.hooks)?row.hooks:null)
          }
        }catch{return finish(null)}
      }
    })
    send({id:1,method:'initialize',params:{clientInfo:{name:'agent_memory_health',version:'1'},capabilities:{experimentalApi:true}}})
  })
}

function read(p,file){
  const target=trustedPath(p.root,file)
  if(fs.statSync(target).size>1048576)throw Error()
  return fs.readFileSync(target,'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
}
function flatten(groups){
  return Object.entries(groups).flatMap(([event,rules])=>rules.flatMap(rule=>rule.hooks.map(h=>({
    eventName:event[0].toLowerCase()+event.slice(1),matcher:rule.matcher??null,command:h.command,
    enabled:rule.enabled!==false&&h.enabled!==false,type:h.type
  }))))
}
const same=(a,b)=>a.eventName===b.eventName&&a.command===b.command&&a.matcher===(b.matcher??null)
const messages={
  missing:'未找到完整的 Codex 配置。请核对本项目的 MCP 服务和钩子文件。',
  changed:'本项目的服务或钩子与接入模板不一致。请核实绑定和写回检查，不要覆盖自定义配置。',
  disabled:'有项目钩子或服务被停用。请在 Codex 用 /hooks 和项目设置核对，保留你的审批选择。',
  unloaded:'Codex 未加载全部项目钩子。请用 /hooks 检查项目配置和工作区信任，另开会话再检查。',
  untrusted:'有钩子尚未获信任或命令已变更。请用 /hooks 逐项审阅，确认来源后自行决定是否信任。',
  unknown:'暂时无法核实 Codex 的加载和信任状态。请在该项目用 /hooks 查看。',
  waiting:'尚未观察到近 24 小时的项目回调。请在此项目开启新会话后重新检查。',
  active:'已收到项目回调，最近会话尚未观察到写回前检查。有新的可记录成果时再验证。',
  denied:'最近一次写回前检查已拦截调用，无需等待结果回调。请查看该轮原因，不要重提。',
  partial:'已收到写回前检查，未见对应的结果回调。请核对审批与工具执行情况，不要重提。',
  observed:'最近会话已收到写回前检查和结果回调。是否保存以具体回执为准。',
  unavailable:'会话存储暂不可用。请核对本机目录权限与占用情况。'
}
export async function hookHealth(p,probe=listHooks){
  const recent=callbacks(p,'codex')
  const summary={expected:0,configured:0,loaded:0,disabled:0,untrusted:0,trusted:0,inspected:false,callbacks:recent}
  const finish=state=>({...summary,state,message:messages[state]})
  const file='.codex/hooks.json',config='.codex/config.toml'
  if(![file,config].every(name=>fs.existsSync(path.join(p.root,name))))return finish('missing')
  let expected
  try{
    const {cfg,hooks}=codexConfig(p)
    expected=flatten(hooks.hooks)
    summary.expected=expected.length
    const installed=JSON.parse(read(p,file)),local=flatten(installed.hooks)
    const text=read(p,config)
    const matched=expected.map(h=>local.filter(x=>same(h,x)&&x.type==='command'))
    summary.configured=matched.filter(m=>m.length===1).length
    summary.disabled=matched.filter(m=>m.length===1&&!m[0].enabled).length
    if(installed.enabled===false||summary.disabled||/^\s*enabled\s*=\s*false\b/m.test(text.split('[mcp_servers.agent_memory]')[1]?.split(/^\s*\[/m)[0]??''))return finish('disabled')
    if(summary.configured!==summary.expected||!text.includes(cfg.trim().split('\n').slice(1).join('\n')))return finish('changed')
  }catch{return finish('changed')}
  let actual
  try{actual=await probe(p)}catch{}
  if(!Array.isArray(actual))return finish('unknown')
  summary.inspected=true
  for(const h of expected){
    const matches=actual.filter(x=>x?.source==='project'&&typeof x.sourcePath==='string'&&path.isAbsolute(x.sourcePath)&&
      !path.relative(path.join(p.root,file),x.sourcePath)&&same(h,x))
    if(matches.length!==1)continue
    const [item]=matches
    summary.loaded++
    if(item.enabled===false)summary.disabled++
    if(item.trustStatus==='trusted'&&item.enabled===true)summary.trusted++
    if(['untrusted','modified'].includes(item.trustStatus))summary.untrusted++
  }
  if(summary.loaded!==summary.expected)return finish('unloaded')
  if(summary.disabled)return finish('disabled')
  if(summary.untrusted)return finish('untrusted')
  if(summary.trusted!==summary.expected)return finish('unknown')
  if(!recent)return finish('unavailable')
  if(!recent.last)return finish('waiting')
  if(!recent.pre)return finish('active')
  if(recent.preDenied)return finish('denied')
  return finish(recent.post>=recent.pre?'observed':'partial')
}
