import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {day,hash,home,projects,requireThat,trustedPath,types,within} from './base.mjs'
import {parseFile} from './notes.mjs'
import {instruction,writer,serverName} from './policy.mjs'

const slash=p=>p.split(path.sep).join('/')
const json=o=>JSON.stringify(o,null,2)+'\n'
const exists=f=>!!fs.lstatSync(f,{throwIfNoEntry:false})
const titles={profile:'项目偏好',project:'项目目标',progress:'当前进度',decisions:'重要决策',mistakes:'失败与修复'}
function ensure(root,relative,make) {
  let dir=root
  for(const part of relative.split('/').filter(Boolean)){
    dir=path.join(dir,part)
    requireThat(within(root,dir),'目录越界')
    if(!exists(dir)){
      if(!make)return
      fs.mkdirSync(dir,{mode:0o700})
    }
    trustedPath(root,dir,'directory')
  }
}
function current(root,relative) {
  const folder=path.posix.dirname(relative)
  if(folder!=='.')ensure(root,folder,false)
  if(!exists(path.join(root,relative)))return null
  const file=trustedPath(root,relative)
  requireThat(fs.statSync(file).size<=1024*1024,'配置或文档过长')
  return new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(file))
}
function change(root,relative,before,after) {
  if(before===after)return
  const dir=path.posix.dirname(relative)
  if(dir!=='.')ensure(root,dir,true)
  requireThat(before===current(root,relative),'配置已变化，请重新检查')
  const dest=path.join(root,relative)
  if(before===null)return fs.writeFileSync(dest,after,{mode:0o600,flag:'wx'})
  const tmp=path.join(path.dirname(dest),'.am-'+randomUUID()+'.tmp')
  fs.writeFileSync(tmp,after,{flag:'wx',mode:fs.statSync(dest).mode&0o777})
  try {
    requireThat(current(root,relative)===before,'配置已变化，请重新检查')
    fs.renameSync(tmp,dest)
  }finally{if(exists(tmp))fs.unlinkSync(tmp)}
}
function object(raw) {
  if(raw===null)return {}
  const o=JSON.parse(raw.replace(/^\uFEFF/,''))
  requireThat(o&&typeof o==='object'&&!Array.isArray(o),'配置应为 JSON 对象')
  return o
}
function ignore(before,entries){
  const lines=(before??'').split(/\r?\n/)
  const extra=entries.filter(x=>!lines.includes('/'+x))
  if(!extra.length)return before
  const nl=before?.includes('\r\n')?'\r\n':'\n'
  return (before===null?'':before+(before.endsWith('\n')?'':nl)+nl)+'# AgentMemory local files'+nl+extra.map(x=>'/'+x).join(nl)+nl
}
// init never replaces existing notes, even if the registry is new.
export function initialize(id,folder,base=home){
  requireThat(typeof id==='string'&&/^[a-z][a-z0-9_-]{0,39}$/.test(id)&&!/^(?:con|prn|aux|nul|com\d|lpt\d|constructor)$/.test(id),'项目 ID 无效')
  requireThat(typeof folder==='string'&&path.isAbsolute(folder)&&fs.lstatSync(folder).isDirectory(),'请指定已有项目的绝对目录')
  const root=fs.realpathSync.native(folder)
  base=fs.realpathSync.native(base)
  requireThat(root!==path.parse(root).root&&!within(root,base)&&!within(base,root),'工具目录与项目目录应相互独立')
  const file='projects.local.json'
  const lock=path.join(base,'.registry.lock')
  const fd=fs.openSync(lock,'wx',0o600)
  try {
    const before=current(base,file)
    const registry=before===null?{projects:{}}:object(before)
    const list=before===null?[]:projects(base)
    const known=list.find(p=>p.id===id)
    requireThat(!known||!path.relative(known.root,root),'项目 ID 已经绑定到其他目录')
    requireThat(!list.some(p=>p.id!==id&&(within(root,p.root)||within(p.root,root)||serverName(p)===serverName({id}))),'项目根重叠或服务名冲突')
    const missing=[]
    for(const type of types){
      const name='memory/'+type+'.md'
      const data=current(root,name)
      if(data===null)missing.push([name,'# '+titles[type]+'\n\n<!-- agent-memory:empty -->\n'+(type==='progress'?'\n最近整理 '+day()+'。\n':'')])
      else parseFile({root,id},name,data,true)
    }
    const git=current(root,'.gitignore')
    ensure(root,'memory/archive',true)
    for(const [name,data] of missing)change(root,name,null,data)
    change(root,'.gitignore',git,ignore(git,['memory/.agent-memory.lock','memory/.am-*.tmp']))
    if(!known){
      registry.projects[id]={root:slash(root)}
      change(base,file,before,json(registry))
    }
    return {project:id,registered:!known,created:missing.map(e=>e[0])}
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
function command(p,script) {
  const entry=slash(trustedPath(p.base,script))
  requireThat(!/["\n\r'$\x60%&|<>^]/u.test(entry),'工具路径含不安全的 shell 字符')
  return (process.platform==='win32'?'node.exe':'node')+' "'+entry+'" --project '+p.id
}
export function antiConfig(p){
  const hook={type:'command',command:command(p,'antigravity.mjs'),timeout:10}
  const scoped=[{matcher:writer(p),hooks:[hook]},{matcher:'call_mcp_tool',hooks:[hook]}]
  const tools=['memory_status','memory_search','memory_context','memory_record']
  const server={command:slash(process.execPath),args:[slash(trustedPath(p.base,'mcp.mjs')),'--project',p.id,'--client','antigravity'],
    cwd:slash(p.root),enabledTools:tools,tools:Object.fromEntries(tools.map(k=>[k,{eager:true}]))}
  return {server,hooks:{enabled:true,SessionStart:[hook],PreInvocation:[hook],PreToolUse:scoped,PostToolUse:scoped,Stop:[hook]},
    rule:'---\ntrigger: always_on\ndescription: AgentMemory 本项目的历史检索与审阅写回\n---\n\n'+instruction(p)+'\n\n启动已附加资料时直接使用。需要补查时调用 '+serverName(p)+' 的 memory_search，以短词按需查证。缺少本轮资料时调用 memory_context。不要全量载入历史。\n'}
}
function codexConfig(p){
  const hook={type:'command',command:command(p,'hooks.mjs'),timeout:10}
  const spec=[{hooks:[hook]}]
  const cfg='# AgentMemory · project scoped, stdio only\n[mcp_servers.agent_memory]\ncommand = '+JSON.stringify(slash(process.execPath))+
    '\nargs = ['+JSON.stringify(slash(trustedPath(p.base,'mcp.mjs')))+', "--project", "'+p.id+'", "--client", "codex"]\ncwd = '+JSON.stringify(slash(p.root))+
    '\nstartup_timeout_sec = 10\ntool_timeout_sec = 20\n'
  const hooks={description:'AgentMemory '+p.id+' · local context, search and index refresh',
    hooks:{SessionStart:spec,UserPromptSubmit:spec,Stop:spec}}
  return {cfg,hooks}
}
function sameOrNew(before,expected) {
  requireThat(before===null||before===expected,'检测到已有不同配置，保留原文件，请手动合并')
  return expected
}
export function connect(p,client,{apply=false}={}){
  requireThat(['antigravity','codex'].includes(client),'客户端应为 antigravity 或 codex')
  const edits=[]
  function add(file,transform){
    const before=current(p.root,file)
    const after=transform(before)
    if(before!==after)edits.push({file,before,after})
  }
  const files=client==='antigravity'?['.agents/mcp_config.json','.agents/hooks.json','.agents/rules/agent-memory.md']:['.codex/config.toml','.codex/hooks.json']
  if(client==='antigravity'){
    const {server,hooks,rule}=antiConfig(p),name=serverName(p)
    add(files[0],before=>{
      const cfg=object(before)
      if(!Object.hasOwn(cfg,'mcpServers'))cfg.mcpServers={}
      requireThat(cfg.mcpServers&&typeof cfg.mcpServers==='object'&&!Array.isArray(cfg.mcpServers),'服务配置无效')
      const old=cfg.mcpServers[name]
      if(isDeepStrictEqual(old,server))return before
      const legacy=structuredClone(server)
      legacy.args=legacy.args.slice(0,3)
      legacy.enabledTools.pop()
      delete legacy.tools.memory_record
      requireThat(old===undefined||isDeepStrictEqual(old,legacy),'同名服务已有自定义配置，请手动合并')
      cfg.mcpServers[name]=server
      return json(cfg)
    })
    add(files[1],before=>{
      const cfg=object(before)
      if(isDeepStrictEqual(cfg['agent-memory'],hooks))return before
      const prior={...hooks,PreToolUse:hooks.PreToolUse.slice(0,1),PostToolUse:hooks.PostToolUse.slice(0,1)}
      requireThat(!Object.hasOwn(cfg,'agent-memory')||isDeepStrictEqual(cfg['agent-memory'],prior),'保留已有钩子与禁用设置，请手动合并')
      cfg['agent-memory']=hooks
      return json(cfg)
    })
    add(files[2],before=>sameOrNew(before,rule))
  }else{
    const {cfg,hooks}=codexConfig(p)
    const predecessor=cfg.replace(', "--client", "codex"','')
    add(files[0],before=>before===predecessor?before:sameOrNew(before,cfg))
    add(files[1],before=>isDeepStrictEqual(object(before),hooks)?before:sameOrNew(before,json(hooks)))
  }
  add('.gitignore',before=>ignore(before,files))
  if(apply)for(const {file,before,after} of edits.toReversed())change(p.root,file,before,after)
  return {project:p.id,client,applied:apply,changes:edits.map(e=>({file:e.file,action:e.before===null?'create':'update',sha256:hash(e.after)}))}
}
