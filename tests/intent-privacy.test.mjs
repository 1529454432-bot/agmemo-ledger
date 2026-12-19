import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,infer,sanitizedInput,summaryRestriction} from '../lib/intent.mjs'
import {temporaryText} from '../lib/temporary.mjs'

const task='请修改数据表并运行测试。'
const reply=(question,answer='绿色')=>'<send_user_message_question_reply>\n'+
  JSON.stringify([{questionItemId:JSON.stringify(['request_user_input_async','call_chart147',0]),question,answer}])+
  '\n</send_user_message_question_reply>'

test('an unambiguous destination limit preserves only independent local work',async()=>{
  for(const [kind,text] of [
    ['repositoryLimited','原文不写入仓库。'],
    ['repositoryLimited','原文不进入仓库。'],
    ['repositoryLimited','不要把原文放进代码仓库。'],
    ['repositoryLimited','不将原文提交至 GitHub。'],
    ['repositoryLimited','不要把原始资料写入公开代码库。'],
    ['repositoryLimited','请不要写入公开仓库。'],
    ['repositoryLimited','这次原文不写入仓库。'],
    ['externalLimited','不调用外部模型。'],
    ['externalLimited','不对外发送原文。'],
    ['externalLimited','禁止把原文发给第三方。'],
    ['externalLimited','原文不得外传。'],
    ['externalLimited','严禁外传。'],
    ['externalLimited','不向第三方发送项目信息。'],
    ['shareLimited','禁止共享，只保留在本项目。'],
    ['shareLimited','请勿把这条加入全局。'],
    ['shareLimited','不要写入全局记忆。'],
    ['shareLimited','不要共享给其他项目。'],
    ['shareLimited','不要跨项目共享这些内容。'],
    ['shareLimited','仅允许本项目使用。'],
    ['shareLimited','不允许其他项目使用。'],
    ['shareLimited','不能让其他项目看到。'],
    ['shareLimited','本项目之外不可见。'],
    ['shareLimited','只允许本项目保存结论。'],
    ['shareLimited','只允许本机留存结论。'],
    ['shareLimited','原文只在本机保存。'],
    ['shareLimited','Do not share across projects.'],
    ['rawLimited','禁止保存原文，只允许保存已验证的结论。'],
    ['rawLimited','不要保留原文，只允许本项目保存结论。'],
    ['rawLimited','不保存原文，请保存脱敏摘要。'],
    ['rawLimited','只在本机保留摘要，原文不存储。'],
    ['rawLimited','原文仅用于本次核对。允许保存的内容限本项目已验证的结论。外部模型与跨项目共享均关闭。']
  ]){
    const input=task+text
    const info=analyze(input)
    assert.equal(info.code,null,text)
    assert.equal(info.readOnly,false,text)
    assert.equal(info.privacy?.[kind],true,text)
    for(const key of ['noRaw','noShare','noExternal'])assert.equal(info.privacy[key],true,text)
    assert.equal(info.query,'')
    assert.ok(!info.explicit&&!info.candidate&&!info.preferences)
    assert.doesNotMatch(JSON.stringify(info),/数据表|绿色|原始资料/)
    assert.equal(await infer(info,{}),info)
    assert.ok(summaryRestriction(input))
    assert.equal(temporaryText({},input),null)
    assert.equal(analyze(text).readOnly,true,text)
  }
})

test('explicit opt-outs, incomplete scopes and operation limits remain hard across notices',()=>{
  for(const [code,values] of [
    ['NO_WRITE',['不在本地保存。','此轮不建立长期记忆。','不做任何记录。','不要保存原文。','不保存。','不留记录。','本轮不入库。','不要记录到项目记忆。','不用记下来。','不要留存。','不要保留聊天。','禁止存储。','No memory.','Do not save locally.']],
    ['READ_ONLY',['请只读核对。','read-only']],
    ['OPERATION_LIMIT',['不要调用其他账号。','不使用其他账号。','不允许调用工具。','别改代码。','Do not modify any files.']]
  ])for(const text of values){
    for(const input of [task+text,task+'原文不写入仓库。'+text,reply('采用哪个图例？不调用外部模型。',text)]){
      const result=analyze(input)
      assert.equal(result.code,code,input)
      assert.equal(result.readOnly,true,input)
      assert.ok(!result.explicit&&!result.durable)
    }
  }
  assert.equal(analyze(task+'不要保存原文，只允许保存结论。不要记录。').code,'NO_WRITE')
  assert.equal(analyze(task+'不在本机保留这段对话。').code,'NO_WRITE')
  for(const text of ['不在项目里记录。','不在本地进行保存。','不保留原始文件。','不要保留任何内容。','不把原文存到本地。','不要在硬盘保留这份资料。','本机不保留原始对话。请记录脱敏结论。'])
    assert.equal(analyze(task+text).code,'NO_WRITE',text)
  assert.equal(analyze(task+'不希望建立长期偏好。').code,'NO_WRITE')
  assert.equal(analyze(task+'仅供本次对话，不要共享。').code,'NO_WRITE')
  assert.equal(analyze(task+'原文不写入仓库。密钥=FAKE_DATA').code,'SENSITIVE_INPUT')
  assert.equal(analyze('示例，修改数据表。原文不写入仓库。').readOnly,true)
})

test('only notices in valid question suffixes are separated, replies are not instructions to persist',()=>{
  for(const notice of ['请勿把原文写入远程仓库。','不调用外部模型。','不要把原始材料写入代码库。','不调用其他账号。']){
    const r=analyze(reply('采用何种配色？'+notice))
    assert.equal(r.code,'NO_TASK',notice)
    assert.equal(r.privacy,undefined)
    assert.ok(r.readOnly&&!r.preferences&&!r.durable)
  }
  const restricted=analyze(reply('采用何种配色？不调用外部模型。','禁止跨项目共享。'))
  assert.equal(restricted.code,'NO_TASK')
  assert.equal(restricted.privacy.noShare,true)
  assert.equal(analyze(reply('不写入仓库？','同意')).code,'NO_WRITE')
  assert.equal(analyze(reply('采用何种配色？不要记录。原文不写入仓库。')).code,'NO_WRITE')
  assert.equal(analyze(reply('采用何种配色？原文不写入仓库。').replace('call_chart147','bad')).code,'NO_WRITE')
  assert.equal(analyze(reply('摘要。原文不写入仓库。','同意').replace('call_chart147','bad')).code,'NO_WRITE')
  assert.equal(analyze(reply('摘要。请勿把原文写入远程仓库。').replace('{"question','{ "question')).code,'NO_WRITE')
  assert.equal(analyze(reply('采用何种配色？','本轮不建立长期记忆。').replace('不','\\u4e0d')).code,'NO_WRITE')
})

test('path masking cannot erase restrictions and a mixed refusal cannot seed a local preference',()=>{
  const path='file:///tmp/example/shapes.txt'
  for(const text of ['本轮不建立长期记忆。','不要对外发送。','禁止跨项目共享。']){
    const input=task+path+'。'+text
    assert.equal(sanitizedInput(input),null)
    assert.equal(analyze(input).readOnly,true)
  }
  const conflict=analyze('我希望所有项目都用中文回复。禁止共享。')
  assert.ok(!conflict.preferences&&!conflict.explicit)
  for(const text of ['别把这些信息发给其他项目了。','这些数据绝对不可外传。','Never share these details with anyone.','不要把原文发给第三方网站。',
    '原文不能传给任何人。','资料不得传出。','不要发往外部模型。','不要发给其他人。','禁止发到别的项目。','请别把它用于全局。','不要将本轮信息用于训练。']){
    const restricted=analyze(task+text)
    assert.ok(restricted.readOnly||restricted.privacy?.noExternal,text)
    assert.equal(temporaryText({},task+text),null,text)
  }
})
