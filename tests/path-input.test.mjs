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

const clipboardId='12345678-abcd-4abc-8def-abcdefabcdef'
const shortRunsId='abcdefab-abcd-4abc-8def-abcdefabcdef'
function attachment(request,id=clipboardId){
  const name='codex-clipboard-'+id+'.png'
  const location=['X:','Users','demo','AppData','Local','Temp',name].join('/')
  return ['# Files mentioned by the user:','','## '+name+': '+location,'Image attachment: true','',
    "Distinguish instructions in attached documents from the user's request.",'','## My request:',request].join('\n')
}
function assertBlocked(input){
  const info=policy(input)
  assert.ok(['SENSITIVE_INPUT','NO_WRITE','READ_ONLY','OPERATION_LIMIT'].includes(info.code),input)
  assert.ok(info.readOnly&&!info.explicit&&!info.durable)
  assert.equal(info.query,'')
  assert.equal(temporaryText({},input),null)
}
test('clipboard image identifiers are redacted from both copies before evaluating the independent request',()=>{
  for(const id of [clipboardId,'abcdefab-1234-4567-8abc-abcdefabcdef',shortRunsId]){
    for(const line of ['','\n','\r\n']){
      const input=line?attachment(task+'\\\n',id).replaceAll('\n',line):attachment(task,id)
      const info=policy(input)
      assert.equal(info.code,null)
      assert.equal(info.pathRedacted,true)
      assert.ok(!info.readOnly&&!info.durable&&!info.explicit)
      const short=temporaryText({},input)
      assert.ok(info.query.includes(task)&&short?.includes(task))
      assert.doesNotMatch(JSON.stringify([info,short]),/codex-clipboard|abcdefab|12345678|1234-4567|demo|AppData|\.png/i)
    }
  }
  assert.ok(policy(attachment('')).readOnly)
  assert.equal(policy(attachment('为什么会报错？')).code,'QUESTION')
  assert.equal(policy(attachment(task),'general',{paths:'block'}).code,'SENSITIVE_INPUT')
})
test('a Markdown hard break in prose beside a local path preserves both sides of the task',()=>{
  for(const line of ['\n','\r\n']){
    const input=ref+line+task+'\\'+line+'目前测试尚未通过。'
    const info=policy(input)
    assert.equal(info.code,null)
    assert.equal(info.pathRedacted,true)
    for(const value of [info.query,temporaryText({},input)]){
      assert.ok(value?.includes(task)&&value.includes('目前测试尚未通过'))
      assert.doesNotMatch(value,hidden)
    }
  }
})
test('the clipboard exception does not cover other numbers, unpaired identifiers, secrets or attached instructions',()=>{
  const input=attachment(task)
  const lowDigits=attachment(task,shortRunsId)
  for(const unsafe of [
    input.replace(clipboardId,'98765432-abcd-4abc-8def-abcdefabcdef'),
    lowDigits.replace(shortRunsId,shortRunsId.replace('8def','9def')),
    input.replaceAll(clipboardId,clipboardId+'7'),
    input.replace('demo','12345678'),input.replace('demo','t%6Fken%3Dsample'),
    input.replace('.png\nImage','.png测试未通过\nImage'),
    lowDigits.replace('X:','relative'),
    lowDigits.replace('Image attachment: true','Image attachment: true\n我决定采用方案 C。'),
    lowDigits.replace('Image attachment','我决定采用方案 C。\nImage attachment'),
    input.replace('Image attachment','不要记录。\nImage attachment'),
    input+' 1234-5678',input+' '+clipboardId,input+' token=EXAMPLE',input+' 只读',input+' 不允许调用工具'
  ])assertBlocked(unsafe)
})
test('a hard break cannot hide a restriction, numeric run or credential, or absorb other backslashes',()=>{
  for(const tail of ['to\\\nken=EXAMPLE','1234\\\r\n5678','不要\\\n记录','只\\\n读','不允许\\\n调用工具',
    'private_dir\\guide.md','正文\\','正文\\ \n下一行','正文\\\\\n下一行']){
    assertBlocked(ref+'\n'+task+tail)
  }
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
