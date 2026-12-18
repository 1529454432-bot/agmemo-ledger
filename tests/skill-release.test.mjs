import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {fixture} from './helpers.mjs'
import {hash} from '../lib/base.mjs'
import {capture,persist,snapshot} from '../lib/skill-release.mjs'

const skills=['codex-secondary','gemini-web-delegate']
const guide=id=>'.agents/skills/'+id+'/SKILL.md'
const runtime='gemini_delegate/runtime.py'
function sample(t){
  const {a,dir}=fixture(t)
  const root=a.root
  const put=(name,text)=>{
    const file=path.join(root,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,text)
  }
  for(const id of skills)put(guide(id),'---\r\nname: '+id+'\r\n---\r\n# 测试用法')
  put('run_bridge.py','# entry')
  put(runtime,'# library')
  put('gemini_delegate/page.js','// page')
  put('gemini_delegate/__pycache__/generated.pyc','ignore')
  put('.venv/dummy','ignore')
  return {root,dir,put}
}

test('stable skill files use legacy pins and never copy the development tree or follow new edits',t=>{
  const {root,dir,put}=sample(t)
  const v=capture(root)
  assert.match(v.id,/^[0-9a-f]{64}$/)
  assert.equal(v.engine,hash(JSON.stringify([hash('# entry'),['page.js',hash('// page')],['runtime.py',hash('# library')]])))
  for(const id of skills)assert.equal(v.sources[id],hash(fs.readFileSync(path.join(root,guide(id)))))
  assert.deepEqual(Object.keys(v.files).sort(),['run_bridge.py',runtime,'gemini_delegate/page.js',...skills.map(guide)].sort())
  assert.deepEqual(capture(root),v)
  put(runtime,'# second version')
  const next=capture(root)
  assert.notEqual(v.id,next.id)
  const stable=persist(dir,v)
  assert.equal(stable,path.join(dir,'.private','skill-releases',v.id))
  assert.equal(persist(dir,v),stable)
  assert.deepEqual(snapshot(dir,v.id),{...v,root:stable})
  assert.notEqual(persist(dir,next),stable)
  for(const name of ['memory','.venv','gemini_delegate/__pycache__'])assert.ok(!fs.existsSync(path.join(stable,name)))
  fs.renameSync(root,root+'-offline')
  assert.equal(snapshot(dir,v.id).bytes.get(runtime).toString(),'# library')
  assert.equal(snapshot(dir,next.id).bytes.get(runtime).toString(),'# second version')
})
test('a missing, added or tampered stable file invalidates that release without silent repair',t=>{
  const {root,dir}=sample(t)
  const v=capture(root),stable=persist(dir,v)
  const invalid=()=>{
    assert.throws(()=>snapshot(dir,v.id))
    assert.throws(()=>persist(dir,v))
  }
  for(const name of ['sitecustomize.py','gemini_delegate/new.py','gemini_delegate/other.dat',guide(skills[1])+'.tmp']){
    const file=path.join(stable,name)
    fs.writeFileSync(file,'added')
    invalid()
    assert.equal(fs.readFileSync(file,'utf8'),'added')
    fs.unlinkSync(file)
  }
  const sub=path.join(stable,'gemini_delegate','__pycache__')
  fs.mkdirSync(sub)
  invalid()
  fs.rmdirSync(sub)
  const file=path.join(stable,runtime)
  fs.unlinkSync(file)
  invalid()
  fs.writeFileSync(file,'tampered')
  invalid()
  assert.equal(fs.readFileSync(file,'utf8'),'tampered')
})
test('an interrupted publish exposes no partial version and leaves earlier content usable',t=>{
  const {root,dir,put}=sample(t)
  const old=capture(root),stable=persist(dir,old)
  put(runtime,'# updated')
  const next=capture(root)
  const rename=fs.renameSync
  const fault=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(path.dirname(stable),next.id))throw Error('simulated interruption')
    return rename(from,to)
  })
  try{assert.throws(()=>persist(dir,next),/simulated interruption/)}finally{fault.mock.restore()}
  assert.deepEqual(fs.readdirSync(path.dirname(stable)),[old.id])
  assert.equal(snapshot(dir,old.id).root,stable)
  assert.throws(()=>snapshot(dir,next.id))
  assert.notEqual(persist(dir,next),stable)
})
test('a skill release rejects path injection, bad inputs and an altered staging map',t=>{
  const {root,dir,put}=sample(t)
  const v=capture(root)
  for(const id of ['..','../'+v.id,'a'.repeat(65),null,{},[v.id]])assert.throws(()=>snapshot(dir,id))
  for(const file of ['../../outside','gemini_delegate/../../outside.py','gemini_delegate/CON.py','gemini_delegate/unexpected.bat']){
    const bytes=new Map(v.bytes)
    bytes.set(file,Buffer.from('bad'))
    assert.throws(()=>persist(dir,{...v,bytes}))
  }
  v.bytes.get(runtime)[1]=65
  assert.throws(()=>persist(dir,v))
  assert.ok(!fs.existsSync(path.join(dir,'.private')))
  for(const data of [Buffer.from([255]),'binary\0','#'.repeat(1024*1024+1)]){
    put(runtime,data)
    assert.throws(()=>capture(root))
  }
  put(runtime,'# library')
  for(const data of ['---\nname: wrong\n---\n','---\nname: codex-secondary\nname: other\n---\n',
    '---\nname: codex-secondary\n---\n'+'x'.repeat(65536)]){
    put(guide(skills[0]),data)
    assert.throws(()=>capture(root))
  }
  put(guide(skills[0]),v.bytes.get(guide(skills[0])))
  for(let i=0;i<8;i++)put('gemini_delegate/module'+i+'.py','#'.repeat(1024*1024))
  assert.throws(()=>capture(root))
})
test('hard links and intermediate directory links cannot redirect capture or installation',t=>{
  const {root,dir}=sample(t)
  const v=capture(root)
  // Some sandboxed hosts disable link creation. Exercise the same lstat
  // rejection there, and require real links on hosts which support them.
  const simulate=(error,file,props,check)=>{
    if(!['EPERM','ENOTSUP','EACCES'].includes(error.code))throw error
    const stat=fs.lstatSync
    const mock=t.mock.method(fs,'lstatSync',(name,options)=>{
      const result=stat(name,options)
      return name===file?Object.assign(result,props):result
    })
    try{assert.throws(check)}finally{mock.mock.restore()}
    t.diagnostic('Host forbids link creation. Tested the corresponding lstat result.')
  }
  const hard=path.join(root,'alias'),file=path.join(root,runtime)
  try{fs.linkSync(file,hard)}
  catch(error){simulate(error,file,{nlink:2},()=>capture(root))}
  if(fs.existsSync(hard)){
    assert.throws(()=>capture(root))
    fs.unlinkSync(hard)
  }
  const redirect=(source,check)=>{
    const other=source+'-actual'
    fs.renameSync(source,other)
    try{fs.symlinkSync(other,source,'junction')}
    catch(error){
      fs.renameSync(other,source)
      return simulate(error,source,{isSymbolicLink:()=>true},check)
    }
    try{assert.throws(check)}finally{
      fs.unlinkSync(source)
      fs.renameSync(other,source)
    }
  }
  redirect(path.join(root,'.agents','skills'),()=>capture(root))
  const stable=persist(dir,v)
  redirect(path.join(dir,'.private'),()=>persist(dir,v))
  redirect(path.join(stable,'gemini_delegate'),()=>snapshot(dir,v.id))
  redirect(stable,()=>snapshot(dir,v.id))
})
