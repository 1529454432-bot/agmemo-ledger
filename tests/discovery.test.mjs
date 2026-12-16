import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fixture} from './helpers.mjs'
import {projects} from '../lib/base.mjs'

test('global opt-in preserves unrelated hooks, refuses modified definitions and removes only its own entry',t=>{
  const {root,run}=fixture(t)
  const dir=path.join(root,'profile')
  fs.mkdirSync(dir)
  const file=path.join(dir,'hooks.json')
  const existing={hooks:{SessionStart:[{hooks:[{type:'command',command:'another'}]}],Stop:[]}}
  fs.writeFileSync(file,JSON.stringify(existing))
  const get=()=>JSON.parse(fs.readFileSync(file))
  const setup=(action,...args)=>JSON.parse(run('cli',['discover',action,'--root',dir,...args]))
  assert.equal(setup('install').applied,false)
  assert.deepEqual(get(),existing)
  assert.equal(setup('install','--apply').changed,true)
  const probe=get().hooks.SessionStart[1].hooks[0].command
  const cwd=path.join(root,'new workspace')
  fs.mkdirSync(cwd)
  for(const shell of process.platform==='win32'?[true,'powershell.exe']:[true]){
    const opts={cwd,encoding:'utf8',windowsHide:true,timeout:10000,input:JSON.stringify({hook_event_name:'SessionStart',cwd})}
    const response=shell===true?spawnSync(probe,{...opts,shell}):spawnSync(shell,['-NoProfile','-Command',probe],opts)
    assert.equal(response.status,0,response.stderr)
    assert.match(JSON.parse(response.stdout).systemMessage,/onboard/)
  }
  assert.equal(setup('install','--apply').changed,false)
  const saved=get(),disabled=get()
  disabled.hooks.SessionStart[1].hooks[0].enabled=false
  fs.writeFileSync(file,JSON.stringify(disabled))
  for(const action of ['install','remove']){
    run('cli',['discover',action,'--root',dir,'--apply'],'',root,1)
    assert.deepEqual(get(),disabled)
  }
  fs.writeFileSync(file,JSON.stringify(saved))
  setup('remove','--apply')
  assert.deepEqual(get(),existing)
})
test('fresh tool discovers current Git root from a subfolder, offers one command, never registers on startup',t=>{
  const {root,dir,run}=fixture(t)
  const folder=path.join(root,'sample-ui')
  const nested=path.join(folder,'src')
  fs.mkdirSync(nested,{recursive:true})
  fs.mkdirSync(path.join(folder,'.git'))
  fs.writeFileSync(path.join(folder,'AGENTS.md'),'# Team\nKeep tests.\n')
  const registry=path.join(dir,'projects.local.json')
  fs.unlinkSync(registry)
  const start=(cwd=nested,v={})=>JSON.parse(run('hooks',['--discover'],JSON.stringify({cwd,hook_event_name:'SessionStart',source:'startup',...v}),cwd))
  assert.match(start().systemMessage,/onboard --apply/)
  assert.deepEqual(start(nested,{cwd:folder}),{})
  assert.deepEqual(start(nested,{source:'compact'}),{})
  assert.deepEqual(start(dir),{})
  const onboard=(...v)=>JSON.parse(run('cli',['onboard',...v],'',nested))
  const plan=onboard()
  assert.equal(plan.project,'sample-ui')
  assert.equal(plan.applied,false)
  assert.ok(plan.changes.some(e=>e.file==='AGENTS.md'))
  assert.equal(fs.existsSync(registry),false)
  assert.deepEqual(fs.readdirSync(folder).sort(),['.git','AGENTS.md','src'])
  const result=onboard('--apply')
  assert.equal(result.applied,true)
  assert.equal(projects(dir)[0].root,folder)
  assert.deepEqual(start(),{})
  assert.deepEqual(onboard('--apply').changes,[])
  assert.ok(fs.existsSync(path.join(folder,'memory','progress.md')))
  const rules=fs.readFileSync(path.join(folder,'AGENTS.md'),'utf8')
  assert.ok(rules.startsWith('# Team\nKeep tests.\n'))
  assert.equal(rules.split('<!-- agent-memory:start -->').length,2)
  assert.match(rules,/memory_record/)
  const cfg=JSON.parse(fs.readFileSync(path.join(folder,'.codex','hooks.json')))
  assert.ok(cfg.hooks.PostToolUse)
  assert.equal(cfg.hooks.Interrupt[0].hooks[0].timeout,3)
})
test('explicit empty folder is supported, ID collisions resolve safely and a custom config aborts before registration',t=>{
  const {root,a,dir,run}=fixture(t)
  const folder=path.join(root,'alpha')
  fs.mkdirSync(path.join(folder,'.codex'),{recursive:true})
  const args=['onboard','--root',folder,'--apply']
  const cfg=path.join(folder,'.codex','config.toml')
  fs.writeFileSync(cfg,'# custom\n')
  run('cli',args,'',a.root,1)
  assert.equal(projects(dir).length,2)
  assert.deepEqual(fs.readdirSync(folder),['.codex'])
  assert.equal(fs.readFileSync(cfg,'utf8'),'# custom\n')
  fs.unlinkSync(cfg)
  const id=JSON.parse(run('cli',args)).project
  assert.match(id,/^alpha-[a-f0-9]{8}$/)
  assert.equal(JSON.parse(run('cli',args)).project,id)
  const inside=path.join(a.root,'sub')
  run('cli',['onboard','--root',inside,'--apply'],'',a.root,1)
  assert.deepEqual(fs.readdirSync(inside),[])
  const start=(cwd)=>JSON.parse(run('hooks',['--discover'],JSON.stringify({hook_event_name:'SessionStart',cwd}),cwd))
  assert.deepEqual(start(inside),{})
  const blank=path.join(root,'新建文件夹')
  fs.mkdirSync(blank)
  assert.match(start(blank).systemMessage,/onboard/)
  assert.match(JSON.parse(run('cli',['onboard','--apply'],'',blank)).project,/^project-[a-f0-9]{8}$/)
})

test('dragged folders get a preview and a single explicit choice, with no change on decline',t=>{
  const {root,dir,run}=fixture(t)
  const folder=path.join(root,'new folder')
  fs.mkdirSync(folder)
  const preview=run('browse',['--root',folder],'n\n')
  assert.match(preview,/AGENTS\.md/)
  assert.equal(projects(dir).length,2)
  assert.deepEqual(fs.readdirSync(folder),[])
  const done=run('browse',['--root',folder],'y\n')
  assert.match(done,/已接入/)
  assert.equal(projects(dir).length,3)
  assert.ok(fs.existsSync(path.join(folder,'.codex','hooks.json')))
})
test('global discovery command uses a fixed executable and a first install can preview a missing profile directory',t=>{
  const {root,run}=fixture(t)
  const folder=path.join(root,'new profile')
  const preview=JSON.parse(run('cli',['discover','install','--root',folder]))
  assert.ok(!fs.existsSync(folder))
  const command=preview.entry.hooks[0].command
  assert.ok(command.includes(process.execPath.split(path.sep).join('/')))
  run('cli',['discover','install','--root',folder,'--apply'])
  assert.ok(fs.existsSync(path.join(folder,'hooks.json')))
})
