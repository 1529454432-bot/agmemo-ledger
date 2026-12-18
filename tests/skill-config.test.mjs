import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,req} from './helpers.mjs'
import {connect,onboard,antiToolState,enableOrganizer,skillToolState,skillToolEdit,withRegistry} from '../lib/setup.mjs'
import {bindSession} from '../lib/acp.mjs'

const file=p=>path.join(p.root,'.agents/mcp_config.json')
const read=f=>fs.readFileSync(f,'utf8')
const config=p=>JSON.parse(read(file(p)).replace(/^\ufeff/u,''))
const install=p=>connect(p,'antigravity',{apply:true})
const library=dir=>withRegistry(dir,registry=>{
  registry.skillLibrary={}
  registry.newProjectOrganizer='session'
  return {save:true}
})
const mount=p=>bindSession(p,JSON.stringify(req(1,'session/new',{cwd:p.root})))
const upgrade=(p,edit=skillToolEdit(p))=>withRegistry(p.base,reg=>{
  reg.projects[p.id].skillAccess={example:{access:'guide'}}
  return {save:true,edit,value:'saved'}
})
const methods=['memory_status','memory_search','memory_context','memory_record','memory_organize','memory_skills','memory_delegate']

test('skill-aware connections preview seven tools and ACP accepts both complete versions',t=>{
  const {dir,a,b,root}=fixture(t)
  assert.equal(skillToolState(a),'absent')
  install(a)
  const before=read(file(a))
  library(dir)
  assert.equal(skillToolState(a),'upgrade')
  assert.equal(antiToolState(a),'ready')
  assert.doesNotThrow(()=>mount(a))
  const preview=connect(a,'antigravity')
  assert.deepEqual(preview.changes.map(x=>x.file),['.agents/mcp_config.json'])
  assert.equal(read(file(a)),before)
  assert.deepEqual(install(a).changes,preview.changes)
  assert.equal(skillToolState(a),'ready')
  assert.equal(antiToolState(a),'ready')
  assert.deepEqual(config(a).mcpServers.agent_memory_alpha.enabledTools,methods)
  assert.doesNotThrow(()=>mount(a))
  assert.deepEqual(install(a).changes,[])
  install(b)
  assert.equal(skillToolState(b),'ready')
  const next=path.join(root,'new-project')
  fs.mkdirSync(next)
  onboard({root:next,project:'charlie',apply:true},dir)
  assert.deepEqual(config({root:next}).mcpServers.agent_memory_charlie.enabledTools,methods)
  assert.equal(JSON.parse(read(path.join(dir,'projects.local.json'))).projects.charlie.skillAccess,undefined)
})

test('four-tool organizer opt-in stays separate from skill opt-in',t=>{
  const {dir,a}=fixture(t)
  install(a)
  const data=config(a)
  const server=data.mcpServers.agent_memory_alpha
  server.enabledTools.pop()
  delete server.tools.memory_organize
  const four=JSON.stringify(data)
  fs.writeFileSync(file(a),four)
  library(dir)
  assert.equal(antiToolState(a),'upgrade')
  assert.equal(skillToolState(a),'custom')
  assert.throws(()=>skillToolEdit(a))
  assert.throws(()=>mount(a))
  const plan=enableOrganizer(a)
  enableOrganizer(a,plan.confirm)
  assert.deepEqual(config(a).mcpServers.agent_memory_alpha.enabledTools,methods.slice(0,5))
  assert.equal(skillToolState(a),'upgrade')
  fs.writeFileSync(file(a),four)
  install(a)
  assert.equal(skillToolState(a),'ready')
})

test('one project may upgrade an exact five-tool server without changing unrelated configuration',t=>{
  const {dir,a,b}=fixture(t)
  install(a)
  install(b)
  library(dir)
  const data=config(a)
  data.mcpServers.other={command:'other',enabled:false}
  const before='\ufeff'+JSON.stringify(data,null,2).replaceAll('\n','\r\n')+'\r\n'
  fs.writeFileSync(file(a),before)
  const unchanged=[file(b),...['hooks.json','rules/agent-memory.md'].map(name=>path.join(a.root,'.agents',name))]
  const originals=unchanged.map(read)
  const edit=skillToolEdit(a)
  assert.equal(edit.before,before)
  assert.equal(read(file(a)),before)
  assert.throws(()=>upgrade(a,skillToolEdit(b)),/配置已变化/)
  assert.equal(upgrade(a,edit),'saved')
  assert.equal(read(file(a)),edit.after)
  assert.match(edit.after,/^\ufeff\{\r\n/u)
  assert.deepEqual(config(a).mcpServers.other,data.mcpServers.other)
  assert.deepEqual(unchanged.map(read),originals)
  assert.equal(skillToolState(b),'upgrade')
  assert.equal(skillToolState(a),'ready')
  assert.throws(()=>skillToolEdit(a))
})

test('stale or modified five-tool services cannot be silently overwritten',t=>{
  const {dir,a}=fixture(t)
  install(a)
  library(dir)
  const registry=path.join(dir,'projects.local.json')
  const old=read(registry),edit=skillToolEdit(a)
  fs.appendFileSync(file(a),'\n')
  assert.throws(()=>upgrade(a,edit))
  assert.equal(read(file(a)),edit.before+'\n')
  assert.throws(()=>upgrade(a,{...skillToolEdit(a),after:'{}'}))
  const data=config(a)
  data.mcpServers.agent_memory_alpha.disabled=true
  const custom=JSON.stringify(data)
  fs.writeFileSync(file(a),custom)
  assert.equal(skillToolState(a),'custom')
  for(const action of [()=>mount(a),()=>install(a),()=>upgrade(a),()=>upgrade(a,edit)])assert.throws(action)
  assert.equal(read(file(a)),custom)
  assert.equal(read(registry),old)
})

test('failed registry publication rolls back only an unchanged client migration',t=>{
  const {dir,a}=fixture(t)
  install(a)
  library(dir)
  const registry=path.join(dir,'projects.local.json')
  const old=read(registry),edit=skillToolEdit(a)
  const rename=fs.renameSync
  let external=false
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to!==registry)return rename(from,to)
    assert.equal(read(file(a)),edit.after)
    if(external)fs.appendFileSync(file(a),'\n')
    throw Error('publication failed')
  })
  assert.throws(()=>upgrade(a,edit),/publication failed/)
  assert.equal(read(file(a)),edit.before)
  external=true
  assert.throws(()=>upgrade(a,edit),/publication failed/)
  assert.equal(read(file(a)),edit.after+'\n')
  assert.equal(read(registry),old)
})
