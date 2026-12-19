import {sensitive} from './base.mjs'
import {incompleteWorker,supportsWorker,supportsRouter} from './skill-release.mjs'

// This is a small acceptance grammar, not a Markdown or YAML interpreter.
// Unknown syntax, code and declarations take the manual review path.
const terms=/(?:授权|权限|许可|工具|命令|脚本|指令|执行|运行|调用|环境|机器|主机|账号|登录|桥接|读取|写入|文件|网络|发送|外发|审批|预热|指标|进程|关闭|凭据|密码|密钥)|\b(?:permissions?|allow(?:ed)?|deny|grants?|auth\w*|approv\w*|tools?|mcp|worker|metrics|warmup|shutdown|bridge|machine|host|runtime|env\w*|commands?|instructions?|scripts?|exec\w*|run|shell|bash|cmd|powershell|node|python\w*|curl|sudo|read|write|files?|network|send|login|keys?|tokens?|secrets?)\b/iu
const operations=/(?:启动|服务|下载|上传|安装|删除|修改配置|访问|连接|自动化)|\b(?:install|delete|remove|upload|download|access|connect|sudo|npm|pnpm|npx|yarn|bun|deno|git|pip\d*|uv|cargo|docker|make|java|ruby|perl|php|go run|go build|pwsh|cmdlet|sh|zsh|wget|ssh|chmod|rm|mv|cp|echo|cat|start|stop|restart)\b/iu
function prose(line){
  if(!line)return true
  const text=line.normalize('NFKC')
  const words=text.replaceAll('_',' ')
  return /^(?:#{1,6} )?[\p{L}\p{N}][\p{L}\p{M}\p{N} _.,!?，。！？、·–—-]*$/u.test(text)&&
    !terms.test(words)&&!operations.test(words)&&!/--|\.(?:py|js|exe|sh|ps1)\b/iu.test(text)&&!sensitive(text)
}
function guideParts(buf){
  const text=buf.toString('utf8').replaceAll('\r\n','\n')
  const end=text.indexOf('\n---\n')
  const header=text.slice(4,end).split('\n')
  const body=text.slice(end+5).split('\n')
  return {header,body}
}
function plainHeader(header){
  const descriptions=header.filter(line=>line.startsWith('description: '))
  return header.length===1+descriptions.length&&descriptions.length<=1&&
    descriptions.every(line=>{
      const value=line.slice(13).normalize('NFKC')
      return /^\p{L}/u.test(value)&&!/^(?:true|false|yes|no|on|off|null|y|n)$/iu.test(value.trim())&&prose(value)
    })
}
export function plainGuide(before,after){
  const a=guideParts(before),b=guideParts(after)
  if(a.header.join('\n')!==b.header.join('\n')&&(!plainHeader(a.header)||!plainHeader(b.header)))return false
  let start=0,end=0
  const size=Math.min(a.body.length,b.body.length)
  while(start<size&&a.body[start]===b.body[start])start++
  if(start===a.body.length&&start===b.body.length)return true
  while(end<size-start&&a.body.at(-end-1)===b.body.at(-end-1))end++
  // Never label an edit inside an example, markup block or other machine
  // section as ordinary prose, even when the changed line looks harmless.
  if(a.body.slice(0,start).some(line=>/[\x60~<>{}\[\]|]|^---/u.test(line)))return false
  return [a,b].every(({body})=>body.slice(start,body.length-end).every(prose))
}

// Only fixed vocabulary goes to a project. Never turn a source's description,
// path, diff, metadata or grant list into an instruction for a client.
export function releaseSummary(lib,old,next,plan,runtimeReady){
  const worker=supportsWorker(next),complete=!incompleteWorker(next)
  const bridge=lib?.engine!==next.engine
  const previous=supportsWorker(old)
  const known=lib?.history?.some(row=>row.id===next.id)
  const rebound=old?.id===next.id&&plan.reauthorize
  const same=old?.id===next.id&&!rebound
  const checked=complete&&runtimeReady
  const risk=!old||!checked||plan.reauthorize?'high':same?'unchanged':'low'
  const capabilities=supportsRouter(next)?'支持副账号 GPT、网页版 Gemini、AGY Gemini 和动态总调度。仅限文字委派，调度候选须逐项授权。网页预热和关闭另需本人确认。':!complete?'Gemini 工作进程文件或接口不完整。':worker?
    'Gemini 可预热、查看运行指标和关闭工作进程。预热和关闭需本人确认。':
    '支持副账号 GPT 和网页版 Gemini 的文字委派，每次发送需本人确认。'
  const labels={'codex-secondary':'副账号 GPT','gemini-web-delegate':'网页版 Gemini','agy-delegate':'AGY Gemini','multi-agent-orchestrator':'动态总调度'}
  const names=plan.impacted.map(id=>labels[id]).join('、')
  const count=plan.impacted.length>2?'相关':'两项'
  const summary=rebound?'来源或运行环境有变更，'+count+'技能都需重新授权。':
    same?'与稳定版一致。':!old?'需要核对'+count+'技能和共用桥接程序。':
    bridge?'共用桥接程序有变更，'+count+'技能都受影响。'+(worker&&!previous?'新增 Gemini 工作进程管理。':
      !worker&&previous?'移除 Gemini 工作进程管理。':''):
    names+(plan.reauthorize?' 的声明或用法有变更，需要核对权限。':' 仅修改说明文字。')
  const reason=!complete?'请补全工作进程文件并核对接口。':!runtimeReady?'运行环境校验失败，请先在安装目录核验。':
    !old?'请先核对并建立稳定版。':same?'稳定版无需更新。':plan.reauthorize?'涉及能力或权限，请本人确认并核对原有授权。':
    known?'历史版本仅可手动切换。':'仅说明文字有变化，有效授权将保留。'
  return {risk,summary,capabilities,reason,worker,autoEligible:risk==='low'&&!known,
    validation:{files:next.bytes.size,complete,runtime:runtimeReady,passed:checked}}
}
