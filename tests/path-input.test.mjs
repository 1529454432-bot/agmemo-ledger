import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {policy} from '../lib/policy.mjs'
import {categoryNames,projects} from '../lib/base.mjs'
import {temporaryText} from '../lib/temporary.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {cacheAction,history,recall} from '../lib/recent.mjs'
import {databaseFile} from '../lib/store.mjs'
import {readNotes} from '../lib/notes.mjs'
import {pair,result} from './batch-client.mjs'

const task='请排查网格计算错误并运行回归测试。'
const drive='X:'+'\\'
const ref=drive+'Fixture Space\\\\private_dir\\guide.md'
const log=Array.from({length:7},(_,i)=>'PS '+drive+'Users\\private_person\\job'+i+'> check').join('\n')
const hidden=/private_dir|private_person|Fixture Space|guide\.md|hidden_host|hidden_file|hidden_label/i
const examples=[ref,'\\\\hidden_host\\share\\private_dir\\guide.md',path.posix.join('/home','private_person','a.md'),
  path.posix.join('/Users','private_person','guide.md'),'/tmp/private_dir/guide.md','"'+drive+'private_dir\\some hidden_file.txt"',
  'file:///tmp/private_dir/hidden_file%20x.md','~/private_dir/guide.md','[hidden_label](/tmp/private_dir/guide.md)',
  drive+'private_dir\\中文 文件\\guide.md',log]
test('all categories assess the remaining task without projecting words from path, link or shell prompt into intent',()=>{
  for(const category of Object.keys(categoryNames))for(const location of examples){
    const input=task+'\n'+location
    const value=policy(input,category)
    assert.equal(value.code,null,category+' '+location)
    assert.equal(value.pathRedacted,true)
    assert.equal(value.explicit,false)
    assert.doesNotMatch(JSON.stringify(value),hidden)
    assert.doesNotMatch(temporaryText({category},input)??'',hidden)
  }
  for(const v of [drive+'private_dir\\我决定用C.md','PS '+drive+'private_dir> 我决定采用方案 C。','[我决定用蓝色](/tmp/private_dir/guide.md)']){
    const info=policy(v)
    assert.ok(info.code)
    assert.ok(!info.explicit&&!info.query)
  }
  assert.equal(policy('为什么会报错？ 依据 '+ref).code,'QUESTION')
  assert.equal(policy('参考：'+ref).query,'')
  assert.equal(policy('我决定采用 '+ref).explicit,false)
  assert.equal(policy('请记住 '+ref).durable,false)
  assert.equal(policy('我决定采用方案 C。参考 '+ref).explicit,true)
  assert.equal(policy('先别决定，参考 '+ref).code,'TENTATIVE')
  assert.equal(policy(task+ref+' 不要保存').code,'NO_WRITE')
  assert.equal(policy(task+ref+' 只读').code,'READ_ONLY')
  assert.equal(policy('请排查异常，参考 src/index.mjs').pathRedacted,undefined)
})
test('opt-outs, additional private data, and ambiguous boundaries fail closed before intent or search',()=>{
  for(const extra of ['不要保存','本次只读','禁止修改文件','do not remember this','read only','不允许调用工具',
    'token=EXAMPLE','t\u200boken=EXAMPLE','test@example.invalid','phone: 12345678901','13800000000','私密内容',
    drive+'private_dir\\a@example.invalid\\x.md','file:///tmp/token%3Dsample',drive+'private_dir\\guide.md测试未通过',
    'file:///tmp/t%256Fken%253Dsample','密码 EXAMPLE','Bearer EXAMPLE_ONLY','/tmp/save[private].txt']){
    const value=policy(task+ref+' '+extra)
    assert.ok(['SENSITIVE_INPUT','NO_WRITE','READ_ONLY','OPERATION_LIMIT'].includes(value.code),extra)
    assert.equal(value.query,'')
    assert.equal(value.explicit,false)
  }
  assert.equal(policy(task+ref,'general',{paths:'block'}).code,'SENSITIVE_INPUT')
  for(const tail of ['目前测试尚未通过','测试未通过','tests failed','暂未修复']){
    const s=task+ref+' '+tail
    assert.ok(policy(s).query.includes(tail))
    assert.ok(temporaryText({category:'general'},s).includes(tail))
  }
  assert.equal(temporaryText({category:'general'},task+ref+' 不要保存'),null)
})
for(const actor of ['codex','antigravity']){
  test(actor+' redacted input supports a real preflight, preview and commit with no raw path in durable or short-term state',t=>{
    const {a,b,start,call,save,stop}=pair(t,actor)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    const n=readNotes(a).length
    const startReply=start(task+'参考 '+ref+'\n'+log)
    const plan=call({candidates:[result]})
    assert.equal(plan.pathRedacted,true)
    assert.equal(plan.items[0].status,'ready')
    const done=save(result,plan.items[0].candidate)
    assert.equal(done.status,'saved')
    assert.equal(done.pathRedacted,true)
    stop()
    const reports=writebackStatus(a)
    assert.equal(reports.recent[0].pathRedacted,true)
    assert.equal(reports.recent[0].status,'saved')
    assert.equal(readNotes(a).length,n+1)
    assert.equal(writebackStatus(b).recent.length,0)
    assert.ok(history(a,Date.now(),{review:true}).every(r=>r.localOnly))
    assert.ok(!recall(a,'网格计算错误'))
    assert.doesNotMatch(JSON.stringify([startReply,plan,done,reports,readNotes(a)]),hidden)
    for(const file of fs.readdirSync(path.dirname(databaseFile(a)))){
      const full=path.join(path.dirname(databaseFile(a)),file)
      if(fs.statSync(full).isFile())assert.doesNotMatch(fs.readFileSync(full).toString('latin1').match(hidden)?.[0]??'',hidden)
    }
  })
  test(actor+' changing only the masked location cannot reuse a previous candidate or promote a raw path',t=>{
    const {a,start,call,before}=pair(t,actor)
    const count=readNotes(a).length
    start(task+ref)
    const original=call({candidates:[result]})
    start(task+ref.replace('guide.md','next.md'))
    const blocked=before({...result,candidate:original.items[0].candidate})
    assert.match(JSON.stringify(blocked),/AM_CANDIDATE_STALE/)
    start(task+ref)
    const item=call({candidates:[{...result,summary:result.summary+ref}]}).items[0]
    assert.equal(item.status,'revise')
    assert.equal(item.code,'LOCAL_PATH')
    assert.doesNotMatch(JSON.stringify(item),hidden)
    assert.equal(readNotes(a).length,count)
  })
  test(actor+' changing the inherited privacy rule invalidates even a pending preflight',t=>{
    const {a,dir,start,before,send}=pair(t,actor)
    const req={candidates:[result]}
    start(task+ref)
    assert.deepEqual(before(req),{})
    const file=path.join(dir,'projects.local.json')
    const reg=JSON.parse(fs.readFileSync(file))
    reg.admissionDefaults={paths:'block'}
    fs.writeFileSync(file,JSON.stringify(reg))
    assert.ok(send(req).isError)
    start(task+ref)
    assert.match(JSON.stringify(before(req)),/AM_SENSITIVE_INPUT/)
  })
  test(actor+' preserves explicit path blocking and denies sensitive input even alongside a valid candidate',t=>{
    const {dir,a,start,before}=pair(t,actor)
    for(const label of ['不要记录','只读','密钥=EXAMPLE','test@example.invalid','13800000000']){
      start(task+ref+' '+label)
      assert.match(JSON.stringify(before({candidates:[result]})),/AM_(SENSITIVE_INPUT|READ_ONLY|NO_WRITE)/)
    }
    const file=path.join(dir,'projects.local.json')
    const reg=JSON.parse(fs.readFileSync(file))
    reg.projects[a.id].admission={paths:'block'}
    fs.writeFileSync(file,JSON.stringify(reg))
    assert.equal(projects(dir)[0].admission.paths,'block')
    start(task+ref)
    assert.match(JSON.stringify(before({candidates:[result]})),/AM_SENSITIVE_INPUT/)
  })
}
