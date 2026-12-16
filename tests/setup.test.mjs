import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,sample} from './helpers.mjs'
import {initialize,connect} from '../lib/setup.mjs'
import {projects} from '../lib/base.mjs'
import {check} from '../lib/service.mjs'
import {record} from '../lib/record.mjs'

test('portable init, empty workspace and first real entry work offline in Unicode paths',async t=>{
  const {root,dir,run}=fixture(t)
  const folder=path.join(root,'新项目 ! with spaces')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder,'README.md'),'Test.')
  fs.unlinkSync(path.join(dir,'projects.local.json'))
  const res=JSON.parse(run('cli',['init','--project','demo','--root',folder]))
  assert.equal(res.created.length,5)
  const [p]=projects(dir)
  assert.equal((await check(p)).active,0)
  assert.equal(JSON.parse(run('cli',['start','--project','demo','--json'])).current.reviewDue,false)
  const review=record(p,sample)
  record(p,{...sample,confirm:review.confirm})
  const again=initialize('demo',folder,dir)
  assert.equal(again.registered,false)
  assert.equal(again.created.length,0)
  assert.equal((await check(p)).active,1)
  assert.match(run('cli',['search','节拍','--project','demo']),/装备并行/)
  assert.doesNotMatch(fs.readFileSync(path.join(folder,'memory','decisions.md'),'utf8'),/agent-memory:empty/)
})
test('registration validates roots, IDs, overlaps and pre-existing documents before writing',t=>{
  const {dir,a,root}=fixture(t)
  for(const [id,location] of [['x',dir],['x',root],['x',a.root],['bad name',a.root],['alpha',root],['x',path.join(a.root,'sub')]])assert.throws(()=>initialize(id,location,dir))
  const folder=path.join(root,'third')
  fs.mkdirSync(path.join(folder,'memory'),{recursive:true})
  fs.writeFileSync(path.join(folder,'memory','mistakes.md'),'custom text')
  assert.throws(()=>initialize('third',folder,dir))
  assert.equal(projects(dir).length,2)
  assert.deepEqual(fs.readdirSync(path.join(folder,'memory')),['mistakes.md'])
})
test('client connection requires opt-in, is repeatable and preserves other servers and hooks',t=>{
  const {a,run}=fixture(t)
  const dir=path.join(a.root,'.agents')
  fs.mkdirSync(dir)
  const hook=path.join(dir,'hooks.json'),server=path.join(dir,'mcp_config.json')
  fs.writeFileSync(hook,'{"unrelated":{"enabled":false}}')
  fs.writeFileSync(server,'{"mcpServers":{"another":{"command":"x"}}}')
  const planned=connect(a,'antigravity')
  assert.equal(planned.changes.length,4)
  assert.ok(!fs.existsSync(path.join(dir,'rules')))
  assert.equal(JSON.parse(run('cli',['connect','antigravity','--apply'])).changes.length,4)
  const conf=JSON.parse(fs.readFileSync(hook))
  assert.equal(conf.unrelated.enabled,false)
  assert.match(conf['agent-memory'].SessionStart[0].command,/antigravity.mjs" --project alpha/)
  assert.equal(conf['agent-memory'].PreToolUse[0].matcher,'mcp_agent_memory_alpha_memory_record')
  const data=JSON.parse(fs.readFileSync(server))
  assert.equal(data.mcpServers.another.command,'x')
  assert.deepEqual(data.mcpServers.agent_memory_alpha.enabledTools,['memory_status','memory_search','memory_context','memory_record','memory_organize'])
  assert.equal(connect(a,'antigravity',{apply:true}).changes.length,0)
  assert.equal(connect(a,'codex',{apply:true}).changes.length,3)
  assert.equal(connect(a,'codex').changes.length,0)
  const ignored=fs.readFileSync(path.join(a.root,'.gitignore'),'utf8')
  assert.match(ignored,/\.agents\/hooks.json/)
  assert.match(ignored,/\.codex\/config.toml/)
  conf['agent-memory'].enabled=false
  fs.writeFileSync(hook,JSON.stringify(conf))
  assert.throws(()=>connect(a,'antigravity',{apply:true}),/保留/)
  assert.equal(JSON.parse(fs.readFileSync(hook))['agent-memory'].enabled,false)
})
test('exact read-only predecessor can upgrade, a customized service cannot',t=>{
  const {a}=fixture(t)
  connect(a,'antigravity',{apply:true})
  const file=path.join(a.root,'.agents','mcp_config.json')
  const conf=JSON.parse(fs.readFileSync(file))
  const service=conf.mcpServers.agent_memory_alpha
  service.args=service.args.slice(0,3)
  service.enabledTools.pop()
  delete service.tools.memory_organize
  service.enabledTools.pop()
  delete service.tools.memory_record
  fs.writeFileSync(file,JSON.stringify(conf))
  assert.equal(connect(a,'antigravity',{apply:true}).changes.length,1)
  service.command='other'
  fs.writeFileSync(file,JSON.stringify(conf))
  assert.throws(()=>connect(a,'antigravity',{apply:true}),/自定义/)
})
test('project category is opt-in, locked, reversible and independent of the other registration fields',t=>{
  const {dir,run}=fixture(t)
  const file=path.join(dir,'projects.local.json')
  const original=fs.readFileSync(file,'utf8')
  const category=(...args)=>JSON.parse(run('cli',['category','-p','alpha',...args]))
  assert.equal(category('status').category,'general')
  assert.equal(category('research').changed,true)
  assert.equal(fs.readFileSync(file,'utf8'),original)
  for(const args of [['unsupported','--apply'],['status','--apply'],['research','--mode','standard','--apply']]){
    run('cli',['category','-p','alpha',...args],'',dir,1)
  }
  const lock=path.join(dir,'.registry.lock')
  fs.writeFileSync(lock,'')
  run('cli',['category','-p','alpha','research','--apply'],'',dir,1)
  fs.unlinkSync(lock)
  assert.equal(fs.readFileSync(file,'utf8'),original)
  assert.equal(category('research','--apply').applied,true)
  assert.equal(category('research','--apply').changed,false)
  const expected=JSON.parse(original)
  expected.projects.alpha.category='research'
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),expected)
  assert.deepEqual(projects(dir).map(p=>p.category),['research','general'])
  category('general','--apply')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),JSON.parse(original))
})
