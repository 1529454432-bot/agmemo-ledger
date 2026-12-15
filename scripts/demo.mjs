#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {initialize} from '../lib/setup.mjs'
import {projects} from '../lib/base.mjs'
import {protocol} from '../lib/protocol.mjs'
import {sourceSummary} from '../lib/notes.mjs'

async function client(project,name){
  const dispatch=protocol(project,name)
  let id=1
  const frame=(method,params={})=>({jsonrpc:'2.0',id:id++,method,params})
  await dispatch(frame('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'demo',version:'1'}}))
  await dispatch({jsonrpc:'2.0',method:'notifications/initialized'})
  return async(name,args)=>{
    const r=await dispatch(frame('tools/call',{name,arguments:args}))
    assert.ok(!r.result.isError)
    return r.result.content[0].text
  }
}
const english=process.argv.includes('--en')||process.argv.includes('--json')
const rule=english?'Keep the original date and tags when exporting notes.':'导出笔记时附上标签，并保留原始日期。'
const query=english?'original date':'原始日期'
const parent=fs.realpathSync.native(os.tmpdir())
const folder=fs.realpathSync.native(fs.mkdtempSync(path.join(parent,'AgentMemory-demo-')))
try{
  const base=path.join(folder,'tool')
  fs.mkdirSync(base)
  for(const id of ['notebook','calendar']){
    const root=path.join(folder,id)
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root,'README.md'),id==='notebook'?rule:'Preserve time zones and alarms in calendar exports.')
    initialize(id,root,base)
  }
  const [a,b]=projects(base)
  const left=await client(a,'antigravity'),right=await client(a,'codex'),other=await client(b,'codex')
  const input={kind:'verified',target:'decisions',title:english?'Note export policy':'笔记导出规则',summary:rule,ref:'README.md',source:english?'Export example':'导出规则示例'}
  const preview=JSON.parse(await left('memory_record',input))
  assert.equal(preview.status,'preview')
  assert.ok(preview.section.includes(input.summary))
  const before=sourceSummary(a).active
  assert.equal(before,0)
  const saved=JSON.parse(await left('memory_record',{...input,confirm:preview.confirm}))
  const duplicate=JSON.parse(await right('memory_record',input))
  assert.equal(saved.status,'saved')
  assert.equal(duplicate.status,'duplicate')
  const result=await right('memory_search',{query})
  const isolated=await other('memory_search',{query})
  assert.ok(result.includes(input.summary))
  assert.ok(!isolated.includes(input.summary))
  const location=result.match(/memory\/decisions\.md#L\d+/u)?.[0]
  assert.ok(location)
  const report={offline:true,simulatedClients:['Antigravity','Codex'],project:a.id,other:b.id,
    source:input.ref,rule,query,preview:preview.status,notesAtPreview:before,commit:saved.status,
    duplicate:duplicate.status,notesAfter:sourceSummary(a).active,location,otherMatches:Number(isolated.includes(rule))}
  assert.equal(report.notesAfter,1)
  if(process.argv.includes('--json'))console.log(JSON.stringify(report))
  else if(english)console.log('Offline MCP simulation\n1  Antigravity preview · 0 notes changed\n2  Saved once · duplicate blocked\n3  Codex recalled '+location+'\n   '+rule+'\n4  Calendar project · 0 matching notes')
  else console.log('离线演示使用两个模拟 MCP 客户端。预览、保存、重新查询、重复拦截与项目隔离均通过。\n'+result)
}finally{
  assert.match(path.relative(parent,folder),/^AgentMemory-demo-[a-zA-Z0-9_-]+$/)
  assert.equal(fs.realpathSync.native(folder),folder)
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:3})
}
