import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import {append,fixture,sample} from './helpers.mjs'
import {record} from '../lib/record.mjs'
import {readNotes} from '../lib/notes.mjs'
import {suggest} from '../lib/review.mjs'
import {snapshot} from '../lib/organize.mjs'

const baseline={...sample,title:'序列导出校验',summary:'序列导出完成后默认启用重复校验，以避免档案遗漏。'}
function check(result,kind,status='needs_merge'){
  assert.equal(result.status,status)
  assert.equal(result.match?.kind,kind)
  assert.deepEqual(Object.keys(result.match).sort(),['kind','reason','score'])
  assert.ok(Number.isInteger(result.match.score))
  assert.match(result.match.reason,/\p{Script=Han}/u)
  assert.equal(result.match.score===100,kind==='exact')
  assert.equal(result.match.score<65,kind==='distinct')
}
test('identity uses evidence labels and case, titles alone never prove a duplicate',t=>{
  const {a}=fixture(t)
  check(record(a,baseline),'distinct','preview')
  append(a,baseline)
  const before=readNotes(a)
  check(record(a,{...baseline,title:'导出功能核对'}),'exact','duplicate')
  check(record(a,{...baseline,summary:baseline.summary.replace('档案','文件')}),'near')
  check(record(a,{...baseline,summary:baseline.summary.slice(0,-1)}),'near')
  check(record(a,{...baseline,summary:baseline.summary+'另已完成增量索引的恢复验证。'}),'addition')
  check(record(a,{...baseline,summary:baseline.summary.replace('启用','禁用')}),'conflict')
  check(record(a,{...baseline,kind:'request'}),'addition')
  assert.deepEqual(readNotes(a),before)
})
test('version and parameter changes stay reviewable even for unchanged prose or a different title',t=>{
  const {a}=fixture(t)
  const entry={...sample,title:'采样模块 v1.0',summary:'恒温条件下稳态测量功率为 2 mW，记录的温差为 -3 度。'}
  append(a,entry)
  check(record(a,{...entry,title:'采样模块 v1.1'}),'version')
  for(const [from,to] of [['mW','MW'],['-3','+3'],['2 mW','2.0 mW']]){
    check(record(a,{...entry,title:'温差与功率',summary:entry.summary.replace(from,to)}),'conflict')
  }
})
test('a new limitation is not swallowed by a repeated primary statement',t=>{
  const {a}=fixture(t)
  const entry={...baseline,target:'progress'}
  append(a,entry)
  const claims=[{kind:'limitation',text:'尚不支持离线处理。'}]
  check(record(a,{...entry,claims}),'addition')
})
test('a changed numeric suffix, direction or opposing heading cannot be treated as mere extra text',t=>{
  const {a}=fixture(t)
  const entry={...sample,title:'启用分段校验',summary:'压缩比增加时，末段允许的重试次数为 2。'}
  append(a,entry)
  for(const summary of [entry.summary.replace('2','20'),entry.summary.replace('增加','减少')])
    check(record(a,{...entry,summary}),'conflict')
  check(record(a,{...entry,title:'禁用分段校验'}),'conflict')
})
test('the best match wins and unrelated previews disclose no local-only similarity',t=>{
  const {a}=fixture(t)
  const independent={...sample,title:'处理耗时',summary:'序列导出完成后记录校准表格，采样的累计耗时为 42 秒。'}
  const distinct=record(a,independent).match
  const scope={privacy:{noShare:true}}
  const {confirm}=record(a,baseline,'codex',scope)
  assert.equal(record(a,{...baseline,confirm},'codex',scope).status,'saved')
  assert.deepEqual(record(a,independent).match,distinct)
  const response=record(a,{...baseline,summary:baseline.summary.replace('启用','禁用')})
  assert.equal(response.status,'needs_merge')
  assert.equal(response.existing.title,undefined)
  assert.doesNotMatch(JSON.stringify(response.match),/序列|档案|禁用/)
  const entry={...baseline,summary:baseline.summary.replace('档案','文稿')}
  fs.appendFileSync(path.join(a.root,'memory','decisions.md'),'\n## 2026-01-23 · 另一个标题\n\n【已验证】'+entry.summary+'\n\n来源为合成实验。\n')
  const best=record(a,entry)
  check(best,'exact','duplicate')
  assert.equal(best.existing.title,'另一个标题')
})
test('an offline version difference never proposes merging two otherwise identical releases',t=>{
  const {a}=fixture(t)
  for(const version of ['v1.1','v1.2'])
    fs.appendFileSync(path.join(a.root,'memory','decisions.md'),'\n## 2026-01-23 · 变更日志 '+version+'\n\n【已验证】'+baseline.summary+'\n\n来源为离线对照。\n')
  suggest(a)
  const proposals=snapshot(a).drafts
  assert.equal(proposals.some(x=>x.type==='merge'),false)
  assert.ok(proposals.some(x=>x.type==='conflict'&&x.reason.includes('版本')))
})
test('persisted explanations are always reconstructed from an allowed kind and bounded score',async()=>{
  const {safeMatch}=await import('../lib/similarity.mjs')
  const raw={kind:'near',score:88,reason:'不应回传',attachment:'丢弃'}
  const safe=safeMatch(raw)
  check({status:'needs_merge',match:safe},'near')
  assert.doesNotMatch(safe.reason,/不应回传/)
  for(const input of [null,{},[],{...raw,score:101},{...raw,score:-1},{...raw,score:67.5},
    {...raw,kind:'exact'},{...raw,kind:'distinct'},{...raw,kind:'__proto__'},{...raw,kind:['near']}]){
    assert.equal(safeMatch(input),undefined)
  }
})
