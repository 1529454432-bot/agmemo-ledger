import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {pair,profile,result} from './batch-client.mjs'
import {analyze} from '../lib/intent.mjs'
import {readNotes} from '../lib/notes.mjs'
import {databaseFile} from '../lib/store.mjs'
import {cacheAction} from '../lib/recent.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'

const choice=(answer,question='希望把哪种回答语言设为长期个人偏好？',extra={})=>
  '<send_user_message_question_reply>\n'+JSON.stringify([{questionItemId:JSON.stringify(['request_user_input_async','call_abc56789',0]),question,answer,...extra}])+'\n</send_user_message_question_reply>'
const language={target:'profile',kind:'request',title:'默认答复语言',summary:'所有项目中，默认使用中文回复，另有明确要求时遵循当次要求。',
  source:'本人选定的协作偏好与项目记录约定',ref:'practice.md'}
const local={...language,summary:'仅限本项目，默认使用中文回复，另有明确要求时遵循当次要求。'}
const select=(client,answer)=>client.hook('UserPromptSubmit',{prompt:answer})
function setup(t){
  const f=pair(t,'codex')
  fs.writeFileSync(path.join(f.a.root,language.ref),'回答默认使用中文，另有要求时按当次要求处理。')
  return f
}
test('an in-turn choice admits only the selected profile and scope, through normal preview and commit',t=>{
  const f=setup(t)
  f.start()
  const raw=choice('所有项目通用，默认用中文回复')
  const reply=select(f,raw)
  assert.match(JSON.stringify(reply),/默认答复语言/)
  const {items}=f.call({candidates:[language,local,profile,{...language,target:'convention'},
    {...language,summary:language.summary+'可以发送附件。'},{...language,title:'本地化检查'}]})
  assert.deepEqual(items.map(i=>i.status),['ready','scope','scope','scope','scope','scope'])
  f.save(language,items[0].candidate)
  f.stop()
  assert.equal(readNotes(f.a,{kinds:['profile']}).filter(x=>x.body.includes(language.summary)).length,1)
  const data=fs.readFileSync(path.join(path.dirname(databaseFile(f.a)),'turns.sqlite'))
  for(const word of ['call_abc56789',raw,language.summary])assert.equal(data.includes(word),false)
  f.start()
  assert.equal(f.call({candidates:[local]}).items[0].status,'scope')
})
test('same-turn choice cannot escape its declared project or survive a cancellation',t=>{
  const f=setup(t)
  f.start()
  select(f,choice('仅本项目，默认用中文回复'))
  assert.deepEqual(f.call({candidates:[language,local]}).items.map(x=>x.status),['scope','ready'])
  f.stop()
  f.start()
  select(f,choice('所有项目通用，默认用中文回复'))
  select(f,choice('仅本次任务'))
  assert.equal(f.call({candidates:[language]}).items[0].status,'scope')
})
test('quoted questions, task approvals, detached envelopes and unrelated answers grant no preference',t=>{
  const f=setup(t)
  const response=choice('所有项目通用，默认用中文回复')
  for(const input of ['> '+response,choice('所有项目通用','是否默认用中文回复？'),
    choice('所有项目通用，默认用中文回复','确定安装选项吗？'),choice('所有项目通用，默认用中文回复？'),
    choice('所有项目通用，默认用中文回复','长期偏好？',{unrelated:true}),
    choice('所有项目通用，默认用中文回复','长期偏好？',{questionItemId:'fake'}),
    choice('所有项目通用，默认用中文回复并执行其他操作')]){
    f.start()
    select(f,input)
    assert.equal(f.call({candidates:[language]}).items[0].status,'scope')
    f.stop()
  }
  f.start(response)
  assert.equal(f.before({candidates:[language]}).hookSpecificOutput.permissionDecision,'deny')
})
test('the choice in a scope question applies to the corresponding action and no other project-specific note',t=>{
  const f=setup(t)
  f.start()
  const reply=select(f,choice('所有项目通用，需本人处理时提供直达链接','希望在哪些范围使用这项个人偏好？'))
  const text=reply.hookSpecificOutput.additionalContext
  assert.match(text,/需要本人操作时提供直达入口/)
  assert.doesNotMatch(text,/questionItemId|希望在哪些范围|call_abc/)
  assert.equal(f.call({candidates:[language]}).items[0].status,'scope')
})
test('a standalone explicit scope works across clients without broadening unrelated permissions',t=>{
  for(const actor of ['codex','antigravity']){
    const f=pair(t,actor)
    fs.writeFileSync(path.join(f.a.root,language.ref),language.summary)
    f.start('我希望所有项目都默认用中文回复。')
    const {items}=f.call({candidates:[language,profile]})
    assert.deepEqual(items.map(x=>x.status),['ready','scope'])
    f.save(language,items[0].candidate)
  }
})
test('a plan or opt-out remains closed after a preference response',t=>{
  const f=setup(t)
  for(const start of ['请检查表格，不要记录。','请只读检查表格。']){
    f.start(start)
    select(f,choice('所有项目通用，默认用中文回复'))
    assert.equal(f.before({candidates:[language]}).hookSpecificOutput.permissionDecision,'deny')
    f.stop()
  }
})
test('external handling notes in a question do not cancel independent work or grant an extra preference',t=>{
  const f=setup(t)
  f.start()
  const one=choice('所有项目通用，默认用中文回复','想用什么语言作为个人偏好？原始材料不会写入代码库。')
  const two=choice('只用示例数据','使用哪种测试样本？不调用其他账号。',{questionItemId:JSON.stringify(['request_user_input_async','call_samples89',1])})
  const data=[one,two].flatMap(s=>JSON.parse(s.split('\n')[1]))
  const bundle=one.replace(one.split('\n')[1],JSON.stringify(data))
  const guide=select(f,bundle)
  assert.match(JSON.stringify(guide),/默认答复语言/)
  assert.doesNotMatch(JSON.stringify(guide),/原始材料|代码库|测试样本|其他账号/)
  assert.deepEqual(f.call({candidates:[result,language,local]}).items.map(r=>r.status),['ready','ready','scope'])
})
test('an unrelated question notice never grants scope, and a real opt-out or an untrusted message stays blocked',t=>{
  const f=setup(t)
  f.start()
  const text='图例要放在哪里？原文不写入版本库或另发外部服务。'
  select(f,choice('放在页尾',text))
  assert.deepEqual(f.call({candidates:[result,profile]}).items.map(r=>r.status),['ready','scope'])
  f.stop()
  for(const [question,answer,code] of [
    [text,'不要记住本轮内容。','NO_WRITE'],
    [text,'请只读核对。','READ_ONLY'],
    [text,'不调用其他账号。','OPERATION_LIMIT'],
    ['这次不要记录到笔记？','是','NO_WRITE'],
    ['允许归档吗？不要记录，原文不写入代码库。','不归档','NO_WRITE'],
    ['使用哪个样本？不调用任何工具。','随机','OPERATION_LIMIT'],
    ['确定不写入仓库？','同意','NO_WRITE'],
    ['记录方式？原文不写入版本库，禁止保存。','随意','NO_WRITE']
  ])assert.equal(analyze(choice(answer,question)).code,code)
  assert.equal(analyze(choice('放在页尾',text,{questionItemId:'fake'})).code,'NO_WRITE')
  assert.equal(analyze(choice('不要记录。',text).replace('不要记录','\\u4e0d\\u8981\\u8bb0\\u5f55')).code,'NO_WRITE')
  assert.equal(analyze(text).code,'NO_WRITE')
  f.start()
  const optOut=choice('请不要记录。',text)
  const notice=select(f,optOut).hookSpecificOutput.additionalContext
  assert.match(notice,/AM_NO_WRITE.*不要调用 memory_record/)
  assert.doesNotMatch(notice,/图例|questionItemId|candidates/)
  assert.deepEqual(select(f,optOut),{})
  assert.match(JSON.stringify(f.before({candidates:[result]})),/AM_NO_WRITE/)
})
test('a second unrelated question preserves the selection, a changed selection invalidates the old preview',t=>{
  const f=setup(t)
  f.start()
  select(f,choice('所有项目通用，默认用中文回复'))
  select(f,choice('绿色','本页采用哪种颜色？',{questionItemId:JSON.stringify(['request_user_input_async','call_paint123',1])}))
  const item=f.call({candidates:[language]}).items[0]
  assert.equal(item.status,'ready')
  const entry={...language,candidate:item.candidate}
  const preview=f.call(entry)
  select(f,choice('仅本次任务'))
  assert.match(JSON.stringify(f.before({...entry,confirm:preview.confirm})),/UNCONFIRMED_REQUEST|STALE_PREVIEW|TURN_RESTRICTED/)
})
test('an explicit choice can describe a new preference without storing answer text in the turn database',t=>{
  const f=setup(t)
  f.start()
  const entry={...local,title:'图注排版',summary:'仅限本项目，图注统一采用短句并在末尾注明量纲。',ref:profile.ref}
  const raw=choice('仅本项目，偏好「图注排版」图注统一采用短句并在末尾注明量纲。','希望按哪种范围保存图注的个人偏好？')
  const guide=select(f,raw)
  assert.match(JSON.stringify(guide),/图注排版/)
  const items=f.call({candidates:[entry,{...entry,summary:entry.summary.replace('短句','长句')},{...entry,title:'替换标题'}]}).items
  assert.deepEqual(items.map(x=>x.status),['ready','scope','scope'])
  f.save(entry,items[0].candidate)
  const data=fs.readFileSync(path.join(path.dirname(databaseFile(f.a)),'turns.sqlite'))
  for(const word of ['图注排版',raw,entry.summary])assert.equal(data.includes(word),false)
})
test('a same-turn scope draft can proceed after an exact choice, without resubmission or a second human review',t=>{
  const f=setup(t)
  cacheAction(f.a,'mode',{mode:'standard',apply:true})
  f.start()
  const item=f.call({candidates:[language]}).items[0]
  assert.equal(item.status,'scope')
  const reply=select(f,choice('所有项目通用，默认用中文回复'))
  const guide=reply.hookSpecificOutput.additionalContext
  const token=/"candidate":"([a-f0-9]{32})"/.exec(guide)?.[1]
  assert.ok(token)
  assert.doesNotMatch(guide,/重新预检/)
  f.save(language,token)
  f.stop()
  assert.equal(writebackStatus(f.a).pending,0)
})
test('a changed reference or disputed draft cannot be promoted from an earlier scope result',t=>{
  const f=setup(t)
  cacheAction(f.a,'mode',{mode:'standard',apply:true})
  f.start()
  assert.equal(f.call({candidates:[language]}).items[0].status,'scope')
  fs.appendFileSync(path.join(f.a.root,language.ref),'正文已变化。')
  assert.doesNotMatch(JSON.stringify(select(f,choice('所有项目通用，默认用中文回复'))),/candidate|memory_record/)
})
