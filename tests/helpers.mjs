import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {record} from '../lib/record.mjs'
import {home,projects} from '../lib/base.mjs'

// Private synthetic workspaces. Never write to a developer's actual project.
export function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'AgentMemory 夹具 ')))
  const dir=path.join(root,'memory-home')
  fs.mkdirSync(dir)
  for(const file of ['mcp.mjs','cli.mjs','hooks.mjs','antigravity.mjs','acp.mjs','browse.mjs','lib','ui'])fs.cpSync(path.join(home,file),path.join(dir,file),{recursive:true})
  const registry={projects:{}}
  for(const [id,name,item] of [['alpha','游戏 a','补给恢复生命'],['bravo','造型 b','装备更换网格']]) {
    const cwd=path.join(root,name)
    registry.projects[id]={root:cwd,synonyms:[['盾牌','护甲','盔甲']]}
    fs.mkdirSync(path.join(cwd,'memory','archive'),{recursive:true})
    fs.mkdirSync(path.join(cwd,'sub'))
    fs.writeFileSync(path.join(cwd,'README.md'),'evidence')
    for(const [kind,text] of Object.entries({
      project:'本地目标与边界',progress:'当前基线',decisions:'护甲与零件',mistakes:'重叠与修复',profile:'偏好记录'
    })) fs.writeFileSync(path.join(cwd,'memory',kind+'.md'),'# '+kind+'\n\n## 2026-01-12 · '+text+'\n\n【已验证】'+id+' 的 '+text+' '+(kind==='decisions'?item:'')+'。\n\n来源见[示例](../README.md)。\n'+(kind==='progress'?'\n最近整理 2000-01-01。\n':''))
    fs.writeFileSync(path.join(cwd,'memory','archive','old.md'),'## 2025-01-12 · 旧装置\n\n【已验证】【失效】旧装置已经退役。\n\n来源为[示例](../../README.md)。\n')
  }
  fs.writeFileSync(path.join(dir,'projects.local.json'),JSON.stringify(registry))
  t.after(()=>{
    const rel=path.relative(fs.realpathSync.native(os.tmpdir()),root)
    assert.match(rel,/^AgentMemory 夹具 [a-zA-Z0-9_-]+$/)
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
  })
  const [a,b]=projects(dir)
  const run=(app,args=[],input='',cwd=a.root,code=0)=>{
    const r=spawnSync(process.execPath,[path.join(dir,app+'.mjs'),...args],{cwd,input,encoding:'utf8',windowsHide:true,timeout:20000})
    assert.equal(r.status,code,r.stderr||r.error?.message)
    return r.stdout.trim()
  }
  return {a,b,dir,root,run}
}
export const sample={title:'装备并行计时校验',target:'decisions',kind:'verified',summary:'只有两个相邻节拍同时触发才进行额外结算。',source:'本地用例',ref:'README.md'}
export const req=(id,method,params={})=>({jsonrpc:'2.0',id,method,params})
export const init=[req(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'0.1'}}),req(undefined,'notifications/initialized')]
export const rpc=(run,messages,project='alpha',cwd)=>run('mcp',['--project',project],messages.map(m=>typeof m==='string'?m:JSON.stringify(m)).join('\n')+'\n',cwd).split('\n').map(l=>JSON.parse(l))

export async function client(t,p){
  const {manage}=await import('../lib/manager.mjs')
  const srv=await manage(p)
  t.after(()=>srv.close())
  const {origin,hash}=new URL(srv.url)
  // Tests can block this same event loop in several synchronous CLI runs.
  // A pooled socket can outlive the server's idle deadline during that gap.
  // Use a fresh connection per request. Never retry a write on a reset.
  const headers={authorization:'Bearer '+hash.slice(1),origin,'content-type':'application/json',connection:'close'}
  const send=async data=>{
    const r=await fetch(origin+(data?'/api/action':'/api/state'),{headers,method:data?'POST':'GET',body:data&&JSON.stringify(data)})
    const s=await r.json()
    if(!r.ok)throw Error(s.error||'request failed')
    return s
  }
  const apply=async data=>{
    const plan=await send(data)
    assert.equal(plan.status,'preview')
    assert.ok(plan.confirm)
    return send({...data,confirm:plan.confirm})
  }
  return {send,apply}
}
export function append(p,entry=sample){
  const preview=record(p,entry,'codex')
  assert.equal(preview.status,'preview')
  return record(p,{...entry,confirm:preview.confirm,...preview.reviewRequired?{review:'checked'}:{}},'codex')
}
