import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fixture,init,req} from './helpers.mjs'
import {result} from './batch-client.mjs'
import {home,projects} from '../lib/base.mjs'
import {onboard} from '../lib/setup.mjs'
import {snapshot} from '../lib/organize.mjs'
import {cacheAction} from '../lib/recent.mjs'

// Do not start a real Codex desktop process or access a user's profile.
function fresh(t){
  const {dir,root}=fixture(t)
  const registry=path.join(dir,'projects.local.json')
  fs.unlinkSync(registry)
  const folder=path.join(root,'地图 草稿')
  fs.mkdirSync(folder)
  const environment={PATH:'',HOME:root,USERPROFILE:root,LOCALAPPDATA:root,CODEX_HOME:path.join(root,'profile')}
  const run=(name,args=[],input='',expected=0,cwd=dir)=>{
    const r=spawnSync(process.execPath,[path.join(dir,name+'.mjs'),...args],{
      env:environment,encoding:'utf8',input,timeout:20000,cwd,windowsHide:true
    })
    assert.equal(r.status,expected,r.stderr||r.error?.message)
    return r.stdout.trim()
  }
  const cli=(...args)=>JSON.parse(run('cli',args))
  const read=f=>fs.readFileSync(path.join(folder,f),'utf8')
  return {folder,dir,root,registry,run,cli,read}
}

test('Windows launcher handles a missing runtime and a real first run from a Unicode path',{skip:process.platform!=='win32'},t=>{
  const {folder,dir,root,registry}=fresh(t)
  fs.mkdirSync(path.join(dir,'docs'))
  for(const name of ['Open-AgentMemory.cmd','docs/node-required.txt'])fs.copyFileSync(path.join(home,name),path.join(dir,name))
  const launch=(installed,input)=>{
    const sys=process.env.SystemRoot
    const env={SystemRoot:sys,COMSPEC:process.env.ComSpec,PATH:installed?path.dirname(process.execPath):'',PATHEXT:'.EXE;.CMD;.BAT',
      USERPROFILE:root,HOME:root,LOCALAPPDATA:root,CODEX_HOME:path.join(root,'profile'),TEMP:root,TMP:root}
    const r=spawnSync(process.env.ComSpec,['/d','/c','Open-AgentMemory.cmd'],{
      env,input,windowsHide:true,timeout:20000,cwd:dir,encoding:'utf8'
    })
    assert.equal(r.status,installed?0:1,r.stderr||r.error?.message)
    assert.equal(r.stderr.trim(),'')
    return r.stdout
  }
  const message=launch(false,' \r\n')
  assert.match(message,/Node\.js 24/)
  assert.match(message,/nodejs\.org/)
  assert.match(message,/未更改/)
  assert.ok(!fs.existsSync(registry))
  const active=launch(true,'"'+folder+'"\r\nA\r\n/check\r\n/q\r\n')
  assert.match(active,/已接入/)
  assert.match(active,/7\/7/)
  assert.match(active,/0 条记录/)
})

test('clean launch explains how to start and a declined pasted path leaves the project untouched',t=>{
  const {folder,dir,registry,run,cli}=fresh(t)
  assert.deepEqual(cli('list'),[])
  assert.match(cli('doctor').next,/node browse\.mjs/)
  const out=run('browse',[],'"'+folder+'"\nn\n/q\n')
  assert.match(out,/粘贴/)
  assert.match(out,/AGENTS\.md/)
  assert.match(out,/额度/)
  assert.match(out,/高分/)
  assert.match(out,/已取消/)
  assert.deepEqual(fs.readdirSync(folder),[])
  for(const file of [registry,path.join(dir,'data')])assert.ok(!fs.existsSync(file))
})

for(const choice of ['A','y'])test('pasted project with '+choice+' makes one bounded choice, with no global defaults or second client',t=>{
  const {folder,dir,root,registry,run,read}=fresh(t)
  const output=run('browse',[],"'"+folder+"'\n"+choice+'\n/check\n/q\n')
  assert.match(output,/已接入/)
  assert.match(output,/7\/7/)
  assert.match(output,/0 条记录/)
  assert.match(output,/\/hooks/)
  const [p]=projects(dir)
  assert.equal(p.root,folder)
  assert.equal(p.label,path.basename(folder))
  assert.match(run('browse',[],'/q\n'),/地图 草稿/)
  assert.equal(snapshot(p).settings.mode,choice==='A'?'session':'manual')
  assert.equal(cacheAction(p,'status').mode,'strict')
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(registry))),['projects'])
  assert.match(read('AGENTS.md'),/memory_record/)
  assert.match(read('.gitignore'),/^\/memory\/$/m)
  assert.ok(!fs.existsSync(path.join(folder,'.agents')))
  assert.ok(!fs.existsSync(path.join(root,'profile')))
  assert.equal(fs.readdirSync(path.join(folder,'memory')).filter(f=>f.endsWith('.md')).length,5)
  const again=run('browse',['--root',folder])
  assert.match(again,/无需更改/)
  assert.doesNotMatch(again,/请输入 Y|确认接入|输入 A/)
})

test('starter command previews, pins the workspace, respects consent and cannot silently change an existing project',t=>{
  const {folder,dir,registry,run,cli,read}=fresh(t)
  const args=['onboard','--root',folder,'--starter']
  const plan=cli(...args)
  assert.match(plan.confirm,/^[a-f0-9]{32}$/u)
  assert.match(plan.guide,/额度/)
  assert.match(plan.guide,/共享/)
  assert.equal(plan.organizer,'session')
  assert.deepEqual(fs.readdirSync(folder),[])
  assert.ok(!fs.existsSync(registry))
  fs.writeFileSync(path.join(folder,'AGENTS.md'),'# Notes\n')
  run('cli',[...args,'--apply','--confirm',plan.confirm],'',1)
  assert.deepEqual(fs.readdirSync(folder),['AGENTS.md'])
  const current=cli(...args)
  const saved=cli(...args,'--apply','--confirm',current.confirm)
  assert.equal(saved.applied,true)
  assert.equal(saved.health.configured,7)
  assert.equal(snapshot(projects(dir)[0]).settings.mode,'session')
  assert.ok(read('AGENTS.md').startsWith('# Notes\n'))
  assert.deepEqual(cli(...args,'--apply').changes,[])
  assert.equal(cli('doctor')[0].codex.configured,7)
  assert.ok(!fs.existsSync(path.join(folder,'.agents')))
})

test('starter rejects misplaced switches and differing registration defaults between preview and commit',t=>{
  const {folder,dir,registry,run}=fresh(t)
  for(const args of [['init','--root',folder,'-p','demo','--starter'],['onboard','--root',folder,'--starter','--auto'],
    ['onboard','--root',folder,'--starter','--mode','session'],['onboard','--root',folder,'--starter','--confirm','0'.repeat(32)]]){
    run('cli',[...args,...args.includes('--confirm')?[]:['--apply']],'',1)
  }
  const plan=onboard({root:folder,starter:false},dir)
  assert.throws(()=>onboard({root:folder,starter:true,apply:true,confirm:plan.confirm},dir))
  fs.writeFileSync(registry,JSON.stringify({projects:{},newProjectCache:'standard'}))
  assert.throws(()=>onboard({root:folder,starter:false,apply:true,confirm:plan.confirm},dir))
  assert.deepEqual(fs.readdirSync(folder),[])
})

test('existing installations retain explicit organizer and cache defaults',t=>{
  const {folder,dir,registry,run,cli}=fresh(t)
  fs.writeFileSync(registry,JSON.stringify({projects:{},newProjectOrganizer:'manual'}))
  const plan=cli('onboard','--root',folder,'--starter')
  assert.match(plan.guide,/手动/)
  assert.equal(run('browse',['--root',folder],'a\n').includes('已取消'),true)
  assert.deepEqual(fs.readdirSync(folder),[])
  fs.writeFileSync(registry,JSON.stringify({projects:{},newProjectOrganizer:'session',newProjectCache:'standard'}))
  const out=run('browse',['--root',folder],'y\n')
  assert.match(out,/Antigravity/)
  assert.match(out,/标准缓存/)
  assert.ok(fs.existsSync(path.join(folder,'.agents','hooks.json')))
  const [p]=projects(dir)
  assert.equal(snapshot(p).settings.mode,'session')
  assert.equal(cacheAction(p,'status').mode,'standard')
})

test('repair previews only missing files and known templates and keeps existing choices',t=>{
  const {folder,dir,read,run,cli}=fresh(t)
  cli('init','-p','example','--root',folder)
  const [initial]=cli('doctor')
  assert.equal(initial.codex.state,'missing')
  assert.match(initial.next,/\/repair/)
  const plan=cli('onboard','--root',folder,'--starter')
  assert.equal(plan.registration,'existing')
  assert.equal(plan.organizer,undefined)
  assert.match(run('browse',[],'1\n/repair\ny\n/q\n'),/7\/7/)
  const cfg=path.join(folder,'.codex','config.toml')
  const hooks=path.join(folder,'.codex','hooks.json')
  const body='\ufeff'+read('.codex/config.toml').replaceAll('\n','\r\n')
  fs.writeFileSync(cfg,body)
  const old=JSON.parse(fs.readFileSync(hooks))
  old.hooks.Interrupt[0].hooks[0].timeout=10
  fs.writeFileSync(hooks,JSON.stringify(old))
  const report=run('browse',['--root',folder],'y\n')
  assert.match(report,/更新 .codex\/hooks\.json/)
  assert.equal(read('.codex/config.toml'),body)
  assert.equal(JSON.parse(fs.readFileSync(hooks)).hooks.Interrupt[0].hooks[0].timeout,3)
  assert.equal(snapshot(projects(dir)[0]).settings.mode,'manual')
  assert.doesNotMatch(read('.gitignore'),/^\/memory\/$/m)
  old.hooks.Interrupt[0].hooks[0].enabled=false
  fs.writeFileSync(hooks,JSON.stringify(old))
  run('browse',['--root',folder],'y\n',1)
  assert.deepEqual(JSON.parse(fs.readFileSync(hooks)),old)
})

test('a custom Codex configuration or disabled service cannot be overwritten by starter',t=>{
  const {folder,run,registry}=fresh(t)
  const cfg=path.join(folder,'.codex','config.toml')
  fs.mkdirSync(path.dirname(cfg))
  const before='[mcp_servers.agent_memory]\r\nenabled = false\r\n'
  fs.writeFileSync(cfg,before)
  run('cli',['onboard','--root',folder,'--starter','--apply'],'',1)
  assert.equal(fs.readFileSync(cfg,'utf8'),before)
  assert.deepEqual(fs.readdirSync(folder),['.codex'])
  assert.ok(!fs.existsSync(registry))
})

test('a first task can write, assess and hand off through the generated Codex binding without management steps',t=>{
  const {folder,dir,run,read}=fresh(t)
  fs.writeFileSync(path.join(folder,result.ref),result.summary)
  run('browse',['--root',folder],'A\n')
  const [p]=projects(dir)
  const hook=(event,extra={},session='first')=>JSON.parse(run('hooks',['--project',p.id],JSON.stringify({
    cwd:folder,session_id:session,turn_id:'t1',hook_event_name:event,prompt:'请检查网格的误差。',...extra
  })))
  const cfg=read('.codex/config.toml')
  const args=JSON.parse(cfg.match(/^args = (\[.*\])$/mu)[1])
  const cwd=JSON.parse(cfg.match(/^cwd = (".*")$/mu)[1])
  assert.equal(path.resolve(cwd),folder)
  assert.equal(path.resolve(args[0]),path.join(dir,'mcp.mjs'))
  let sequence=0
  const tool=(name,input)=>{
    const step={tool_name:'mcp__agent_memory__'+name,tool_input:input,tool_use_id:'step-'+(++sequence)}
    if(name==='memory_record')assert.deepEqual(hook('PreToolUse',step),{})
    const payload=[...init,req(2,'tools/call',{name,arguments:input})].map(m=>JSON.stringify(m)).join('\n')+'\n'
    const response=JSON.parse(run('mcp',args.slice(1),payload,0,cwd).split('\n').at(-1)).result
    assert.equal(response.isError,false)
    if(name==='memory_record')hook('PostToolUse',{...step,tool_response:response})
    return JSON.parse(response.content[0].text)
  }
  hook('SessionStart')
  hook('UserPromptSubmit')
  const [slot]=tool('memory_record',{candidates:[result]}).items
  assert.equal(slot.status,'ready')
  const candidate={...result,candidate:slot.candidate}
  const preview=tool('memory_record',candidate)
  assert.equal(preview.status,'preview')
  assert.doesNotMatch(read('memory/progress.md'),/网格热场校验/)
  const saved=tool('memory_record',{...candidate,confirm:preview.confirm})
  assert.equal(saved.status,'saved')
  assert.equal(saved.globalAssessment.state,'ready')
  const {ticket}=saved.globalAssessment
  const batch=tool('memory_organize',{action:'global_now',ticket})
  assert.equal(batch.status,'claimed')
  assert.deepEqual(batch.items.map(x=>x.title),[result.title])
  const assessment={items:[{id:batch.items[0].id,facts:[1],scores:[1,1,1,1,1],reason:'只描述单次进度。'}]}
  const completed=tool('memory_organize',{action:'global_submit',ticket,token:batch.token,result:JSON.stringify(assessment)})
  assert.equal(completed.status,'completed')
  assert.equal(completed.summary.low,1)
  hook('Stop',{last_assistant_message:'校验完成。',stop_hook_active:false})
  assert.match(JSON.stringify(hook('SessionStart',{},'next')),/网格热场校验/)
  assert.match(run('browse',[],'1\n网格热场\n/q\n'),/网格热场校验/)
})
