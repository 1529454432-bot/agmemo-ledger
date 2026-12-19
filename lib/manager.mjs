import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {createHmac,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {errorText,hash,home,projects,readSource,requireThat,safeText,trustedPath,types} from './base.mjs'
import {localMark,parseFile,readNotes,restrictedNote} from './notes.mjs'
import {commitSection,undo} from './record.mjs'
import {versions,versionDetail,purgeHistory} from './ledger.mjs'
import {admin} from './organizer-admin.mjs'
import {writeback,writebackStatus} from './writeback-admin.mjs'
import {cacheAction,history} from './recent.mjs'
import {receipt,diagnostics} from './turns.mjs'
import {status} from './store.mjs'
import {projectCategory} from './setup.mjs'
import {browserReview,migrationStamp} from './global-browser.mjs'

const assets=new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/style.css',['style.css','text/css']]])
assets.set('/organize.js',['organize.js','text/javascript'])
assets.set('/organize.css',['organize.css','text/css'])
assets.set('/knowledge.js',['knowledge.js','text/javascript'])
assets.set('/writeback.js',['writeback.js','text/javascript'])
assets.set('/writeback.css',['writeback.css','text/css'])
assets.set('/research.js',['research.js','text/javascript'])
assets.set('/research.css',['research.css','text/css'])
const hubAssets=new Map([...assets,['/',['hub.html','text/html']],['/hub.js',['hub.js','text/javascript']],['/hub.css',['hub.css','text/css']]])
hubAssets.set('/skills.js',['skills.js','text/javascript'])
hubAssets.set('/skill-scope.js',['skill-scope.js','text/javascript'])
hubAssets.set('/skills.css',['skills.css','text/css'])
hubAssets.set('/global.js',['global.js','text/javascript'])
hubAssets.set('/global.css',['global.css','text/css'])
hubAssets.set('/migration.js',['migration.js','text/javascript'])
hubAssets.set('/migration.css',['migration.css','text/css'])
const launchAssets=new Map(['/review','/diagnostics','/global','/migration','/pair','/queue','/skill-update'].map(x=>[x,['open-review.html','text/html']]))
launchAssets.set('/open-review.js',['open-review.js','text/javascript'])
launchAssets.set('/skill-access',['open-review.html','text/html'])
launchAssets.set('/preferences',['open-review.html','text/html'])
launchAssets.set('/open-review.css',['open-review.css','text/css'])
launchAssets.set('/global-browser.js',['global-browser.js','text/javascript'])
for(const name of ['/migration.js','/migration.css'])launchAssets.set(name,hubAssets.get(name))

function projectLabel(p){
  const name=typeof p.label==='string'?p.label.trim():''
  if(!name||name.length>100||/[\r\n\\/]/u.test(name))return p.id
  try{safeText(name);return name}catch{return p.id}
}

// Opening the directory only inspects file metadata. Never open a note,
// SQLite store or model for another project while drawing the project list.
function describeProject(p,route){
  const entry={id:p.id,label:projectLabel(p),status:'offline',route:null,updatedAt:null}
  if(!fs.existsSync(p.root))return entry
  try{
    trustedPath(p.root,'memory','directory')
    const times=types.map(kind=>fs.statSync(trustedPath(p.root,'memory/'+kind+'.md')).mtimeMs)
    return {...entry,status:'ready',route,updatedAt:Math.max(...times)}
  }catch{return {...entry,status:'incomplete'}}
}

// A route is a session-local reference to a specific registration. Re-read
// the registry on every request so an old tab cannot follow a reassigned ID.
function directory(base,originProject){
  const salt=randomBytes(32)
  const route=p=>'/project/'+createHmac('sha256',salt).update(p.id+'\0'+p.root).digest('hex').slice(0,32)
  const list=()=>projects(base,{allowEmpty:true})
  return {
    global:async input=>{
      const {manageGlobal,assessNow,previewAssessment}=await import('./global-memory.mjs')
      if(input?.action==='previewAssessment')return previewAssessment(base,describeProject,input)
      if(input?.action==='assessNow')return assessNow(base,describeProject,input)
      const result=manageGlobal(base,describeProject,input)
      // The launch key and browser fragment stay opaque. Only the authenticated
      // manager can match the current link to its still-registered project.
      const focus=!input&&originProject?.()
      return focus?{...result,focusProject:focus.id}:result
    },
    skills:async input=>{
      const {manageSkills,recommendSkill}=await import('./skills.mjs')
      if(input?.action==='recommend')return recommendSkill(base,describeProject,input)
      return manageSkills(base,describeProject,input)
    },
    revision:()=>{
      const file=path.join(base,'projects.local.json')
      const info=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false})
      const stamp=info?[info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/'):'empty'
      return createHmac('sha256',salt).update(stamp).digest('hex').slice(0,32)
    },
    entries:()=>list().map(p=>describeProject(p,route(p))),
    resolve:target=>{
      const p=list().find(item=>route(item)===target)
      return p&&describeProject(p,target).status==='ready'?p:null
    }
  }
}
const footer=/\n+最近整理\s+\d{4}-\d\d-\d\d。?\s*$/u
function state(p){
  const notes=readNotes(p,{includeObsolete:true}).map(({id,title,kind,body,date,file,line,obsolete,flags})=>
    ({id,title,kind,body:body.replace(footer,'').trim(),date,file,line,obsolete,flags}))
  let cache,recent=[]
  try{cache=cacheAction(p,'status');recent=history(p)}
  catch(e){cache={mode:'locked',error:errorText(e)}}
  let log=[],historyError
  try{log=versions(p)}catch(e){historyError=errorText(e)}
  let organize
  try{organize=admin(p,{action:'status'})}catch(e){organize={error:errorText(e)}}
  let latest
  try{latest=receipt(p)}catch{latest={status:'unavailable'}}
  return {project:p.id,category:p.category,notes,cache,recent,receipt:latest,events:diagnostics(p),versions:log,historyError,organize,writeback:writebackStatus(p)}
}

function plan(p,input){
  const matches=readNotes(p,{includeObsolete:true}).filter(x=>x.id===input.id)
  requireThat(matches.length===1,'原文已变动或有重复小节，请刷新后核对')
  const [{file,line,date,body,title}]=matches
  const location=trustedPath(p.root,file)
  const current=readSource(location)
  const nl=current.includes('\r\n')?'\r\n':'\n'
  const lines=current.split(/\r?\n/u)
  const next=lines.findIndex((s,i)=>i>=line&&/^## /.test(s))
  const before=lines.slice(0,line-1).join('\n').trimEnd()
  const after=next<0?(body.match(footer)?.[0].trim()??''):lines.slice(next).join('\n').trimEnd()
  const old=parseFile(p,file,current)
  requireThat(old.some(r=>r.line===line&&r.id===input.id),'原文已变动，请刷新后核对')
  let replacement='',preview
  if(input.op==='edit'){
    const t=input.title,b=input.body
    requireThat(typeof t==='string'&&t.trim()&&t.length<=180&&!/[\r\n]/.test(t)&&
      typeof b==='string'&&b.trim()&&!/^(?:#\s|##\s|最近整理)|<!-- agent-memory:empty -->/mu.test(b),'请检查标题、正文和来源，每次只能修改一条')
    replacement='## '+date+' · '+t.trim()+'\n\n'+b.trim().replaceAll('\r\n','\n')
    // A full-body replacement is not permission to expand the audience.
    if(restrictedNote(matches[0])&&!restrictedNote({body:b}))replacement+='\n\n'+localMark
    preview=replacement
  }else{
    if(old.length===1)replacement='<!-- agent-memory:empty -->'
    preview='将从 '+file+' 移除「'+title+'」及其正文。修改历史中保留可恢复版本。'
  }
  const content=([before,replacement,after].filter(Boolean).join('\n\n')+'\n').replaceAll('\n',nl)
  safeText(content)
  requireThat(Buffer.byteLength(content)<=1024*1024,'文件过长，请先归档')
  const rows=parseFile(p,file,content,true)
  requireThat(rows.length===old.length-(input.op==='delete'?1:0),'正文不能改变其他小节')
  const confirm=hash(JSON.stringify([p.id,p.root,file,line,current,content])).slice(0,32)
  return {current,location,content,title,result:{file,status:'preview',preview,confirm}}
}
const actions={edit:['id','title','body'],delete:['id'],category:['category'],mode:['mode'],retention:[],clear:[],compact:[],forget:['id'],
  version:['id'],undo:['id'],purgeHistory:[],organize:['request'],writeback:['request']}
async function action(p,input,allowDefaults){
  const op=input?.op
  const optional=op==='mode'||op==='retention'?['shortDays','stageDays','shortLimit','stageLimit']:[]
  requireThat(typeof op==='string'&&Object.hasOwn(actions,op)&&
    Object.keys(input).every(k=>['op','confirm',...actions[op],...optional].includes(k)&&typeof input[k]==='string')&&
    actions[op].every(k=>Object.hasOwn(input,k)),'不支持此操作或参数')
  if(op==='category'){
    const result=projectCategory(p,input.category,{apply:input.confirm!==undefined,confirm:input.confirm})
    if(result.applied)return {status:'saved'}
    requireThat(result.changed,'已使用此类别，请刷新')
    return {status:'preview',preview:result.preview,confirm:result.confirm}
  }
  if(op==='version')return versionDetail(p,input.id)
  if(op==='organize'||op==='writeback'){
    const request=JSON.parse(input.request)
    const result=op==='organize'?admin(p,request,input.confirm):writeback(p,request,input.confirm,{allowDefaults})
    if(result.version)try{await status(p)}catch{result.warning='原文已更新，索引待检查'}
    return result
  }
  if(op==='purgeHistory')return purgeHistory(p,input.confirm)
  if(op==='edit'||op==='delete'||op==='undo'){
    const result=op==='undo'?undo(p,input.id,input.confirm):commitSection(p,input.confirm,()=>plan(p,input),input.title,{op})
    if(result.status==='saved')try{await status(p)}catch{result.warning='原文已更新，索引待检查'}
    return result
  }
  const result=cacheAction(p,op,{...input,apply:!!input.confirm,review:true})
  if(result.applied)return {status:'saved'}
  const modes={strict:'严格模式将清空本项目所有临时话题、阶段摘要和待复核草稿，并停用后续缓存。',
    standard:'保留话题、任务状态、脱敏研究摘要和候选草稿。切换到标准模式会移除已缓存原文，摘要和草稿将以明文保存在本机。',
    encrypted:'对后续符合条件的对话保存原文并加密临时库。客户端也需要使用同一密钥。'}
  const count=result.short+' 条短期话题、'+result.stage+' 条阶段摘要'+(result.drafts?'及 '+result.drafts+' 条待审草稿或体验卡':'')
  const preview={mode:modes[input.mode],clear:'清空本项目的 '+count+'，包含待处理内容和已缓存原文。长期笔记保持不变。',
    forget:'删除这条临时记忆。已生成的摘要和其他条目单独保留。',compact:'将尚未整理的短期话题按会话与主题合并为阶段摘要。原始话题仍会按期过期。'}
  const message=[preview[op]]
  if(result.requestedRetention){
    const prev=result.retention,next=result.requestedRetention
    message.push('短期记忆　'+prev.shortDays+' 天 → '+next.shortDays+' 天\n阶段摘要　'+prev.stageDays+' 天 → '+next.stageDays+' 天')
    const old=result.limits,limits=result.requestedLimits
    message.push('短期上限　'+old.short+' 条 → '+limits.short+' 条\n摘要上限　'+old.stage+' 条 → '+limits.stage+' 条')
    if(input.mode!=='strict'){
      const {short,stage,drafts=0}=result.expiring
      const originals=result.removesOriginals?'，包含对应的缓存原文':''
      message.push(short+stage+drafts?'立即清除 '+short+' 条短期记忆和 '+stage+' 条阶段摘要'+(drafts?'及 '+drafts+' 条草稿或体验卡':'')+originals+'。此操作无法撤销。':
        '本次调整不会使现有记录立即到期。')
    }
  }
  return {status:'preview',confirm:result.confirm,preview:message.filter(Boolean).join('\n\n'),expiring:result.expiring}
}
async function body(req){
  requireThat(req.headers['content-type']==='application/json','请使用 JSON')
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    requireThat(size<128*1024,'操作内容过长')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Single-project servers have no directory or project switch. Only an
// explicitly launched hub can resolve a directory route.
export function manage(p){
  requireThat(p?.id&&p.root&&p.base,'请选择已登记的项目')
  return serve(p,null)
}
export function hub(base=home){
  return serve(null,directory(base))
}

// Chat is not a trusted browser. Never give it the manager bearer,
// a redirect, or a capability to read or confirm anything.
export async function openBrowser(url){
  const win=process.platform==='win32'
  const command=win?path.join(process.env.SystemRoot,'System32','rundll32.exe'):process.platform==='darwin'?'open':'xdg-open'
  await promisify(execFile)(command,win?['url.dll,FileProtocolHandler',url]:[url],
    {windowsHide:true,timeout:10000,cwd:home})
}
export function reviewLauncher(p,launch=openBrowser){
  requireThat(p?.id&&p.root&&p.base,'请选择已登记的项目')
  return serve(p,null,launch)
}

function registration(p){
  try{
    const s=fs.statSync(p.root,{bigint:true})
    if(s.isDirectory())return [s.dev,s.ino,s.birthtimeNs].join('/')
  }catch{}
  return ''
}

// A single-use chat key grants only a launch. Pairing unlocks a limited
// queue, while a separate OS browser alone receives the hub fragment.
function globalLauncher(p,launch,{globalNotices,manageGlobal,blockedAssessment}){
  const manage=input=>manageGlobal(p.base,describeProject,input)
  const issued=new Map(),binding=registration(p)
  let manager,inline,busy=false,closed=false,lastOpen=0
  function issue(id,skills=false){
    requireThat(!closed&&binding&&typeof id==='string'&&(skills?/^(?:[a-f0-9]{64}|access|add|codex-secondary|gemini-web-delegate|agy-delegate|multi-agent-orchestrator|guide_[a-z][a-z0-9-]{1,62})$/.test(id):
      /^(?:[a-f0-9]{32}|auto|diagnosis(?:-[a-f0-9]{32})?|migration|queue)?$/.test(id)),'请重新打开全局记忆库入口')
    const diagnosis=id.startsWith('diagnosis-')?id.slice(10):''
    if(diagnosis){
      const project=registered()
      requireThat(project&&blockedAssessment(project,diagnosis),'来源项目中没有唯一匹配的拦截项。')
    }
    const now=Date.now(),key=randomBytes(24).toString('hex')
    for(const [k,item] of issued)if(item.expires<=now)issued.delete(k)
    if(issued.size>=128)issued.delete(issued.keys().next().value)
    issued.set(key,{id,skills,expires:now+30*60*1000,...diagnosis?{diagnosis,project:p.id}:{},
      ...id==='migration'?{stamp:migrationStamp(manage())}:{}})
    return (skills?/^[a-f0-9]{64}$/.test(id)?'/skill-update#':'/skill-access#':id==='queue'?'/queue#':id==='migration'?'/migration#':'/global#')+key
  }
  function registered(){
    if(closed)return
    const project=projects(p.base,{allowEmpty:true}).find(x=>x.id===p.id&&x.root===p.root)
    if(project&&registration(project)===binding&&describeProject(project).status==='ready')return project
  }
  async function external(entry,send){
    if(!manager){
      const current=await serve(null,directory(p.base,registered))
      if(closed){current.close();return send(410,{})}
      manager=current
      current.unref()
      current.closed.then(()=>{if(manager===current)manager=undefined})
    }
    // The source can change while the pairing window is open or the
    // authenticated server starts. Never redirect to a different finding.
    const project=registered()
    if(!project||entry.expires<=Date.now()||entry.diagnosis&&!blockedAssessment(project,entry.diagnosis))return send(410,{})
    await launch(manager.url+(entry.skills?':skills':':global')+(entry.id?':'+entry.id:''))
    return send(200,{opened:true})
  }
  async function open(req,send,timer,origin){
    const route=req.url.slice('/api/inline/'.length)
    if(req.url!=='/api/open'&&route!=='start'){
      const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization)?.[1]
      if(!inline||!token)return send(403,{})
      try{
        const result=await inline.handle(route,token,await body(req),send)
        if(!closed&&result===200)timer.refresh()
        return result
      }catch{return send(400,{})}
    }
    const embedded=req.url!=='/api/open'
    const key=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization)?.[1]
    const entry=issued.get(key)
    if(!entry)return send(403,{})
    let input
    try{input=await body(req)}catch{return send(400,{})}
    if(embedded&&entry.id==='migration'&&(input?.view!=='migration'||input.pair!==''))return send(403,{})
    if(embedded&&(entry.skills||entry.id==='queue'))return send(403,{})
    if(input?.view!==(entry.skills?'skills':entry.id==='queue'?'queue':embedded&&entry.id==='migration'?'migration':'global')||Object.keys(input).length!==(embedded?2:1)||
      embedded&&(typeof input.pair!=='string'||!/^(?:[0-9a-f]{64})?$/.test(input.pair)))return send(400,{})
    if(closed||!issued.has(key)||entry.expires<=Date.now())return send(410,{})
    if(busy||Date.now()-lastOpen<2500)return send(429,{})
    issued.delete(key)
    busy=true
    try{
      const project=registered()
      if(!project)return send(404,{})
      if(entry.skills&&entry.id.startsWith('guide_')){
        const {projectSkills}=await import('./skills.mjs')
        try{projectSkills(project,entry.id.slice(6))}catch{return send(410,{})}
      }
      if(entry.skills&&/^[a-f0-9]{64}$/.test(entry.id)){
        const {skillUpdate}=await import('./skills.mjs')
        if(skillUpdate(project)?.version!==entry.id)return send(410,{})
      }
      if(entry.diagnosis&&!blockedAssessment(project,entry.diagnosis))return send(410,{})
      const focused=!entry.skills&&!entry.diagnosis&&entry.id&&!['auto','diagnosis','migration','queue'].includes(entry.id)
      if(focused&&!globalNotices(project).some(row=>row.id===entry.id))return send(410,{})
      if(entry.expires<=Date.now())return send(410,{})
      if(!inline&&embedded)inline=browserReview({manage,registered,launch,external})
      lastOpen=Date.now()
      const result=embedded?await inline.begin(entry,input.pair,origin,send):await external(entry,send)
      if(!closed)timer.refresh()
      return result
    }catch{return send(503,{})}
    finally{busy=false}
  }
  return {issue,open,close(){closed=true;issued.clear();inline?.clear();manager?.close()}}
}

// The capability is in the fragment, never a URL query or a cookie.
async function serve(bound,folder,launch){
  const token=randomBytes(32).toString('hex')
  const opener=randomBytes(24).toString('hex')
  const jumps=launch?globalLauncher(bound,launch,await import('./global-memory.mjs')):null
  let lastOpen=0
  const files=folder?hubAssets:assets
  let origin,timer
  const server=createServer({requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    const send=(code,data,mime='application/json')=>{
      res.writeHead(code,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','X-Frame-Options':'DENY'})
      res.end(mime==='application/json'?JSON.stringify(data):data)
      return code
    }
    try{
      if('http://'+req.headers.host!==origin||req.headers.origin!==undefined&&req.headers.origin!==origin)return send(403,{})
      if(launch&&req.method==='GET'&&launchAssets.has(req.url)){
        const [name,mime]=launchAssets.get(req.url)
        return send(200,fs.readFileSync(trustedPath(home,'ui/'+name)),mime)
      }
      if(launch&&req.method==='POST'&&req.url.startsWith('/api/inline/')){
        if(req.headers.origin!==origin)return send(403,{})
        return await jumps.open(req,send,timer,origin)
      }
      if(launch&&req.method==='POST'&&req.url==='/api/open'){
        if(req.headers.origin!==origin)return send(403,{})
        if(req.headers.authorization!=='Bearer '+opener)return await jumps.open(req,send,timer,origin)
        const {id,view='review'}=await body(req)
        if(!validId(id)||!['review','diagnostics','preferences'].includes(view)||Date.now()-lastOpen<2500)return send(400,{})
        if(!projects(bound.base,{allowEmpty:true}).some(p=>p.id===bound.id&&p.root===bound.root))return send(404,{})
        lastOpen=Date.now()
        try{await launch(origin+'/#'+token+':'+view+':'+id)}catch{return send(503,{})}
        timer.refresh()
        return send(200,{opened:true})
      }
      const selected=folder&&/^(\/project\/[a-f0-9]{32})(\/api\/(?:state|action|health))?$/.exec(req.url)
      const resource=selected&&!selected[2]?assets.get('/'):files.get(req.url)
      if(req.method==='GET'&&resource){
        const [name,mime]=resource
        return send(200,fs.readFileSync(trustedPath(home,'ui/'+name)),mime)
      }
      const catalog=folder&&req.method==='GET'&&req.url==='/api/projects'
      const skills=folder&&req.url==='/api/skills'&&['GET','POST'].includes(req.method)
      const global=folder&&req.url==='/api/global'&&['GET','POST'].includes(req.method)
      const endpoint=folder?selected?.[2]:req.url
      const read=req.method==='GET'&&endpoint==='/api/state'
      const health=req.method==='GET'&&endpoint==='/api/health'
      const write=req.method==='POST'&&endpoint==='/api/action'
      if(!catalog&&!read&&!write&&!health&&!skills&&!global)return send(404,{})
      if(req.headers.authorization!=='Bearer '+token||req.method==='POST'&&req.headers.origin!==origin)return send(403,{error:'请从启动入口重新打开完整链接'})
      // Background checks only stat the registry and must not keep a
      // privileged session alive indefinitely.
      const poll=catalog&&req.headers['x-registry-revision']
      if(!poll)timer.refresh()
      if(global)return send(200,await folder.global(req.method==='POST'?await body(req):undefined))
      if(skills)return send(200,await folder.skills(req.method==='POST'?await body(req):undefined))
      if(catalog){
        const revision=folder.revision()
        res.setHeader('X-Registry-Revision',revision)
        if(poll===revision)return send(204)
        return send(200,{projects:folder.entries()})
      }
      const input=write?await body(req):null
      const p=bound?projects(bound.base).find(row=>row.id===bound.id&&row.root===bound.root):folder.resolve(selected[1])
      if(!p)return send(404,{error:'项目已移除、位置变更或记忆文件不可用，请返回记忆中心刷新。'})
      if(health){
        const {hookHealth}=await import('./hook-health.mjs')
        return send(200,await hookHealth(p))
      }
      send(200,read?{...state(p),label:projectLabel(p)}:await action(p,input,!!folder))
    }catch(e){send(400,{error:errorText(e)})}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  origin='http://127.0.0.1:'+server.address().port
  const close=()=>{clearTimeout(timer);jumps?.close();server.close();server.closeAllConnections()}
  const validId=id=>typeof id==='string'&&/^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?$/.test(id)
  timer=setTimeout(close,30*60*1000).unref()
  if(launch)return {link:(id='',view='review')=>{
    if((view==='global'||view==='skills')&&server.listening){
      const route=jumps.issue(id,view==='skills')
      timer.refresh()
      return origin+route
    }
    requireThat(validId(id)&&['review','diagnostics','preferences'].includes(view)&&server.listening,'请重新打开记忆中心入口')
    timer.refresh()
    return origin+'/'+view+'#'+opener+':'+id
  },unref:()=>server.unref(),close,closed:once(server,'close')}
  return {url:origin+'/#'+token,unref:()=>server.unref(),close,closed:once(server,'close')}
}
