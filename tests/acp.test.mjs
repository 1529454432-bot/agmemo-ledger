import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {fixture,req} from './helpers.mjs'
import {connect} from '../lib/setup.mjs'
import {configuration,bindSession} from '../lib/acp.mjs'

test('IDE adds a single matching server only to session setup and preserves all other messages',t=>{
  const {a,run}=fixture(t)
  connect(a,'antigravity',{apply:true})
  assert.deepEqual(JSON.parse(run('acp',['--project','alpha','--print'])),configuration(a))
  for(const method of ['session/new','session/load','session/resume','session/fork']){
    const other={name:'documents',command:'synthetic',args:[],env:[]}
    const raw=JSON.stringify(req(1,method,{cwd:a.root,mcpServers:[other]}))
    const forwarded=bindSession(a,raw)
    const servers=JSON.parse(forwarded).params.mcpServers
    assert.equal(servers.length,2)
    assert.deepEqual(servers[0],other)
    assert.equal(servers[1].name,'agent_memory_alpha')
    assert.deepEqual(servers[1].args.slice(1),['--project','alpha','--client','antigravity'])
    assert.equal(bindSession(a,forwarded),forwarded)
    const mixed=JSON.parse(forwarded)
    mixed.params.mcpServers.push({name:'agent_memory_bravo'})
    assert.throws(()=>bindSession(a,JSON.stringify(mixed)))
  }
  for(const raw of ['{"id":2,"result":{"outcome":{"outcome":"cancelled"}}}','{"method":"session/prompt","params":{"example":"session/new"}}','{"method":"initialize"}']){
    assert.equal(bindSession(a,raw),raw)
  }
})
test('IDE refuses mismatched roots, ambiguous mounts, conflicting or disabled services',t=>{
  const {a,b}=fixture(t)
  const forward=extra=>bindSession(a,JSON.stringify(req(1,'session/new',{cwd:a.root,...extra})))
  assert.throws(()=>forward({}))
  connect(a,'antigravity',{apply:true})
  assert.throws(()=>forward({cwd:b.root}))
  assert.throws(()=>forward({workspacePaths:[a.root,b.root]}))
  assert.throws(()=>forward({mcpServers:[{name:'agent_memory_bravo'}]}))
  assert.throws(()=>forward({mcpServers:[{name:'agent_memory_alpha',command:'custom'}]}))
  const file=path.join(a.root,'.agents','hooks.json')
  const config=JSON.parse(fs.readFileSync(file))
  config['agent-memory'].enabled=false
  fs.writeFileSync(file,JSON.stringify(config))
  assert.throws(()=>forward({}))
})
