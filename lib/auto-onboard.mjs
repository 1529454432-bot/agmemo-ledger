import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {home,projects,trustedPath,within} from './base.mjs'
import {discoveryHook,onboard} from './setup.mjs'

const same=(a,b)=>path.relative(a,b)===''
const windows=process.platform==='win32'
const key=dir=>windows?path.resolve(dir.replace(/^\\\\\?\\/,'')).toLowerCase():path.resolve(dir)

// Ignore multiline values, including examples that look like a project table.
// Hashes and delimiters inside quoted paths are ordinary path characters.
function* configLines(text){
  let quote=''
  for(const line of text.split(/\r?\n/)){
    let multiline=!!quote
    for(let i=0;i<line.length;i++){
      const ch=line[i]
      if(quote){
        if(quote[0]==='"'&&ch==='\\'){i++;continue}
        if(line.startsWith(quote,i)){i+=quote.length-1;quote=''}
      }else if(ch==='#')break
      else if(ch==='"'||ch==="'"){
        if(line.startsWith(ch.repeat(3),i)){
          quote=ch.repeat(3)
          multiline=true
          i+=2
        }else quote=ch
      }
    }
    if(quote.length===1)return
    if(!multiline)yield line.trim()
  }
}

// Recognize only the project tables written by Codex. Do not interpret
// workspace config, environment substitutions or text in multiline strings.
function trustTable(profile){
  const entries=new Map()
  const config=trustedPath(profile,'config.toml')
  if(fs.statSync(config).size>1024*1024)return entries
  const text=new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(config))
  let current=null
  for(const line of configLines(text)){
    if(line.startsWith('[')){
      current=null
      const m=/^\[projects\.(?:'([^']+)'|("(?:[^"\\]|\\.)+"))\]\s*(?:#.*)?$/.exec(line)
      if(!m)continue
      const name=m[1]??JSON.parse(m[2])
      if(!path.isAbsolute(name))continue
      const id=key(name)
      if(entries.has(id)){entries.set(id,false);continue}
      entries.set(id,false)
      current=id
    }else if(current&&/^trust_level\s*=/.test(line)){
      entries.set(current,/^trust_level\s*=\s*(["'])trusted\1\s*(?:#.*)?$/.test(line))
      current=null
    }
  }
  return entries
}

function destination(cwd,profile,base){
  const dir=fs.realpathSync.native(cwd)
  if(!same(dir,cwd)||!same(dir,fs.realpathSync.native(process.cwd())))return
  if(windows&&!/^[a-z]:\\/i.test(dir))return
  if(within(profile,dir)||within(base,dir)||within(dir,base)||within(dir,profile))return
  if(dir.split(path.sep).some(x=>['.git','.codex','.agents','node_modules'].includes(x.toLowerCase())))return
  const known=projects(base,{allowEmpty:true})
  if(known.some(p=>within(p.root,dir)))return
  const trusted=trustTable(profile)
  const user=os.homedir()
  for(let root=dir;root!==path.dirname(root);root=path.dirname(root)){
    const git=fs.lstatSync(path.join(root,'.git'),{throwIfNoEntry:false})
    const id=key(root)
    if(!git&&!trusted.has(id))continue
    if(!trusted.get(id)||git?.isSymbolicLink()||(!git&&!same(dir,root)))return
    if(within(root,user)||within(root,profile)||within(root,base)||known.some(p=>within(root,p.root)))return
    if([os.tmpdir(),...['Desktop','Documents','Downloads'].map(name=>path.join(user,name))].some(p=>same(root,p)))return
    if(windows&&[process.env.SystemRoot,process.env.ProgramFiles,process.env['ProgramFiles(x86)']].some(p=>p&&within(p,root)))return
    return root
  }
}

// The opt-in hook is independent of the per-project context and write hooks.
// Never open a transcript or process a prompt here, even on a stale invocation.
export async function autoOnboard(input,profile,base=home){
  if(input?.hook_event_name!=='SessionStart'||input.source!=='startup'||input.agent_id||
    input.permission_mode==='plan'||typeof input.session_id!=='string'||!input.session_id.trim()||
    typeof input.cwd!=='string'||!path.isAbsolute(input.cwd)||!profile||!path.isAbsolute(profile))return {}
  profile=path.resolve(profile)
  for(let attempt=0;attempt<8;attempt++){
    let root
    try{
      if(discoveryHook('status',{root:profile},base).mode!=='auto')return {}
      root=destination(input.cwd,profile,base)
    }catch{return {}}
    if(!root)return {}
    try{
      const result=onboard({root,apply:true},base,true)
      if(!result)return {}
      const mode=result.organizer==='session'?'已开启现有客户端整理，默认包括标准缓存中的脱敏摘要。':''
      const other=result.warnings?.join('')||(result.organizer?'已配置 Antigravity，请在客户端审阅。':'')
      const cache=result.cache==='standard'?'已开启标准缓存，在本机保留话题、进度和研究摘要。':
        result.cache==='preserved'?'已保留原有缓存设置。':'普通聊天缓存默认关闭。'
      // SessionStart runs inside Codex. Check the generated files locally
      // without launching another client or guessing a trust decision.
      let check='接入检查待核实。'
      try{
        const {hookHealth}=await import('./hook-health.mjs')
        const p=projects(base).find(x=>x.id===result.project&&x.root===root)
        const h=await hookHealth(p,()=>null)
        check=h.state==='unknown'?'接入检查匹配 '+h.configured+'/'+h.expected+' 项钩子，尚未核实信任和运行状态。':h.message
      }catch{}
      return {systemMessage:'AgentMemory 已自动接入本项目，可在记忆中心查看。'+cache+mode+other+check+
        '请在 Codex 用 /hooks 核对项目钩子，另开对话后查看「写回诊断 → 近期回执 → 接入检查」。'}
    }catch(e){
      if(e.code!=='EEXIST'||e.path!==path.join(base,'.registry.lock'))break
      await delay(20*(attempt+1))
    }
  }
  return {systemMessage:'AgentMemory 未自动接入。请检查已有记忆文件、Codex 配置或目录权限，再用 onboard 预览。'}
}
