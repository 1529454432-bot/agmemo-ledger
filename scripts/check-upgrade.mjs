#!/usr/bin/env node
// Exercise the public baseline and the new zip in a disposable installation.
// Only the pinned blobs run. Never use the registry or clients of the checkout.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {hash,home,trustedPath,within} from '../lib/base.mjs'
import {unpack} from './zip.mjs'

const baselines=[
  ['0.12.0','7fbf97368868f3ad4cd23fb6f6c6d64e8e6f8ed2'],
  ['0.13.0','99a56b8679c7fbd16e360015ed077addca935f98']
]
function run(file,args,cwd,input=''){
  const r=spawnSync(file,args,{cwd,input,windowsHide:true,timeout:45000,maxBuffer:16*1024*1024})
  assert.equal(r.status,0,r.stderr?.toString()||r.error?.message||'Command failed')
  return r.stdout
}
function baselineFiles(previous,baseline){
  const git=(args,input)=>run('git',['--no-replace-objects',...args],home,input)
  const rows=git(['ls-tree','-rz',baseline]).toString().split('\0').filter(Boolean).map(row=>{
    const match=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\r\n]+)$/u.exec(row)
    assert.ok(match)
    return {name:match[2],blob:match[1]}
  })
  const bytes=git(['cat-file','--batch'],rows.map(x=>x.blob+'\n').join(''))
  let start=0
  const files=new Map()
  for(const {blob,name} of rows){
    const end=bytes.indexOf(10,start)
    const [id,type,length]=bytes.toString('utf8',start,end).split(' ')
    assert.ok(end>start&&id===blob&&type==='blob'&&/^\d+$/u.test(length))
    files.set(name,bytes.subarray(end+1,end+1+Number(length)))
    start=end+2+Number(length)
  }
  assert.equal(bytes.length,start)
  assert.equal(JSON.parse(files.get('package.json')).version,previous)
  return files
}
const version=JSON.parse(fs.readFileSync(trustedPath(home,'package.json'))).version
const zip=unpack(fs.readFileSync(trustedPath(home,'dist/AgentMemory-'+version+'-source.zip')))
for(const [previous,baseline] of baselines){
  const old=baselineFiles(previous,baseline)
  const parent=fs.realpathSync.native(os.tmpdir())
  const temp=fs.mkdtempSync(path.join(parent,'AgentMemory-upgrade-'))
  try{
    const runtime=path.join(temp,'tool')
    function install(files){
      for(const [name,body] of files){
        const target=path.resolve(runtime,name)
        assert.ok(within(runtime,target)&&!name.includes('..')&&!name.includes('\\'))
        fs.mkdirSync(path.dirname(target),{recursive:true})
        fs.writeFileSync(target,body)
      }
    }
    const json=(args,body)=>JSON.parse(run(process.execPath,['cli.mjs',...args],runtime,body&&JSON.stringify(body)))
    const cli=(...args)=>json(args)
    const first='cedar',other='pine',clients=['codex','antigravity']
    const root=path.join(temp,'图表 first'),second=path.join(temp,'plots second')
    const init=()=>cli('init','-p',first,'--root',root)
    const read=name=>fs.readFileSync(trustedPath(root,name),'utf8')
    const fingerprint=()=>Object.fromEntries(['project','profile','progress','decisions','mistakes'].map(k=>[k,hash(read('memory/'+k+'.md'))]))
    install(old)
    fs.mkdirSync(root)
    fs.mkdirSync(second)
    assert.ok(init().registered)
    cli('init','-p',other,'--root',second)
    cli('cache','mode','standard','--apply','-p',first)
    cli('cache','retention','--short-days','5','--apply','-p',first)
    cli('category','research','--apply','-p',first)
    for(const client of clients)cli('connect',client,'-p',first,'--apply')
    cli('connect','codex','-p',other,'--apply')
    const userFile=name=>trustedPath(second,'.codex/'+name)
    const hooks=JSON.parse(fs.readFileSync(userFile('hooks.json')))
    hooks.hooks.SessionStart.push({hooks:[{type:'command',command:'synthetic-user-hook',timeout:8}]})
    fs.writeFileSync(userFile('hooks.json'),JSON.stringify(hooks))
    const custom='# retained local setting\n'
    fs.appendFileSync(userFile('config.toml'),'\n'+custom)
    const userConfig=fs.readFileSync(userFile('config.toml'))
    const summary='Charts in this workspace use a small triangle to indicate a measured distance.'
    fs.writeFileSync(path.join(root,'README.md'),summary)
    const entry={target:'decisions',title:'Chart symbols',kind:'verified',summary,source:'Plot key',ref:'README.md'}
    const record=input=>json(['record','-p',first],input)
    const preview=record(entry)
    assert.equal(preview.status,'preview')
    assert.equal(record({...entry,confirm:preview.confirm}).status,'saved')
    const before=fingerprint(),registry=fs.readFileSync(trustedPath(runtime,'projects.local.json'))
    const hooksBefore=read('.codex/hooks.json'),configBefore=read('.codex/config.toml')
    install(zip)
    assert.deepEqual(fs.readFileSync(trustedPath(runtime,'projects.local.json')),registry)
    assert.equal(read('.codex/hooks.json'),hooksBefore)
    assert.equal(read('.codex/config.toml'),configBefore)
    assert.deepEqual(init().created,[])
    // A customized installation must fail closed, including when applied.
    assert.throws(()=>cli('connect','codex','-p',other,'--apply'),/手动合并/u)
    assert.deepEqual(fs.readFileSync(userFile('config.toml')),userConfig)
    assert.equal(fs.readFileSync(userFile('hooks.json'),'utf8'),JSON.stringify(hooks))
    for(const client of clients){
      const args=['connect',client,'-p',first]
      const plan=cli(...args)
      assert.equal(plan.applied,false)
      assert.deepEqual(cli(...args,'--apply').changes,plan.changes)
      assert.deepEqual(cli(...args).changes,[])
    }
    const after=JSON.parse(read('.codex/hooks.json')).hooks
    assert.equal(after.Interrupt[0].hooks[0].timeout,3)
    assert.ok(read('.agents/rules/agent-memory.md').includes('globalCancelLink'))
    assert.deepEqual(fingerprint(),before)
    assert.equal(record(entry).status,'duplicate')
    const settings=cli('cache','status','-p',first)
    assert.equal(settings.mode,'standard')
    assert.equal(settings.retention.shortDays,5)
    assert.equal(cli('cache','status','-p',other).mode,'strict')
    assert.equal(JSON.parse(fs.readFileSync(trustedPath(runtime,'projects.local.json'))).projects[first].category,'research')
    const lookup=id=>cli('search','triangle','--json','--mode','keyword','-p',id).hits
    assert.equal(lookup(first).length,1)
    assert.deepEqual(lookup(other),[])
    console.log(JSON.stringify({baseline:previous,version,clients,notesPreserved:true,settingsPreserved:true,isolation:true}))
  }finally{
    assert.match(path.relative(parent,temp),/^AgentMemory-upgrade-[a-zA-Z0-9_-]+$/u)
    assert.equal(fs.realpathSync.native(temp),temp)
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
}
