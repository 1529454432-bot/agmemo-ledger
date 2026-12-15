import {fixture} from './helpers.mjs'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import view from '../ide/vscode/outline.cjs'

test('editor outlines only current goal and progress headers, never instructions, archives or links',t=>{
  const {a}=fixture(t)
  const data=view.outline(a.root)
  assert.deepEqual(data.map(r=>[r.kind,r.entries[0].title,r.entries[0].line]),[['project','本地目标与边界',2],['progress','当前基线',2]])
  assert.doesNotMatch(JSON.stringify(data),/README|补给恢复生命|护甲与零件|旧装置/)
  const file=path.join(a.root,'memory','project.md')
  fs.appendFileSync(file,'\n## 2025-01-01 · 旧结论\n\n【失效】旧结论\n')
  assert.equal(view.outline(a.root)[0].entries.length,1)
  fs.unlinkSync(file)
  assert.deepEqual(view.outline(a.root),[])
  try{fs.linkSync(path.join(a.root,'README.md'),file)}
  catch(e){
    if(!['EACCES','EPERM','ENOSYS','ENOTSUP'].includes(e.code))throw e
    fs.writeFileSync(file,'# local header')
    const original=fs.lstatSync
    t.mock.method(fs,'lstatSync',(...args)=>{
      const st=original(...args)
      if(args[0]===file)st.nlink=2
      return st
    })
    t.diagnostic('Hardlinks unavailable here. Checking a simulated nlink=2 instead.')
  }
  assert.deepEqual(view.outline(a.root),[])
})
