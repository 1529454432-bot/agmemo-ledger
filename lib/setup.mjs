import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {day,hash,home,projects,requireThat,safeText,trustedPath,types,within,categoryNames,writeRules,admissionDefaults,admissionRules} from './base.mjs'
import {identity as sharingIdentity} from './shared-scope.mjs'
import {inheritSkills} from './skill-scope.mjs'
import {parseFile} from './notes.mjs'
import {instruction,previousInstruction,v10Instruction,v11Instruction,v12Instruction,v13Instruction,reviewInstruction,diagnosticsInstruction,isolationInstruction,globalInstruction,writer,serverName} from './policy.mjs'
import {registerSession} from './organize.mjs'
import {registerStandardCache} from './recent.mjs'

const slash=p=>p.split(path.sep).join('/')
const json=o=>JSON.stringify(o,null,2)+'\n'
const exists=f=>!!fs.lstatSync(f,{throwIfNoEntry:false})
const titles={profile:'项目偏好',project:'项目目标',progress:'当前进度',decisions:'重要决策',mistakes:'失败与修复'}
function ensure(root,relative,make,created) {
  let dir=root
  for(const part of relative.split('/').filter(Boolean)){
    dir=path.join(dir,part)
    requireThat(within(root,dir),'目录越界')
    if(!exists(dir)){
      if(!make)return
      fs.mkdirSync(dir,{mode:0o700})
      created?.push(dir)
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
function change(root,relative,before,after,created) {
  if(before===after)return
  const dir=path.posix.dirname(relative)
  if(dir!=='.')ensure(root,dir,true,created)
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
// Skill grants live on the registration, never in a project checkout.
// Use the same lock and optimistic atomic replacement as onboarding. A
// synchronous read-only action can also pin a grant until a process starts.
export function withRegistry(base,fn){
  const lock=path.join(base,'.registry.lock'),file='projects.local.json'
  const fd=fs.openSync(lock,'wx',0o600)
  let undo
  try{
    const before=current(base,file),registry=object(before)
    // A hub migration may need the new categories visible while its SQLite
    // transaction is still open. Revert the exact registry on commit failure.
    const setCategories=values=>{
      requireThat(!undo&&Object.keys(values).length===Object.keys(registry.projects).length,'项目清单已改变')
      for(const [id,entry] of Object.entries(registry.projects)){
        const category=values[id]
        requireThat(typeof category==='string'&&Object.hasOwn(categoryNames,category),'请核对项目类别')
        if(category==='general')delete entry.category
        else entry.category=category
      }
      const after=json(registry)
      change(base,file,before,after)
      undo=()=>change(base,file,after,before)
    }
    const {save,value,edit}=fn(registry,setCategories)
    if(save){
      if(edit){
        // Accept only the exact five-to-seven-tool migration for a binding
        // that still exists. No arbitrary file or caller-supplied transform.
        const p=projects(base).find(row=>row.root===edit.root)
        const old=object(before).projects
        const changed=Object.keys(registry.projects).filter(id=>
          !isDeepStrictEqual(old[id]?.skillAccess,registry.projects[id].skillAccess))
        requireThat(hasSkills(registry)&&p&&path.resolve(registry.projects[p.id].root)===p.root&&
          changed.length===1&&changed[0]===p.id&&isDeepStrictEqual(edit,skillToolEdit(p)),
          '项目或工具配置已变化，请刷新后核对')
        change(edit.root,edit.file,edit.before,edit.after)
      }
      try{change(base,file,before,json(registry))}
      catch(error){
        if(edit&&current(edit.root,edit.file)===edit.after)change(edit.root,edit.file,edit.after,edit.before)
        throw error
      }
    }
    return value
  }catch(error){
    if(undo)undo()
    throw error
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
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
  return setup(id,folder,base,{apply:true})
}
// Project settings share the registration lock with automatic enrollment.
// Never take the category from a project file, a model or a tool argument.
export function projectCategory(p,category,{apply=false,confirm}={}){
  const names=categoryNames
  requireThat(typeof category==='string'&&Object.hasOwn(names,category),'项目类别应为 '+Object.keys(names).join('、'))
  const file='projects.local.json',lock=path.join(p.base,'.registry.lock')
  const fd=apply?fs.openSync(lock,'wx',0o600):null
  try{
    const before=current(p.base,file)
    const registry=object(before)
    const entry=registry.projects?.[p.id]
    requireThat(entry&&path.resolve(entry.root)===p.root,'项目绑定已变更，请刷新')
    const previous=entry.category??'general'
    requireThat(Object.hasOwn(names,previous),'项目已有未知类别，请手动核对')
    const changed=previous!==category
    const digest=hash(JSON.stringify(['category',p.id,p.root,before,category])).slice(0,32)
    if(confirm!==undefined)requireThat(changed&&confirm===digest,'预览已过期，请刷新项目类别')
    if(apply&&changed){
      if(category==='general')delete entry.category
      else entry.category=category
      change(p.base,file,before,json(registry))
    }
    const scope={general:'恢复通用判定，研究型问句不再单独识别。',research:'证明、推导、反例和实验复现等任务可分项记录有依据的观察、局限、推测和未解决问题。',
      game:'复核引擎调试、玩法和资产验证。',hardware:'复核设计审查、电路测量和故障定位。',career:'关注岗位分析和求职流程，保护个人资料。',product:'复核产品验证和运营决策。',
      software:'复现缺陷、分析构建故障和回归测试时复核新成果。',learning:'订正错题和复盘易错点后复核有依据的结论。',writing:'统一术语、校对和修订文稿后复核已验证的变更。'}
    const preview=names[previous]+' → '+names[category]+'\n'+scope[category]+'\n从下一轮生效。类别变化会改变同类共享记忆访问范围。已有笔记、缓存和审批设置保持不变。'
    return {project:p.id,previous,category,changed,applied:apply,...apply?{}:{preview,confirm:digest}}
  }finally{if(fd!==null){fs.closeSync(fd);fs.unlinkSync(lock)}}
}
export function projectWriteback(p,values,confirm){
  writeRules(values)
  const file='projects.local.json',lock=path.join(p.base,'.registry.lock')
  const fd=confirm?fs.openSync(lock,'wx',0o600):null
  try{
    const before=current(p.base,file),registry=object(before),entry=registry.projects?.[p.id]
    requireThat(entry&&fs.realpathSync.native(entry.root)===p.root,'项目绑定已变更，请刷新')
    const prior=writeRules(entry.writeback,entry.category)
    const next=writeRules({...prior,...values})
    requireThat(!isDeepStrictEqual(prior,next),'写回规则未变化或已应用，请刷新')
    const check=hash(JSON.stringify(['writeback',p.id,p.root,before,next])).slice(0,32)
    const details=cfg=>'任务空闲 '+cfg.taskMinutes+' 分钟后结束。'+
      (cfg.maxEntries?'每轮最多保存 '+cfg.maxEntries+' 项。':'单轮保存不限量。')+
      (cfg.reviewOnly.length?'仅人工复核 '+cfg.reviewOnly.map(k=>titles[k]).join('、')+'。':'')+
      (cfg.auditEnabled?'允许通过终端单独预览并确认模型复核。':'独立成果复核关闭。')
    if(!confirm)return {status:'preview',preview:'当前规则\n'+details(prior)+'\n\n新规则\n'+details(next)+
      '\n只读、禁止记录、证据与确认要求保持不变。',confirm:check}
    requireThat(check===confirm,'写回规则已变化，请重新核对')
    if(isDeepStrictEqual(next,writeRules(undefined,entry.category)))delete entry.writeback
    else entry.writeback=next
    change(p.base,file,before,json(registry))
    return {status:'saved',settings:next}
  }finally{if(fd!==null){fs.closeSync(fd);fs.unlinkSync(lock)}}
}
const ruleNames={maxCorrections:'单项修正上限',semanticReview:'智能体核实事实归因',conventions:'项目约定',
  ambiguous:'未确认的适用范围',paths:'本机路径',contacts:'联系方式',research:'研究参数与过程提取'}
const displayRule=x=>({true:'开启',false:'关闭',ask:'询问本人',skip:'跳过',redact:'允许脱敏修正',block:'拦截',review:'仅人工复核'})[x]??x
export function projectPrivacy(p,scope,values,confirm){
  requireThat(['project','default'].includes(scope)&&values&&typeof values==='object'&&!Array.isArray(values)&&
    Object.keys(values).every(k=>Object.hasOwn(admissionDefaults,k)),'不支持此隐私与写入设置')
  const global=scope==='default',file='projects.local.json',lock=path.join(p.base,'.registry.lock')
  const fd=confirm?fs.openSync(lock,'wx',0o600):null
  try{
    const before=current(p.base,file),registry=object(before),entry=registry.projects?.[p.id]
    requireThat(entry&&fs.realpathSync.native(entry.root)===p.root,'项目绑定已变更，请刷新')
    const inherited=admissionRules(registry.admissionDefaults)
    const prior=global?inherited:entry.admission??{},next={...prior}
    for(const [k,v] of Object.entries(values)){
      if(v===null&&!global)delete next[k]
      else next[k]=v
    }
    admissionRules(next)
    const keys=Object.keys(admissionDefaults).filter(k=>prior[k]!==next[k])
    requireThat(keys.length,'设置未变化或已应用，请刷新')
    const check=hash(JSON.stringify(['privacy',scope,p.id,p.root,before,next])).slice(0,32)
    const count=Object.values(registry.projects).filter(e=>keys.some(k=>!Object.hasOwn(e.admission??{},k))).length
    const show=(config,k)=>Object.hasOwn(config,k)?displayRule(config[k]):'跟随默认（'+displayRule(inherited[k])+'）'
    const preview=(global?'本机默认 · 影响 '+count+' 个项目中仍跟随默认的选项及今后新项目。':'仅本项目 · '+p.id+'。')+
      '\n\n'+keys.map(k=>ruleNames[k]+'　'+show(prior,k)+' → '+show(next,k)).join('\n')+
      '\n\n旧凭证可能失效。不会重试已拒绝的写入、清除已有内容或更改缓存模式。凭据、用户禁止和项目隔离始终受保护。'
    if(!confirm)return {status:'preview',preview,confirm:check}
    requireThat(check===confirm,'设置或影响范围已变化，请重新核对')
    if(global)registry.admissionDefaults=next
    else if(Object.keys(next).length)entry.admission=next
    else delete entry.admission
    change(p.base,file,before,json(registry))
    return {status:'saved'}
  }finally{if(fd!==null){fs.closeSync(fd);fs.unlinkSync(lock)}}
}
// The opt-in is installation-local. Copy it once, only for new bindings.
// Neither a workspace file nor the client can choose a provider or opt in.
export function organizerDefaults(mode,confirm,base=home){
  return installationDefault(mode,confirm,base,'newProjectOrganizer','manual','session')
}
export function cacheDefaults(mode,confirm,base=home){
  return installationDefault(mode,confirm,base,'newProjectCache','strict','standard')
}
const presetDescriptions={
  standard:'首次登记时开启标准缓存。在本机以明文保存话题关键词、任务状态、脱敏研究摘要和复核线索，默认短期 7 天 400 条、阶段摘要 14 天 200 条，不保存对话原文。客户端召回或整理时可能将摘要提供给模型。',
  strict:'首次登记时使用严格模式，不保存临时话题。',
  session:'新登记项目使用现有客户端定期整理。首次 init、onboard 或自动接入会配置 Codex 和 Antigravity 的项目服务、钩子与忽略项。符合条件的会话可领取本项目的长期笔记摘录及标准缓存中的临时话题和脱敏实验摘要，消耗客户端额度。',
  manual:'新登记项目恢复手动整理。恢复 init 和 onboard 原有的客户端接入范围。'
}
function installationDefault(mode,confirm,base,key,off,on){
  const cache=key==='newProjectCache',label=cache?'缓存':'整理'
  requireThat(['status',off,on].includes(mode)&&
    (confirm===undefined||mode!=='status'&&typeof confirm==='string'&&/^[a-f0-9]{32}$/.test(confirm)),'请检查新项目'+label+'参数')
  base=fs.realpathSync.native(base)
  const file='projects.local.json',lock=path.join(base,'.registry.lock')
  const fd=confirm?fs.openSync(lock,'wx',0o600):null
  try{
    const before=current(base,file)
    const registry=before===null?{projects:{}}:object(before)
    projects(base,{allowEmpty:true})
    const previous=registry[key]??off
    requireThat([off,on].includes(previous),'已有未知的新项目'+label+'设置，请手动核对')
    if(mode==='status')return {mode:previous}
    requireThat(mode!==previous,'新项目'+label+'设置没有变动')
    const check=hash(JSON.stringify([cache?'new-project-cache':'new-project-organizer',base,before,mode])).slice(0,32)
    if(!confirm){
      const preview=presetDescriptions[mode]+'\n'+(cache?
        '仅影响本安装以后登记且没有缓存设置的项目。保留已有项目、整理设置、信任与审批。':
        '仅影响本安装以后登记的项目。保留已有项目、普通聊天缓存、信任与审批。')
      return {status:'preview',previous,mode,preview,confirm:check}
    }
    requireThat(confirm===check,'注册表已变化，请重新预览')
    if(mode===on)registry[key]=mode
    else delete registry[key]
    change(base,file,before,json(registry))
    return {status:'saved',previous,mode}
  }finally{if(fd!==null){fs.closeSync(fd);fs.unlinkSync(lock)}}
}
// Starter is an explicit one-project choice, never an installation default.
// A guided basic enrollment shares the same preview but no new permissions.
function starterGuide(known,standard,session,inherited){
  if(known)return {steps:['保留已有整理、共享、缓存和 Git 笔记设置。仅修复缺失文件和已识别的受管模板，不更改客户端信任。']}
  const organizer=session?'现有客户端可按需读取笔记摘录、整理并评估共享候选，可能消耗额度。高分摘要经安全检查后可按设置自动共享给所有项目或同类项目。':
    '仅基础接入，整理保持手动。'
  return {organizer,steps:[inherited?'按安装默认配置 Codex 和 Antigravity。':'配置 Codex。',
    '将 /memory/ 加入 .gitignore，已被 Git 跟踪的文件仍需另行核对。',
    standard?'按安装默认在本机开启标准缓存，话题摘要可供客户端读取。':'不启用普通聊天缓存。',
    '不安装全局钩子，不更改信任或配置新模型服务。']}
}
function setup(id,folder,base,{apply,onboarding,automatic,starter,confirm}){
  requireThat(typeof folder==='string'&&path.isAbsolute(folder)&&fs.lstatSync(folder).isDirectory(),'请指定已有项目的绝对目录')
  const root=fs.realpathSync.native(folder)
  base=fs.realpathSync.native(base)
  requireThat(root!==path.parse(root).root&&!within(root,base)&&!within(base,root),'工具目录与项目目录应相互独立')
  const file='projects.local.json'
  const lock=path.join(base,'.registry.lock')
  const fd=apply?fs.openSync(lock,'wx',0o600):null
  try {
    const before=current(base,file)
    const registry=before===null?{projects:{}}:object(before)
    const list=projects(base,{allowEmpty:true})
    let label
    if(automatic){
      // Re-check identity under the registry lock. Simultaneous launches may
      // have claimed this folder, or the same display name, in the meantime.
      if(list.some(p=>!path.relative(p.root,root)))return null
      try{label=safeName(root)}catch{label=null}
      id=suggestId(root,list,label??'')
    }
    requireThat(typeof id==='string'&&/^[a-z][a-z0-9_-]{0,39}$/.test(id)&&!/^(?:con|prn|aux|nul|com\d|lpt\d|constructor)$/.test(id),'项目 ID 无效')
    const known=list.find(p=>p.id===id)
    requireThat(!known||!path.relative(known.root,root),'项目 ID 已经绑定到其他目录')
    requireThat(!list.some(p=>p.id!==id&&(within(root,p.root)||within(p.root,root)||serverName(p)===serverName({id}))),'项目根重叠或服务名冲突')
    const guided=starter!==undefined
    if(guided&&!known){
      // A generated ASCII id is not a helpful display name for a folder
      // written in another script. Keep a safe local label just as automatic
      // discovery does, without placing the path in setup receipts.
      try{label=safeName(root)}catch{label=null}
    }
    const missing=[],notes=[]
    for(const type of types){
      const name='memory/'+type+'.md'
      const data=current(root,name)
      if(data===null)missing.push([name,'# '+titles[type]+'\n\n<!-- agent-memory:empty -->\n'+(type==='progress'?'\n最近整理 '+day()+'。\n':'')])
      else {
        parseFile({root,id},name,data,true)
        if(guided)notes.push([name,hash(data)])
      }
    }
    const git=current(root,'.gitignore')
    const edits=missing.map(([file,after])=>({file,after,before:null}))
    const protect=automatic||guided&&!known||git?.split(/\r?\n/).includes('/memory/')
    const entries=protect?['memory/']:['memory/.agent-memory.lock','memory/.am-*.tmp']
    const inherited=!known&&registry.newProjectOrganizer==='session'
    const choice=guided&&!known&&!Object.hasOwn(registry,'newProjectOrganizer')
    const session=inherited||choice&&starter
    const standard=!known&&registry.newProjectCache==='standard'
    const info=session?{organizer:'session',warnings:[]}:{}
    if(guided){
      info.guide=starterGuide(known,standard,session,inherited)
      info.choice=choice
    }
    if(standard)info.cache='standard'
    const p={id,root,base}
    if(onboarding)edits.push(...connection(p,'codex',true,entries))
    // Treat each optional client as a unit. Explicit Codex onboarding above
    // still fails closed on any conflict with a workspace's Codex settings.
    if(inherited)for(const client of (onboarding?['antigravity']:['codex','antigravity'])){
      try{edits.push(...connection(p,client,false,entries))}
      catch{
        const name=client==='codex'?'Codex':'Antigravity'
        info.warnings.push(name+' 配置保留原状，请手动核对。')
      }
    }
    const ignored=ignore(git,entries)
    if(ignored!==git)edits.push({file:'.gitignore',before:git,after:ignored})
    ensure(root,'memory/archive',false)
    const changes=onboarding?describe(edits):undefined
    if(guided){
      if(!exists(path.join(root,'memory','archive')))changes.push({file:'memory/archive/',action:'create'})
      // Recompute under the registration lock. A new binding, changed defaults,
      // changed workspace or switching the approved mode invalidates the plan.
      const snapshot=hash(JSON.stringify(['starter-v1',base,root,id,before,changes,
        notes,edits.map(e=>e.before===null?null:hash(e.before))]))
      const pin=mode=>hash(JSON.stringify([snapshot,mode])).slice(0,32)
      if(confirm!==undefined)requireThat(pin(starter)===confirm,'预览已变化，请重新检查')
      if(!apply){
        info.confirm=pin(starter)
        if(choice&&starter)info.basicConfirm=pin(false)
      }
    }
    if(!known){
      registry.projects[id]={root:slash(root)}
      if(label&&label!==id)registry.projects[id].label=label
    }
    if(apply)applySetup(root,edits,()=>{
      if(known)return
      registry.projects[id].shareIdentity=sharingIdentity(p)
      inheritSkills(registry,p)
      const after=json(registry)
      let published=false
      const publish=()=>{
        change(base,file,before,after)
        published=true
      }
      const register=()=>{
        if(session)info.organizer=registerSession(p,publish)
        else publish()
      }
      try{
        if(standard)info.cache=registerStandardCache(p,register)
        else register()
      }catch(error){
        if(published)change(base,file,after,before)
        throw error
      }
    })
    if(onboarding)return {project:id,applied:apply,registration:known?'existing':'new',changes,...info}
    return {project:id,registered:!known,created:missing.map(e=>e[0]),...info}
  }finally{if(fd!==null){fs.closeSync(fd);fs.unlinkSync(lock)}}
}
// Publish the registry last. If a write fails, undo only our own unchanged
// edits and remove only newly created empty directories.
function applySetup(root,edits,publish){
  const created=[],written=[]
  try{
    ensure(root,'memory/archive',true,created)
    for(const edit of edits.toReversed()){
      change(root,edit.file,edit.before,edit.after,created)
      written.push(edit)
    }
    publish()
  }catch(error){
    for(const {file,before,after} of written.toReversed()){
      try{
        if(current(root,file)!==after)continue
        if(before===null)fs.unlinkSync(trustedPath(root,file))
        else change(root,file,after,before)
      }catch{}
    }
    for(const name of created.toReversed()){
      try{fs.rmdirSync(trustedPath(root,name,'directory'))}catch{}
    }
    throw error
  }
}
function command(p,script,args='--project '+p.id) {
  const entry=slash(trustedPath(p.base,script))
  requireThat(!/["\n\r'$\x60%&|<>^]/u.test(entry),'工具路径含不安全的 shell 字符')
  return (process.platform==='win32'?'node.exe':'node')+' "'+entry+'" '+args
}
const hasSkills=reg=>!!reg.skillLibrary||!!Object.keys(reg.skillGuides??{}).length
export function antiConfig(p,earlier=false,skills=!earlier&&hasSkills(object(current(p.base,'projects.local.json')))){
  const hook={type:'command',command:command(p,'antigravity.mjs'),timeout:10}
  const scoped=[{matcher:writer(p),hooks:[hook]},{matcher:'call_mcp_tool',hooks:[hook]}]
  const tools=['memory_status','memory_search','memory_context','memory_record','memory_organize']
  if(skills)tools.push('memory_skills','memory_delegate')
  const server={command:slash(process.execPath),args:[slash(trustedPath(p.base,'mcp.mjs')),'--project',p.id,'--client','antigravity'],
    cwd:slash(p.root),enabledTools:tools,tools:Object.fromEntries(tools.map(k=>[k,{eager:true}]))}
  const post=earlier?scoped:[...scoped,{matcher:'run_command',hooks:[hook]},{matcher:'run_in_terminal',hooks:[hook]}]
  return {server,hooks:{enabled:true,SessionStart:[hook],PreInvocation:[hook],PreToolUse:scoped,PostToolUse:post,Stop:[hook]},
    rule:'---\ntrigger: always_on\ndescription: AgentMemory 本项目的历史检索与审阅写回\n---\n\n'+(earlier?previousInstruction:instruction)(p)+'\n\n启动已附加资料时直接使用。需要补查时调用 '+serverName(p)+' 的 memory_search，以短词按需查证。缺少本轮资料时调用 memory_context。不要全量载入历史。\n'}
}
function fourTools(server){
  const old=structuredClone(server)
  old.enabledTools.pop()
  delete old.tools.memory_organize
  return old
}
// A narrow opt-in migration. Never install hooks, change workspace trust or
// replace a customized server from the management page.
function antiState(p,skills=false){
  const file='.agents/mcp_config.json'
  const before=current(p.root,file)
  if(!before)return {state:'absent'}
  const name=serverName(p),cfg=object(before),old=cfg.mcpServers?.[name]
  if(skills&&Object.keys(cfg.mcpServers??{}).some(k=>k!==name&&/^agent_memory_/.test(k)))return {state:'custom'}
  if(old===undefined)return {state:'absent'}
  const five=antiConfig(p,false,false).server,seven=antiConfig(p,false,true).server
  if(isDeepStrictEqual(old,seven)||!skills&&isDeepStrictEqual(old,five))return {state:'ready'}
  if(!isDeepStrictEqual(old,skills?five:fourTools(five)))return {state:'custom'}
  cfg.mcpServers[name]=skills?seven:five
  const after=(before.startsWith('\ufeff')?'\ufeff':'')+json(cfg).replaceAll('\n',before.includes('\r\n')?'\r\n':'\n')
  return {state:'upgrade',file,before,after}
}
export function antiToolState(p){
  try{return antiState(p).state}catch{return 'custom'}
}
export function skillToolState(p){
  try{return antiState(p,true).state}catch{return 'custom'}
}
export function skillToolEdit(p){
  const {state,file,before,after}=antiState(p,true)
  requireThat(state==='upgrade','仅能更新本工具生成的五工具配置，请核对自定义项')
  return {root:p.root,file,before,after}
}
export function enableOrganizer(p,confirm){
  const {state,file,before,after}=antiState(p)
  requireThat(state==='upgrade','仅能更新本工具生成的四工具配置，请核对自定义项')
  const check=hash(JSON.stringify(['antigravity',p.id,p.root,before,after])).slice(0,32)
  if(!confirm)return {status:'preview',confirm:check,preview:'在本项目的 '+file+' 中，给 Antigravity 增加 memory_organize。受邀会话可提交整理建议或全局评估。高分摘要经检查可按规则自动向全部或同类项目开放，保留来源笔记。\n\n其他服务、钩子与信任设置保持不变。应用后请重新连接客户端。'}
  const fd=fs.openSync(path.join(p.base,'.registry.lock'),'wx',0o600)
  try{
    requireThat(confirm===check&&projects(p.base).some(x=>x.id===p.id&&x.root===p.root),'配置已变化，请重新预览')
    change(p.root,file,before,after)
  }finally{fs.closeSync(fd);fs.unlinkSync(path.join(p.base,'.registry.lock'))}
  return {status:'saved',warning:'整理工具已加入本项目，请重新连接 Antigravity。'}
}
export function codexConfig(p){
  const hook={type:'command',command:command(p,'hooks.mjs'),timeout:10}
  const spec=[{hooks:[hook]}]
  const cfg='# AgentMemory · project scoped, stdio only\n[mcp_servers.agent_memory]\ncommand = '+JSON.stringify(slash(process.execPath))+
    '\nargs = ['+JSON.stringify(slash(trustedPath(p.base,'mcp.mjs')))+', "--project", "'+p.id+'", "--client", "codex"]\ncwd = '+JSON.stringify(slash(p.root))+
    '\nstartup_timeout_sec = 10\ntool_timeout_sec = 20\n'
  const legacy={description:'AgentMemory '+p.id+' · local context, search and index refresh',
    hooks:{SessionStart:spec,UserPromptSubmit:spec,Stop:spec}}
  const scoped=[{matcher:'^mcp__agent_memory__memory_record$',hooks:[hook]}]
  const previous={...legacy,hooks:{...legacy.hooks,PreToolUse:scoped,PostToolUse:scoped,Interrupt:spec}}
  // Codex caps Interrupt at three seconds and warns when loading longer timeouts.
  const interrupt=[{hooks:[{...hook,timeout:3}]}]
  const earlier={...previous,hooks:{...previous.hooks,Interrupt:interrupt}}
  const post=[...scoped,{matcher:'^(exec_command|shell_command|Bash)$',hooks:[hook]}]
  const hooks={...earlier,hooks:{...earlier.hooks,PostToolUse:post}}
  return {cfg,hooks,earlier:[legacy,previous,earlier,{...previous,hooks:{...previous.hooks,PostToolUse:post}}]}
}
function sameOrNew(before,expected,file) {
  requireThat(before===null||before===expected,'检测到已有不同配置（'+file+'），保留原文件，请手动合并')
  return expected
}
const marker='<!-- agent-memory:start -->',end='<!-- agent-memory:end -->'
const managedBlock=(p,rule,nl)=>[marker,'## AgentMemory','开始时核对项目目标与进度，按需检索已有证据。',
  rule(p).replace(writer(p),'memory_record'),end].join(nl)
// An upgrade may replace one complete, recognized block. Never interpret
// surrounding prose, comments, a second block or a missing file as consent.
function replaceBlock(p,before,rule){
  if(!before||before.split(marker).length!==2||before.split(end).length!==2)return null
  const start=before.indexOf(marker),stop=before.indexOf(end)+end.length
  if(start&&before[start-1]!=='\n'&&!(start===1&&before[0]==='\ufeff')||
    stop<before.length&&!/^\r?\n/u.test(before.slice(stop)))return null
  const block=before.slice(start,stop),nl=block.includes('\r\n')?'\r\n':'\n'
  if(block!==managedBlock(p,rule,nl))return null
  return before.slice(0,start)+managedBlock(p,instruction,nl)+before.slice(stop)
}
export function upgradeInstruction(p,client,before){
  if(client==='codex')return replaceBlock(p,before,globalInstruction)??replaceBlock(p,before,isolationInstruction)??replaceBlock(p,before,diagnosticsInstruction)??replaceBlock(p,before,reviewInstruction)??replaceBlock(p,before,v13Instruction)??replaceBlock(p,before,v12Instruction)??replaceBlock(p,before,v11Instruction)
  if(client!=='antigravity'||!before)return null
  const bom=before.startsWith('\ufeff')?'\ufeff':'',nl=before.includes('\r\n')?'\r\n':'\n'
  const rule=bom+antiConfig(p).rule.replaceAll('\n',nl)
  return [globalInstruction,isolationInstruction,diagnosticsInstruction,reviewInstruction,v13Instruction,v12Instruction,v11Instruction].some(old=>before===rule.replace(instruction(p),()=>old(p)))?rule:null
}
function connection(p,client,withRules=false,entries){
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
    const earlier=antiConfig(p,true)
    add(files[0],before=>{
      const cfg=object(before)
      if(!Object.hasOwn(cfg,'mcpServers'))cfg.mcpServers={}
      requireThat(cfg.mcpServers&&typeof cfg.mcpServers==='object'&&!Array.isArray(cfg.mcpServers),'服务配置无效')
      requireThat(!Object.keys(cfg.mcpServers).some(k=>k!==name&&/^agent_memory_/.test(k)),'已存在其他项目的记忆服务，请先核对绑定')
      const old=cfg.mcpServers[name]
      if(isDeepStrictEqual(old,server))return before
      const previous=fourTools(earlier.server)
      const legacy=structuredClone(previous)
      legacy.args=legacy.args.slice(0,3)
      legacy.enabledTools.pop()
      delete legacy.tools.memory_record
      requireThat(old===undefined||[earlier.server,previous,legacy].some(s=>isDeepStrictEqual(old,s)),'同名服务已有自定义配置，请手动合并')
      cfg.mcpServers[name]=server
      return json(cfg)
    })
    add(files[1],before=>{
      const cfg=object(before)
      if(isDeepStrictEqual(cfg['agent-memory'],hooks))return before
      const prior={...hooks,PreToolUse:hooks.PreToolUse.slice(0,1),PostToolUse:hooks.PostToolUse.slice(0,1)}
      requireThat(!Object.hasOwn(cfg,'agent-memory')||[prior,earlier.hooks].some(x=>isDeepStrictEqual(cfg['agent-memory'],x)),'保留已有钩子与禁用设置，请手动合并')
      cfg['agent-memory']=hooks
      return json(cfg)
    })
    const v10=rule.replace(instruction(p),()=>v10Instruction(p))
    add(files[2],before=>{
      if(before===earlier.rule||before===v10)return rule
      const next=upgradeInstruction(p,client,before)
      if(next)return next
      if(before?.replace(/^\ufeff/u,'').replaceAll('\r\n','\n')===rule)return before
      return sameOrNew(before,rule,files[2])
    })
  }else{
    const {cfg,hooks,earlier}=codexConfig(p)
    const predecessor=cfg.replace(', "--client", "codex"','')
    add(files[0],before=>{
      const text=before?.replace(/^\ufeff/u,'').replaceAll('\r\n','\n')
      if(text===cfg)return before
      if(text===predecessor)return (before.startsWith('\ufeff')?'\ufeff':'')+cfg.replaceAll('\n',before.includes('\r\n')?'\r\n':'\n')
      return sameOrNew(before,cfg,files[0])
    })
    add(files[1],before=>{
      const current=object(before)
      if(isDeepStrictEqual(current,hooks))return before
      if(earlier.some(x=>isDeepStrictEqual(current,x)))return json(hooks)
      return sameOrNew(before,json(hooks),files[1])
    })
    if(withRules||exists(path.join(p.root,'AGENTS.md')))add('AGENTS.md',before=>{
      const nl=before?.includes('\r\n')?'\r\n':'\n'
      const block=managedBlock(p,instruction,nl)
      if(before?.includes(marker)||before?.includes(end)){
        const next=upgradeInstruction(p,client,before)??replaceBlock(p,before,v10Instruction)??replaceBlock(p,before,previousInstruction)
        if(next)return next
        if(!withRules)return before
        requireThat(before.includes(block),'保留已修改的 AgentMemory 约定，请手动合并')
        return before
      }
      return withRules?(before?before+(before.endsWith('\n')?'':nl)+nl:'')+block+nl:before
    })
  }
  if(entries)entries.push(...files)
  else add('.gitignore',before=>ignore(before,files))
  return edits
}
const describe=edits=>edits.map(e=>({file:e.file,action:e.before===null?'create':'update',sha256:hash(e.after)}))
export function connect(p,client,{apply=false}={}){
  const edits=connection(p,client)
  if(apply)for(const {file,before,after} of edits.toReversed())change(p.root,file,before,after)
  return {project:p.id,client,applied:apply,changes:describe(edits)}
}

// Only look at the current directory and its ancestors. Never enumerate sibling projects.
function candidate(folder,base){
  const dir=fs.realpathSync.native(folder??process.cwd())
  const known=projects(base,{allowEmpty:true})
  let root=dir
  if(!folder){
    for(let cur=dir;cur!==path.dirname(cur);cur=path.dirname(cur)){
      if(known.some(p=>!path.relative(cur,p.root))||exists(path.join(cur,'.git'))){
        root=cur
        break
      }
    }
  }
  requireThat(root!==path.parse(root).root&&path.relative(root,os.homedir())&&
    !within(root,base)&&!within(base,root),'请从独立项目目录运行')
  const existing=known.find(p=>!path.relative(p.root,root))
  requireThat(!known.some(p=>p!==existing&&(within(root,p.root)||within(p.root,root))),'项目根重叠')
  return {root,existing,id:existing?.id??suggestId(root,known)}
}
function safeName(root){
  const name=path.basename(root).trim()
  requireThat(name.length<=100&&!/[\\/]/.test(name),'目录名过长或无效')
  safeText(name)
  return name
}
function suggestId(root,known,name=path.basename(root)){
  const slug=name.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,31)
  const usable=/^[a-z]/.test(slug)&&!/^(?:con|prn|aux|nul|com\d|lpt\d|constructor)$/.test(slug)
  const suffix='-'+hash(root).slice(0,8)
  return usable?(known.some(p=>serverName(p)===serverName({id:slug}))?slug+suffix:slug):'project'+suffix
}
export function onboard({root:folder,project,apply=false,starter,confirm},base=home,automatic=false){
  requireThat(starter===undefined||!automatic&&typeof starter==='boolean','新手接入只能在当前项目手动选择')
  requireThat(confirm===undefined||starter!==undefined&&apply&&typeof confirm==='string'&&/^[a-f0-9]{32}$/u.test(confirm),'请重新预览接入设置')
  if(folder!==undefined)requireThat(folder&&path.isAbsolute(folder)&&fs.lstatSync(folder).isDirectory(),'请指定已有项目的绝对目录')
  const {root,id}=candidate(folder,base)
  return setup(project??id,root,base,{apply,onboarding:true,automatic,starter,confirm})
}
export function discover(input,base=home){
  if(input.hook_event_name!=='SessionStart'||input.agent_id||!['startup','resume',undefined].includes(input.source)||
     !path.isAbsolute(input.cwd)||path.relative(fs.realpathSync.native(input.cwd),fs.realpathSync.native(process.cwd())))return {}
  const {existing}=candidate(null,base)
  if(existing)return {}
  return {systemMessage:'AgentMemory 发现未接入的项目。可在当前目录运行 '+command({base},'cli.mjs','onboard --apply')+
    ' 。去掉 --apply 可预览。请审阅新配置和钩子，再开启新会话。'}
}
function discoveryEntry(base,profile){
  // A user hook may start in an unfamiliar directory. Never resolve an
  // interpreter or the profile containing the trust decisions from cwd.
  const exe=slash(process.execPath)
  const unsafe=/["\n\r'$\x60%&|<>^]/u
  requireThat(!unsafe.test(exe)&&(!profile||!unsafe.test(profile)),'解释器或配置目录含不安全的 shell 字符')
  const args=profile?'--discover --auto --profile "'+slash(profile)+'"':'--discover'
  const script=command({base},'hooks.mjs',args).replace(/^node(?:\.exe)? /,'')
  let probe='"'+exe+'" '+script
  if(process.platform==='win32'){
    const shell=slash(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'))
    requireThat(/^[a-z]:\/[\w./-]+$/i.test(shell)&&fs.existsSync(shell),'请核对 Windows PowerShell 安装位置')
    probe=shell+' -NoProfile -NonInteractive -Command "& \''+exe+'\' '+script.replaceAll('"',"'")+'"'
  }
  return {matcher:profile?'^startup$':'^(startup|resume)$',hooks:[{type:'command',command:probe,timeout:5}]}
}
export function discoveryHook(action,{root=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),apply=false,auto=false},base=home){
  requireThat(['install','remove','status'].includes(action)&&path.isAbsolute(root),'请选择 install、remove 或 status，并指定 Codex 配置目录')
  requireThat((!auto||action==='install')&&!(apply&&action==='status'),'请检查发现钩子参数')
  root=path.resolve(root)
  const missing=!exists(root)
  if(missing)requireThat(fs.lstatSync(path.dirname(root)).isDirectory(),'请先创建上级目录')
  else requireThat(fs.lstatSync(root).isDirectory(),'配置目录不能为链接')
  const file='hooks.json',before=current(root,file),config=object(before)
  if(!Object.hasOwn(config,'hooks'))config.hooks={}
  const hooks=config.hooks
  requireThat(hooks&&typeof hooks==='object'&&!Array.isArray(hooks),'钩子结构无效，请手动合并')
  if(!Object.hasOwn(hooks,'SessionStart'))hooks.SessionStart=[]
  const list=hooks.SessionStart
  requireThat(Array.isArray(list),'启动钩子结构无效，请手动合并')
  const found=list.filter(e=>JSON.stringify(e).includes('--discover')&&JSON.stringify(e).includes('hooks.mjs'))
  const previous=!found.length?'off':isDeepStrictEqual(found[0],discoveryEntry(base))?'prompt':
    isDeepStrictEqual(found[0],discoveryEntry(base,root))?'auto':null
  requireThat(found.length<=1&&previous,'保留已有发现钩子，请手动核对')
  const mode=action==='status'?previous:action==='remove'?'off':auto?'auto':'prompt'
  const entry=mode==='off'?null:discoveryEntry(base,mode==='auto'?root:null)
  const changed=mode!==previous
  if(changed&&apply){
    if(missing)fs.mkdirSync(root,{mode:0o700})
    list.splice(found.length?list.indexOf(found[0]):list.length,found.length,...(entry?[entry]:[]))
    change(root,file,before,json(config))
  }
  return {action,file,mode,previous,changed,applied:apply,entry}
}
