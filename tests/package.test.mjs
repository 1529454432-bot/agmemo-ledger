import test from 'node:test'
import assert from 'node:assert/strict'
import {hash} from '../lib/base.mjs'
import {protocol} from '../lib/protocol.mjs'
import path from 'node:path'
import {sources,vsix} from '../scripts/package.mjs'
import {zip,unpack} from '../scripts/zip.mjs'

test('source bundle is reproducible and contains no runtime state or private integration files',()=>{
  const files=sources(),first=zip(files)
  assert.deepEqual(first,zip(sources()))
  assert.deepEqual(unpack(first),files)
  for(const name of files.keys())assert.doesNotMatch(name,/\.local\.|^data\/|^clients\/|^memory\/|^runtime\/|^downloads\/|\.sqlite|\.onnx|\.dll|probe-codex|benchmark|verification/)
  assert.match(files.get('README.md'),/\]\(SECURITY\.md\)/)
  assert.ok(!JSON.parse(files.get('package.json')).scripts.benchmark)
  assert.throws(()=>zip([['../x','']]))
  assert.throws(()=>zip([['abc',''],['ABC','']]))
})
test('packaged Markdown uses valid repository-relative links',()=>{
  const files=sources()
  for(const [name,data] of files)if(name.endsWith('.md')){
    for(const [,href] of data.replace(/~~~[^]*?~~~/g,'').matchAll(/\]\(([^)]+)\)/g)){
      if(/^https:\/\/|^#/.test(href))continue
      const page=path.posix.join(path.posix.dirname(name),href.split('#')[0])
      assert.ok(files.has(page),name+' -> '+page)
    }
  }
})
test('VSIX has only the read-only extension and manifest, no editor test runner',()=>{
  const unpacked=unpack(vsix(sources()))
  assert.equal(unpacked.size,8)
  assert.match(unpacked.get('extension.vsixmanifest'),/<License>extension\/LICENSE.txt<\/License>/)
  for(const name of ['LICENSE','NOTICE'])assert.equal(unpacked.get('extension/'+name+'.txt'),sources().get(name))
  for(const key of ['[Content_Types].xml','extension.vsixmanifest','extension/package.json','extension/README.md','extension/extension.cjs','extension/outline.cjs'])assert.ok(unpacked.has(key))
  for(const name of ['extension/extension.cjs','extension/outline.cjs'])assert.doesNotMatch(unpacked.get(name),/child_process|writeFile|fetch\(|node:http|node:net/)
})

test('the program, MCP and VSIX ship with the same version, attribution and standard license text',async()=>{
  const files=sources()
  const pkg=JSON.parse(files.get('package.json'))
  const ext=JSON.parse(files.get('ide/vscode/package.json'))
  const response=await protocol({id:'demo'})({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}})
  assert.equal(response.result.serverInfo.version,pkg.version)
  assert.equal(pkg.version,ext.version)
  assert.equal(pkg.private,true)
  for(const meta of [pkg,ext]){
    assert.equal(meta.license,'Apache-2.0')
    assert.equal(meta.author,'AgentMemory contributors')
  }
  assert.equal(hash(files.get('LICENSE')),'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30')
  assert.match(files.get('NOTICE'),/Copyright 2026 AgentMemory contributors/)
  for(const name of ['README.md','README.zh-CN.md','CONTRIBUTING.md','CHANGELOG.md','docs/checklist.md']){
    assert.ok(files.get(name).includes('Apache-2.0'),name)
  }
  assert.match(files.get('.github/workflows/ci.yml'),/node scripts\/check-release.mjs --git/)
  assert.match(files.get('.github/workflows/ci.yml'),/node scripts\/check-upgrade.mjs/)
  assert.match(files.get('.github/workflows/ci.yml'),/fetch-depth: 0/)
  for(const name of ['scripts/check-upgrade.mjs','docs/preferences.md','docs/skills.md'])assert.ok(files.has(name),name)
  for(const step of files.get('.github/workflows/ci.yml').split('\n').filter(line=>line.includes('uses:'))){
    assert.match(step,/actions\/[a-z-]+@[a-f0-9]{40} /)
  }
})
test('offline illustrations have no scripts or external resources and are included in both guides',()=>{
  const files=sources(),svg=files.get('docs/assets/architecture.svg')
  assert.doesNotMatch(svg,/<(?:script|image|foreignObject)\b|onload=|(?:xlink:)?href=|url\((?!#)/i)
  const gif=files.get('docs/assets/handoff.gif')
  assert.equal(gif.subarray(0,6).toString(),'GIF89a')
  assert.equal(gif.readUInt16LE(6),1080)
  assert.equal(gif.readUInt16LE(8),538)
  for(const name of ['README.md','README.zh-CN.md']){
    assert.ok(files.get(name).includes('(docs/assets/handoff.gif)'))
    assert.ok(files.get(name).includes('(docs/assets/architecture.svg)'))
  }
})
test('the verifier detects a changed payload, index offset or entry name in our ZIP format',()=>{
  const buf=zip([['README.md','abc']])
  for(const index of [14,30,buf.length-6,buf.length-23]){
    const bad=Buffer.from(buf)
    bad[index]^=1
    assert.throws(()=>unpack(bad))
  }
})

test('the public source manifest includes the local modules used by the hooks and tests',()=>{
  const files=sources()
  for(const [name,data] of files){
    if(!name.endsWith('.mjs'))continue
    for(const [,relative] of data.matchAll(/^\s*(?:import|export)\b.*?\bfrom\s*['"](\.{1,2}\/[^'"]+\.mjs)['"]/gm)){
      const target=path.posix.join(path.posix.dirname(name),relative)
      assert.ok(files.has(target),name+' imports missing file '+target)
    }
  }
})
