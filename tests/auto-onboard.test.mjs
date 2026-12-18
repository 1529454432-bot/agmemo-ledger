import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {fixture} from './helpers.mjs'
import {projects} from '../lib/base.mjs'
import {hub} from '../lib/manager.mjs'
import {cacheAction} from '../lib/recent.mjs'
import {databaseFile} from '../lib/store.mjs'
import {onboard} from '../lib/setup.mjs'
import {settings,snapshot} from '../lib/organize.mjs'

function profile(t) {
  const f=fixture(t)
  const home=path.join(f.root,'test profile')
  fs.mkdirSync(home)
  const config=path.join(home,'config.toml'),file=path.join(home,'hooks.json')
  const set=(action,...args)=>JSON.parse(f.run('cli',['discover',action,'--root',home,...args]))
  const install=()=>set('install','--auto','--apply')
  const trust=(cwd,level='trusted')=>fs.appendFileSync(config,"[projects.'"+cwd+"']\ntrust_level = \""+level+"\"\n")
  const event=(cwd,extra={})=>JSON.stringify({cwd,hook_event_name:'SessionStart',session_id:'test-id',source:'startup',...extra})
  const args=['--discover','--auto','--profile',home]
  const start=(cwd,extra={})=>JSON.parse(f.run('hooks',args,event(cwd,extra),cwd))
  return {...f,home,config,file,set,install,trust,event,args,start}
}

function defaults(f,mode='session'){
  const cli=(...args)=>JSON.parse(f.run('cli',['organize','defaults',mode,...args]))
  const preview=cli()
  assert.equal(preview.status,'preview')
  assert.match(preview.confirm,/^[a-f0-9]{32}$/)
  assert.equal(cli('--confirm',preview.confirm).status,'saved')
}

function cachePreset(f,mode){
  const cmd=(...args)=>JSON.parse(f.run('cli',['cache','defaults',mode,...args]))
  const plan=cmd()
  assert.equal(plan.status,'preview')
  assert.equal(cmd('--confirm',plan.confirm).status,'saved')
}

test('cache defaults require a current installation preview and leave existing registrations and organizer settings alone',t=>{
  const f=profile(t),{a,b,dir,run}=f
  const file=path.join(dir,'projects.local.json')
  const cfg=(...args)=>JSON.parse(run('cli',['cache','defaults',...args]))
  const before=fs.readFileSync(file)
  assert.equal(cfg('status').mode,'strict')
  const plan=cfg('standard')
  assert.match(plan.preview,/明文/)
  assert.deepEqual(fs.readFileSync(file),before)
  for(const args of [['encrypted'],['standard','--apply'],['standard','-p',a.id],['status','--confirm',plan.confirm]]){
    run('cli',['cache','defaults',...args],'',a.root,1)
  }
  defaults(f)
  run('cli',['cache','defaults','standard','--confirm',plan.confirm],'',a.root,1)
  assert.equal(cfg('status').mode,'strict')
  cachePreset(f,'standard')
  assert.equal(cfg('status').mode,'standard')
  assert.equal(JSON.parse(run('cli',['organize','defaults','status'])).mode,'session')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).projects,JSON.parse(before).projects)
  for(const p of [a,b])assert.equal(cacheAction(p,'status').mode,'strict')
})

test('a trusted startup creates a standard cache once and honors a subsequent strict override across every entry point',t=>{
  const f=profile(t),{dir,root,install,trust,start,run}=f
  defaults(f)
  const file=path.join(dir,'projects.local.json')
  fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),newProjectCache:'standard'}))
  const folder=path.join(root,'observatory')
  fs.mkdirSync(folder)
  install()
  assert.deepEqual(start(folder),{})
  assert.equal(projects(dir).length,2)
  trust(folder)
  const event=start(folder)
  const p=projects(dir).find(x=>x.root===folder)
  assert.equal(cacheAction(p,'status').mode,'standard')
  assert.match(event.systemMessage,/标准缓存/)
  assert.match(event.systemMessage,/匹配 7\/7.*尚未核实.*\/hooks/)
  assert.doesNotMatch(event.systemMessage,/缓存默认关闭/)
  assert.equal(snapshot(p).settings.mode,'session')
  assert.equal(snapshot(p).settings.includeTopics,true)
  const status=()=>JSON.parse(run('cli',['cache','status','-p',p.id]))
  assert.deepEqual(status().retention,{shortDays:7,stageDays:14})
  const hook=(hook_event_name,extra)=>run('hooks',['--project',p.id],JSON.stringify({
    cwd:folder,session_id:'current',turn_id:'one',hook_event_name,...extra
  }),folder)
  hook('UserPromptSubmit',{prompt:'怎样对比星图的亮度？'})
  hook('Stop',{last_assistant_message:'检查图例。',stop_hook_active:false})
  assert.equal(status().short,1)
  cacheAction(p,'mode',{mode:'strict',shortDays:3,stageDays:9,apply:true})
  assert.deepEqual(start(folder),{})
  onboard({root:folder,project:p.id,apply:true},dir)
  run('cli',['init','--root',folder,'-p',p.id])
  assert.equal(status().mode,'strict')
  assert.equal(status().short,0)
  assert.deepEqual(status().retention,{shortDays:3,stageDays:9})
})

test('a cache preset reaches manual registration without enabling automation and its preview has no side effects',t=>{
  const f=profile(t),{dir,root,run}=f
  fs.unlinkSync(path.join(dir,'projects.local.json'))
  cachePreset(f,'standard')
  const folder=id=>fs.mkdirSync(path.join(root,id),{recursive:true})
  const first=folder('first')
  const plan=onboard({root:first,project:'first'},dir)
  assert.equal(plan.cache,'standard')
  assert.deepEqual(fs.readdirSync(first),[])
  assert.ok(!fs.existsSync(path.join(dir,'data')))
  onboard({root:first,project:'first',apply:true},dir)
  run('cli',['init','-p','second','--root',folder('second')])
  cachePreset(f,'strict')
  run('cli',['init','-p','third','--root',folder('third')])
  const list=projects(dir)
  assert.deepEqual(list.map(p=>cacheAction(p,'status').mode),['standard','standard','strict'])
  assert.deepEqual(list.map(p=>snapshot(p).settings.mode),['manual','manual','manual'])
})

test('a restored binding with explicit strict settings cannot be reset by the standard preset',t=>{
  const {a,dir,run}=profile(t)
  cacheAction(a,'mode',{mode:'strict',shortDays:2,apply:true})
  const file=path.join(dir,'projects.local.json')
  const cfg=JSON.parse(fs.readFileSync(file))
  delete cfg.projects[a.id]
  fs.writeFileSync(file,JSON.stringify({...cfg,newProjectCache:'standard'}))
  run('cli',['init','-p',a.id,'--root',a.root])
  assert.equal(cacheAction(a,'status').mode,'strict')
  assert.equal(cacheAction(a,'status').retention.shortDays,2)
})

test('a cache initialization failure rolls back registration and workspace changes',t=>{
  const {dir,root}=profile(t)
  const folder=path.join(root,'blocked')
  fs.mkdirSync(folder)
  const file=path.join(dir,'projects.local.json')
  fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),newProjectCache:'standard'}))
  const before=fs.readFileSync(file)
  const data=path.dirname(databaseFile({id:'blocked',root:folder,base:dir}))
  fs.mkdirSync(path.join(data,'recent.sqlite'),{recursive:true})
  assert.throws(()=>onboard({root:folder,project:'blocked',apply:true},dir))
  assert.deepEqual(fs.readFileSync(file),before)
  assert.deepEqual(fs.readdirSync(folder),[])
})

test('a rejected cache insert cannot leave a session preset on an unregistered project',t=>{
  const {dir,root}=profile(t)
  const folder=path.join(root,'incomplete')
  fs.mkdirSync(folder)
  const file=path.join(dir,'projects.local.json')
  const initial=JSON.parse(fs.readFileSync(file))
  fs.writeFileSync(file,JSON.stringify({...initial,newProjectCache:'standard',newProjectOrganizer:'session'}))
  const data=path.dirname(databaseFile({id:'incomplete',root:folder,base:dir}))
  fs.mkdirSync(data,{recursive:true})
  const db=new DatabaseSync(path.join(data,'recent.sqlite'))
  try{
    db.exec("CREATE TABLE recent(id INTEGER PRIMARY KEY,payload TEXT NOT NULL CHECK(length(payload)<1))")
  }finally{db.close()}
  assert.throws(()=>onboard({root:folder,project:'incomplete',apply:true},dir))
  assert.deepEqual(fs.readdirSync(folder),[])
  assert.equal(projects(dir).length,2)
  fs.writeFileSync(file,JSON.stringify(initial))
  onboard({root:folder,project:'incomplete',apply:true},dir)
  const fresh=projects(dir).find(p=>p.id==='incomplete')
  assert.equal(snapshot(fresh).settings.mode,'manual')
  assert.equal(cacheAction(fresh,'status').mode,'strict')
})

test('reattaching an encrypted project preserves its sealed store even when the key is unavailable',t=>{
  const {a,dir,run}=profile(t)
  const old=process.env.AGENT_MEMORY_CACHE_KEY
  t.after(()=>{
    if(old===undefined)delete process.env.AGENT_MEMORY_CACHE_KEY
    else process.env.AGENT_MEMORY_CACHE_KEY=old
  })
  process.env.AGENT_MEMORY_CACHE_KEY=randomBytes(32).toString('base64')
  cacheAction(a,'mode',{mode:'encrypted',apply:true})
  delete process.env.AGENT_MEMORY_CACHE_KEY
  const recent=path.join(path.dirname(databaseFile(a)),'recent.sqlite')
  const before=fs.readFileSync(recent)
  const file=path.join(dir,'projects.local.json')
  const cfg=JSON.parse(fs.readFileSync(file))
  delete cfg.projects[a.id]
  fs.writeFileSync(file,JSON.stringify({...cfg,newProjectCache:'standard'}))
  const result=JSON.parse(run('cli',['init','-p',a.id,'--root',a.root]))
  assert.equal(result.cache,'preserved')
  assert.deepEqual(fs.readFileSync(recent),before)
  assert.throws(()=>cacheAction(a,'status'),/密钥/)
})

test('new project defaults require a scoped, current preview and do not change existing registrations',t=>{
  const f=profile(t),{dir,run,a,b}=f
  const file=path.join(dir,'projects.local.json')
  const before=fs.readFileSync(file)
  const cli=(...args)=>JSON.parse(run('cli',['organize','defaults',...args]))
  assert.equal(cli('status').mode,'manual')
  const plan=cli('session')
  assert.match(plan.preview,/Codex.*Antigravity/)
  assert.deepEqual(fs.readFileSync(file),before)
  for(const args of [['independent'],['session','--apply'],['session','-p','alpha'],['status','--confirm',plan.confirm]]){
    run('cli',['organize','defaults',...args],'',a.root,1)
  }
  const other=JSON.parse(before)
  other.projects.alpha.category='research'
  fs.writeFileSync(file,JSON.stringify(other))
  run('cli',['organize','defaults','session','--confirm',plan.confirm],'',a.root,1)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),other)
  defaults(f)
  assert.equal(cli('status').mode,'session')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).projects,other.projects)
  for(const p of [a,b]){
    assert.equal(snapshot(p).settings.mode,'manual')
    assert.ok(!fs.existsSync(path.join(p.root,'.agents')))
  }
  defaults(f,'manual')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),other)
})

test('trusted startup inherits both clients and session mode once, without changing cache or trust',t=>{
  const f=profile(t),{root,dir,trust,config,install,start,file}=f
  defaults(f)
  install()
  const folder=path.join(root,'new-project')
  fs.mkdirSync(folder)
  trust(folder,'untrusted')
  assert.deepEqual(start(folder),{})
  assert.deepEqual(fs.readdirSync(folder),[])
  fs.writeFileSync(config,'')
  trust(folder)
  const before=[config,file].map(x=>fs.readFileSync(x))
  assert.match(start(folder).systemMessage,/Antigravity/)
  const p=projects(dir).find(p=>p.root===folder)
  const read=name=>fs.readFileSync(path.join(folder,name),'utf8')
  const initial=snapshot(p)
  assert.equal(initial.settings.mode,'session')
  assert.equal(initial.settings.includeTopics,true)
  assert.equal(initial.changes,0)
  assert.equal(initial.queue.status,'idle')
  assert.equal(cacheAction(p,'status').mode,'strict')
  assert.match(read('.codex/config.toml'),/"--client", "codex"/)
  const anti=JSON.parse(read('.agents/mcp_config.json')).mcpServers.agent_memory_new_project
  assert.ok(anti.enabledTools.includes('memory_organize'))
  assert.deepEqual(anti.args.slice(1),['--project',p.id,'--client','antigravity'])
  assert.ok(JSON.parse(read('.agents/hooks.json'))['agent-memory'].enabled)
  const lines=read('.gitignore').split(/\r?\n/)
  for(const name of ['memory/','.codex/hooks.json','.codex/config.toml','.agents/hooks.json','.agents/mcp_config.json','.agents/rules/agent-memory.md']){
    assert.equal(lines.filter(x=>x==='/'+name).length,1)
  }
  const override={mode:'manual',threshold:7}
  settings(p,override,settings(p,override).confirm)
  assert.deepEqual(start(folder),{})
  onboard({root:folder,apply:true},dir)
  assert.equal(snapshot(p).settings.mode,'manual')
  assert.equal(snapshot(p).settings.threshold,7)
  assert.deepEqual([config,file].map(x=>fs.readFileSync(x)),before)
})

test('init and onboard inherit the installation choice, preview stays dry and later defaults are independent',t=>{
  const f=profile(t),{dir,root,run}=f
  fs.unlinkSync(path.join(dir,'projects.local.json'))
  defaults(f)
  const create=id=>fs.mkdirSync(path.join(root,id),{recursive:true})
  const folder=create('preview')
  const plan=onboard({root:folder},dir)
  assert.ok(plan.changes.some(e=>e.file==='.agents/hooks.json'))
  assert.equal(plan.organizer,'session')
  assert.deepEqual(fs.readdirSync(folder),[])
  assert.ok(!fs.existsSync(path.join(dir,'data')))
  assert.deepEqual(onboard({root:folder,apply:true},dir).changes,plan.changes)
  const next=create('second')
  run('cli',['init','-p','second','--root',next])
  defaults(f,'manual')
  const last=create('third')
  run('cli',['init','-p','third','--root',last])
  assert.deepEqual(projects(dir).map(p=>snapshot(p).settings.mode),['session','session','manual'])
  for(const name of ['.codex/config.toml','.agents/mcp_config.json']){
    assert.ok(fs.existsSync(path.join(next,name)))
    assert.ok(!fs.existsSync(path.join(last,name)))
  }
})

test('a disabled second client is kept intact with a warning, without blocking Codex onboarding',t=>{
  const f=profile(t),{root,dir,trust,install,start}=f
  defaults(f)
  install()
  const folder=path.join(root,'custom')
  const ag=path.join(folder,'.agents')
  fs.mkdirSync(ag,{recursive:true})
  const file=path.join(ag,'hooks.json'),before='{"agent-memory":{"enabled":false}}'
  fs.writeFileSync(file,before)
  trust(folder)
  assert.match(start(folder).systemMessage,/Antigravity.*手动/)
  assert.deepEqual(fs.readdirSync(ag),['hooks.json'])
  assert.equal(fs.readFileSync(file,'utf8'),before)
  assert.ok(fs.existsSync(path.join(folder,'.codex/config.toml')))
  assert.doesNotMatch(fs.readFileSync(path.join(folder,'.gitignore'),'utf8'),/\.agents/)
  assert.equal(snapshot(projects(dir).at(-1)).settings.mode,'session')
})

test('new defaults do not install a second project server alongside a copied binding',t=>{
  const f=profile(t),{root,dir}=f
  defaults(f)
  const folder=path.join(root,'copied')
  fs.mkdirSync(path.join(folder,'.agents'),{recursive:true})
  const file=path.join(folder,'.agents/mcp_config.json')
  const before='{"mcpServers":{"agent_memory_alpha":{"command":"custom"}}}'
  fs.writeFileSync(file,before)
  const result=onboard({root:folder,apply:true},dir)
  assert.match(result.warnings.join(''),/Antigravity/)
  assert.equal(fs.readFileSync(file,'utf8'),before)
  assert.ok(!fs.existsSync(path.join(folder,'.agents/hooks.json')))
})

test('init preserves a custom Codex service and can still set up Antigravity',t=>{
  const f=profile(t),{root,run,dir}=f
  defaults(f)
  const folder=path.join(root,'custom-init')
  fs.mkdirSync(path.join(folder,'.codex'),{recursive:true})
  const file=path.join(folder,'.codex/config.toml')
  const before='[mcp_servers.agent_memory]\nenabled = false\n'
  fs.writeFileSync(file,before)
  const result=JSON.parse(run('cli',['init','-p','custom','--root',folder]))
  assert.match(result.warnings.join(''),/Codex/)
  assert.equal(fs.readFileSync(file,'utf8'),before)
  assert.ok(!fs.existsSync(path.join(folder,'.codex/hooks.json')))
  assert.ok(fs.existsSync(path.join(folder,'.agents/hooks.json')))
  assert.equal(snapshot(projects(dir).at(-1)).settings.mode,'session')
})

test('automatic enrollment is a separate opt-in, supports preview, mode switching and clean removal',t=>{
  const {set,install,file,home,run,root}=profile(t)
  const original={hooks:{SessionStart:[{hooks:[{type:'command',command:'unrelated'}]}],Stop:[]}}
  fs.writeFileSync(file,JSON.stringify(original))
  const read=()=>JSON.parse(fs.readFileSync(file))
  assert.equal(set('status').mode,'off')
  const preview=set('install','--auto')
  assert.deepEqual(read(),original)
  assert.equal(preview.mode,'auto')
  assert.equal(preview.applied,false)
  assert.equal(set('install','--apply').mode,'prompt')
  assert.equal(install().changed,true)
  assert.equal(install().changed,false)
  assert.equal(set('status').mode,'auto')
  const cfg=read()
  assert.equal(cfg.hooks.SessionStart.length,2)
  assert.equal(cfg.hooks.SessionStart[1].matcher,'^startup$')
  assert.match(cfg.hooks.SessionStart[1].hooks[0].command,/--discover --auto/)
  for(const args of [['discover','remove','--auto','--apply'],['onboard','--auto','--apply'],['discover','status','--apply']]){
    run('cli',[...args,'--root',home],'',root,1)
    assert.deepEqual(read(),cfg)
  }
  cfg.hooks.SessionStart[1].hooks[0].enabled=false
  fs.writeFileSync(file,JSON.stringify(cfg))
  run('cli',['discover','install','--auto','--root',home,'--apply'],'',root,1)
  assert.deepEqual(read(),cfg)
  delete cfg.hooks.SessionStart[1].hooks[0].enabled
  fs.writeFileSync(file,JSON.stringify(cfg))
  set('remove','--apply')
  assert.deepEqual(read(),original)
  assert.equal(set('status').mode,'off')
})

test('the installed startup command enrolls a trusted empty Unicode project in a running hub, once, cache off',async t=>{
  const {root,dir,config,install,trust,event,start}=profile(t)
  const folder=path.join(root,'星图笔记')
  fs.mkdirSync(folder)
  trust(folder)
  const before=fs.readFileSync(config)
  const server=await hub(dir)
  t.after(()=>server.close())
  const {origin,hash}=new URL(server.url)
  const get=async route=>(await fetch(origin+route,{headers:{Authorization:'Bearer '+hash.slice(1)}})).json()
  const list=async()=>(await get('/api/projects')).projects
  assert.equal((await list()).length,2)
  const command=install().entry.hooks[0].command
  const opts={cwd:folder,encoding:'utf8',input:event(folder),windowsHide:true,timeout:12000}
  const r=spawnSync(command,{...opts,shell:true})
  assert.equal(r.status,0,r.stderr)
  assert.match(JSON.parse(r.stdout).systemMessage,/已自动接入/)
  const rows=await list()
  assert.equal(rows.length,3)
  const added=rows.find(row=>row.label==='星图笔记')
  assert.equal(added.status,'ready')
  assert.equal((await get(added.route+'/api/state')).cache.mode,'strict')
  const p=projects(dir).find(p=>p.root===folder)
  assert.equal(p.id,added.id)
  const files=['AGENTS.md','.gitignore','.codex/hooks.json','.codex/config.toml','memory/progress.md']
  const snapshot=()=>files.map(file=>fs.readFileSync(path.join(folder,file),'utf8'))
  const saved=snapshot()
  assert.match(saved[0],/memory_record/)
  assert.match(saved[1],/^\/memory\/$/m)
  assert.equal(JSON.parse(saved[2]).hooks.SessionStart.length,1)
  assert.equal(JSON.parse(saved[2]).hooks.Interrupt[0].hooks[0].timeout,3)
  assert.ok(saved[3].includes(p.id))
  assert.deepEqual(fs.readFileSync(config),before)
  cacheAction(p,'mode',{mode:'standard',apply:true})
  assert.deepEqual(start(folder),{})
  assert.deepEqual(snapshot(),saved)
  assert.equal(cacheAction(p,'status').mode,'standard')
  assert.equal((await list()).length,3)
})

test('only a trusted main startup in the matching workspace can enroll, never resume, plan, or helper folders',t=>{
  const {root,dir,home,config,install,set,trust,start,a}=profile(t)
  const folder=path.join(root,'pending')
  fs.mkdirSync(folder)
  trust(folder)
  assert.deepEqual(start(folder),{})
  install()
  for(const input of [{source:'resume'},{source:'compact'},{source:'fork'},{source:null},{agent_id:'child'},
    {cwd:root},{session_id:''},{permission_mode:'plan'},{hook_event_name:'UserPromptSubmit'}]){
    assert.deepEqual(start(folder,input),{})
  }
  for(const other of [home,dir,root,a.root,path.join(a.root,'sub')]){
    trust(other)
    assert.deepEqual(start(other),{})
  }
  fs.writeFileSync(config,'')
  assert.deepEqual(start(folder),{})
  trust(folder,'untrusted')
  assert.deepEqual(start(folder),{})
  fs.writeFileSync(config,"notes = '''\n[projects.'"+folder+"']\ntrust_level = \"trusted\"\n'''\n")
  assert.deepEqual(start(folder),{})
  fs.writeFileSync(config,'')
  trust(folder)
  set('remove','--apply')
  assert.deepEqual(start(folder),{})
  assert.deepEqual(fs.readdirSync(folder),[])
  assert.equal(projects(dir).length,2)
})

test('a trusted Git root wins over a subdirectory, existing client settings and note conflicts stay intact',t=>{
  const {root,dir,config,install,trust,start}=profile(t)
  const folder=path.join(root,'alpha'),nested=path.join(folder,'src')
  fs.mkdirSync(nested,{recursive:true})
  fs.mkdirSync(path.join(folder,'.git'))
  fs.writeFileSync(config,'[projects.'+JSON.stringify(folder)+']\ntrust_level = "trusted" # reviewed\n')
  fs.writeFileSync(path.join(folder,'AGENTS.md'),'# Existing rules\n')
  install()
  assert.match(start(nested).systemMessage,/已自动接入/)
  assert.deepEqual(fs.readdirSync(nested),[])
  const p=projects(dir).find(p=>p.root===folder)
  assert.match(p.id,/^alpha-[0-9a-f]{8}$/)
  assert.match(fs.readFileSync(path.join(folder,'AGENTS.md'),'utf8'),/^# Existing rules\n/)
  for(const file of ['.codex/config.toml','.codex/hooks.json','memory/project.md']){
    const other=fs.mkdtempSync(path.join(root,'conflict-'))
    const target=path.join(other,file)
    fs.mkdirSync(path.dirname(target))
    fs.writeFileSync(target,'private sentinel')
    trust(other)
    const reply=start(other)
    assert.match(reply.systemMessage,/未自动接入/)
    assert.doesNotMatch(JSON.stringify(reply),/sentinel|conflict-/)
    assert.deepEqual(fs.readdirSync(other),[path.dirname(file)])
    assert.equal(fs.readFileSync(target,'utf8'),'private sentinel')
  }
  assert.equal(projects(dir).length,3)
})

test('simultaneous launches with the same folder name preserve registrations and do not rewrite existing projects',async t=>{
  const {root,dir,install,trust,event,args}=profile(t)
  const folders=['left','right'].map(d=>path.join(root,d,'sample'))
  for(const cwd of folders){fs.mkdirSync(cwd,{recursive:true});trust(cwd)}
  install()
  const launch=async cwd=>{
    const p=spawn(process.execPath,[path.join(dir,'hooks.mjs'),...args],{cwd,windowsHide:true,timeout:12000})
    const exited=once(p,'exit')
    let data=''
    p.stdout.setEncoding('utf8').on('data',s=>data+=s)
    p.stdin.end(event(cwd))
    assert.equal((await exited)[0],0)
    return JSON.parse(data)
  }
  const responses=await Promise.all([...folders,...folders].map(launch))
  assert.equal(responses.filter(r=>r.systemMessage?.includes('已自动接入')).length,2)
  assert.equal(projects(dir).length,4)
  assert.equal(fs.existsSync(path.join(dir,'.registry.lock')),false)
  for(const cwd of folders){
    const p=projects(dir).find(p=>p.root===cwd)
    const rules=fs.readFileSync(path.join(cwd,'AGENTS.md'),'utf8')
    assert.equal(rules.split('<!-- agent-memory:start -->').length,2)
    assert.ok(rules.includes(p.id))
  }
})

test('multi-line instructions do not hide real trust records or turn quoted examples into approvals',t=>{
  const {root,dir,config,install,trust,start}=profile(t)
  const target=path.join(root,'quoted'),other=path.join(root,'chosen')
  fs.mkdirSync(target)
  fs.mkdirSync(other)
  install()
  fs.writeFileSync(config,'developer_instructions = """\n[projects.\''+target+'\']\ntrust_level = "trusted"\n"""\n')
  trust(other)
  assert.deepEqual(start(target),{})
  assert.deepEqual(fs.readdirSync(target),[])
  assert.match(start(other).systemMessage,/已自动接入/)
  assert.equal(projects(dir).length,3)
})

test('an interrupted registry update restores previous files while preserving external edits',t=>{
  const f=fixture(t),{dir,root}=f
  defaults(f)
  const folder=path.join(root,'rollback')
  fs.mkdirSync(folder)
  const rules=path.join(folder,'AGENTS.md'),git=path.join(folder,'.gitignore')
  fs.writeFileSync(rules,'# Original\n')
  fs.writeFileSync(git,'artifacts/\n')
  const rename=fs.renameSync
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(dir,'projects.local.json')){
      fs.writeFileSync(rules,'# External edit\n')
      throw Error('synthetic failure')
    }
    return rename(from,to)
  })
  assert.throws(()=>onboard({root:folder,apply:true},dir,true),/synthetic failure/)
  assert.deepEqual(fs.readdirSync(folder).sort(),['.gitignore','AGENTS.md'])
  assert.equal(fs.readFileSync(git,'utf8'),'artifacts/\n')
  assert.equal(fs.readFileSync(rules,'utf8'),'# External edit\n')
  assert.equal(projects(dir).length,2)
  t.mock.restoreAll()
  defaults(f,'manual')
  onboard({root:folder,apply:true},dir)
  assert.equal(snapshot(projects(dir).at(-1)).settings.mode,'manual')
  assert.ok(!fs.existsSync(path.join(folder,'.agents')))
})
