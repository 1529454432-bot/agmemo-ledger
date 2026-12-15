#!/usr/bin/env node
// Offline checks. Stage only allowlisted files and run the copy in a fresh folder.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {hash,home,trustedPath,within} from '../lib/base.mjs'
import {sources,vsix} from './package.mjs'
import {zip,unpack} from './zip.mjs'

function run(bin,args,cwd,input=''){
  const r=spawnSync(bin,args,{cwd,input,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:2*1024*1024})
  assert.equal(r.status,0,bin===process.execPath?args[0]+' failed\n'+(r.stderr||r.error?.message):'Git check failed for '+args[0])
  return r.stdout
}
function validateGit(files){
  const git=(...args)=>run('git',args,home)
  const root=fs.realpathSync.native(git('rev-parse','--show-toplevel').trimEnd())
  assert.equal(path.relative(root,home),'','Run --git from the standalone source repository')
  const actual=git('ls-files','-z').split('\0').filter(Boolean)
  const expected=[...files.keys()].sort()
  assert.ok(actual.length===expected.length&&actual.sort().every((n,i)=>n===expected[i]),'Tracked paths differ from the public manifest')
  const algorithm=git('rev-parse','--show-object-format').trim()
  const tree=git('ls-tree','-r','-z','HEAD').split('\0').filter(Boolean)
  assert.equal(tree.length,expected.length,'HEAD has unexpected file count')
  for(const row of tree){
    const parsed=/^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(row)
    assert.ok(parsed && files.has(parsed[2]),'Unexpected entry in HEAD')
    const body=Buffer.from(files.get(parsed[2]))
    const blob=createHash(algorithm).update('blob '+body.length+'\0').update(body).digest('hex')
    assert.equal(parsed[1],blob,'HEAD does not match packaged bytes for '+parsed[2])
  }
  git('diff','--quiet','--no-ext-diff','HEAD','--')
  for(const name of ['projects.local.json','data/example.sqlite','runtime/model.onnx','memory/project.md',
    '.agents/mcp_config.json','.codex/hooks.json','dist/SHA256SUMS.txt']){
    git('check-ignore','-q','--no-index','--',name)
  }
}
function smoke(files,artifacts){
  const parent=fs.realpathSync.native(os.tmpdir())
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(parent,'AgentMemory-check-')))
  try{
    const dir=path.join(temp,'tool')
    fs.mkdirSync(dir)
    for(const [name,content] of files){
      const dest=path.resolve(dir,name)
      assert.ok(within(dir,dest))
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      fs.writeFileSync(dest,content,{flag:'wx'})
    }
    const json=(args,input)=>JSON.parse(run(process.execPath,args,dir,input))
    const cli=(...args)=>json(['cli.mjs',...args])
    const demo=json(['scripts/demo.mjs','--json'])
    assert.equal(demo.notesAtPreview,0)
    assert.equal(demo.notesAfter,1)
    assert.equal(demo.duplicate,'duplicate')
    assert.equal(demo.otherMatches,0)
    assert.ok(demo.offline&&demo.location.startsWith('memory/decisions.md#L'))
    for(const id of ['coast','forest']){
      const root=path.join(temp,id+' sample')
      fs.mkdirSync(root)
      const summary='The guide for '+id+' uses the '+(id==='coast'?'blue':'green')+' compass.'
      fs.writeFileSync(path.join(root,'README.md'),summary+'\n',{flag:'wx'})
      const init=()=>cli('init','-p',id,'--root',root)
      assert.equal(init().created.length,5)
      assert.equal(init().registered,false)
      for(const client of ['antigravity','codex']){
        const plan=['connect',client,'-p',id]
        const before=cli(...plan)
        assert.equal(before.applied,false)
        assert.ok(before.changes.length>=2)
        for(const entry of before.changes.filter(e=>e.action==='create')){
          assert.ok(!fs.existsSync(path.join(root,entry.file)))
        }
        assert.deepEqual(cli(...plan,'--apply').changes,before.changes)
        assert.deepEqual(cli(...plan).changes,[])
      }
      const input={title:'Compass legend',target:'decisions',kind:'verified',summary,ref:'README.md',source:'Example guide'}
      const record=v=>json(['cli.mjs','record','-p',id],JSON.stringify(v))
      const draft=record(input)
      assert.equal(draft.status,'preview')
      assert.ok(draft.section.includes(summary))
      assert.equal(record({...input,confirm:draft.confirm}).status,'saved')
      assert.equal(record(input).status,'duplicate')
    }
    const checks=cli('doctor')
    assert.deepEqual(checks.map(r=>r.project),['coast','forest'])
    for(const {project,active,index} of checks){
      assert.ok(index.ok && index.notes===1 && active===1 && index.vectors===0)
      const found=cli('search','compass','-p',project,'--json')
      assert.equal(found.hits.length,1)
      assert.equal(found.hits[0].project,project)
      assert.ok(found.hits[0].body.includes('guide for '+project+' uses'))
      assert.ok(!found.hits[0].body.includes(project==='forest'?'coast':'forest'))
    }
    assert.deepEqual(cli('list').map(p=>p.id),['coast','forest'])
    const rebuilt=json(['scripts/package.mjs'])
    assert.equal(rebuilt.files,files.size)
    for(const [name,bytes] of artifacts){
      assert.ok(fs.readFileSync(trustedPath(dir,'dist/'+name)).equals(Buffer.from(bytes)),'Rebuild differs at '+name)
    }
  }finally{
    assert.match(path.relative(parent,temp),/^AgentMemory-check-[a-zA-Z0-9_-]+$/)
    assert.equal(fs.realpathSync.native(temp),temp)
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
}
const args=process.argv.slice(2)
assert.ok(args.length===0 || args.length===1&&args[0]==='--git','Usage: node scripts/check-release.mjs [--git]')
const files=sources(),version=JSON.parse(files.get('package.json')).version
if(args.includes('--git'))validateGit(files)
const archive='AgentMemory-'+version+'-source.zip',extension='agent-memory-view-'+version+'.vsix'
const artifacts=new Map([[archive,zip(files)],[extension,vsix(files)]])
const sums=Array.from(artifacts,([name,bytes])=>hash(bytes)+'  '+name+'\n').join('')
artifacts.set('SHA256SUMS.txt',Buffer.from(sums))
const actual=new Map()
for(const [name,bytes] of artifacts){
  const file=trustedPath(home,'dist/'+name)
  assert.equal(fs.statSync(file).size,bytes.length,'Rebuild first. Size mismatch for '+name)
  const data=fs.readFileSync(file)
  assert.ok(bytes.equals(data),'Rebuild first. Artifact mismatch for '+name)
  actual.set(name,data)
}
const extracted=unpack(actual.get(archive)),plugin=unpack(actual.get(extension))
assert.deepEqual(extracted,files)
assert.equal(plugin.size,8)
for(const name of ['LICENSE','NOTICE'])assert.equal(plugin.get('extension/'+name+'.txt'),files.get(name))
smoke(extracted,actual)
console.log(JSON.stringify({version,sourceFiles:files.size,extensionFiles:plugin.size,git:args.includes('--git'),
  cleanInstall:true,projects:2,clients:2,isolation:true,reproducible:true}))
