import fs from 'node:fs'
import path from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {requireThat,trustedPath,validateCwd} from './base.mjs'
import {antiConfig} from './setup.mjs'
import {serverName} from './policy.mjs'

function installed(p,name){
  const folder=trustedPath(p.root,'.agents','directory')
  const read=file=>{
    const f=trustedPath(folder,file)
    requireThat(fs.statSync(f).size<1024*1024,'客户端配置过大')
    return JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''))
  }
  const server=read('mcp_config.json').mcpServers?.[name]
  const hooks=read('hooks.json')['agent-memory']
  const versions=[antiConfig(p,true),antiConfig(p,false,true)]
  requireThat(versions.some(x=>isDeepStrictEqual(server,x.server))&&versions.some(x=>isDeepStrictEqual(hooks,x.hooks)),'工作区未启用当前完整配置，请先审阅 connect 预览')
  return {name,command:server.command,args:server.args,env:[]}
}
// The optional ACP launcher forwards all requests without logging. Only the
// project-scoped session setup can gain an explicitly configured stdio server.
// Do not interfere with the IDE's responses to permission requests.
export function bindSession(p,raw){
  if(!/"session\/(?:new|load|resume|fork)"/.test(raw))return raw
  let frame
  try{frame=JSON.parse(raw)}catch{return raw}
  if(!['session/new','session/load','session/resume','session/fork'].includes(frame?.method))return raw
  const params=frame.params
  validateCwd(p,params?.cwd)
  for(const list of [params.workspacePaths,params.workspaceFolders]){
    if(list!==undefined){
      requireThat(Array.isArray(list)&&list.length===1,'只支持单个项目工作区')
      validateCwd(p,list[0])
    }
  }
  const servers=params.mcpServers??[]
  requireThat(Array.isArray(servers),'客户端的 MCP 参数无效')
  const name=serverName(p)
  const local=installed(p,name)
  requireThat(!servers.some(s=>s?.name!==name&&/^agent_memory_/.test(s?.name??'')),'不能同时绑定多个项目服务')
  const existing=servers.filter(s=>s?.name===name)
  if(existing.length){
    requireThat(existing.length===1&&isDeepStrictEqual(existing[0],local),'客户端已有不同的同名服务，未替换')
    return raw
  }
  params.mcpServers=[...servers,local]
  return JSON.stringify(frame)
}
export function configuration(p){
  const file=trustedPath(p.base,'acp.mjs')
  return {command:process.execPath,args:[file,'--project',p.id],cwd:path.resolve(p.root)}
}
