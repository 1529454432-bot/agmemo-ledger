import test from 'node:test'
import assert from 'node:assert/strict'
import {evolutionSignals,evolutionText} from '../lib/preference-signal.mjs'
import {preferenceText} from '../lib/preference-choice.mjs'

test('independent tasks carry a narrow response preference, with confirmation only from a clear correction or confirmation',()=>{
  for(const [text,anchor,family,key,confirmed] of [
    ['请修复列表排序。以后请先给结论。','修复列表排序','build','conclusion',false],
    ['请实现页面搜索。请先给结论。','实现页面搜索','build','conclusion',false],
    ['请核验导出结果。我确认以后先给结论。','核验导出结果','verify','conclusion',true],
    ['请修复列表排序。我确认以后先给结论。','修复列表排序','build','conclusion',true],
    ['请编写产品介绍。以后都先给结论。','编写产品介绍','write','conclusion',false],
    ['请修复列表排序。以后请用中文回答。','修复列表排序','build','language',false],
    ['请排查渲染异常。我再强调一次，以后回复时请先给出结论。','排查渲染异常','diagnose','conclusion',true],
    ['请分析界面布局，纠正一下，今后请用中文回复。','分析界面布局','analyze','language',true],
    ['请整理清单。需要我操作时，请给我直达入口。','整理清单','other','actions',false],
    ['请修复显示异常。以后操作失败时请说明具体原因。','修复显示异常','build','diagnosis',false],
    ['请核对导出结果。每次复核时，先展示候选内容。','核对导出结果','verify','review',false]
  ]){
    assert.deepEqual(evolutionSignals(text),[{key,confirmed,negative:false,anchor,family}],text)
  }
})

test('the anchor strips pleasantries and preference repeats, preserving only normalized independent work',()=>{
  const expected=evolutionSignals('请修复列表排序。请先给结论。')
  assert.equal(expected.length,1)
  for(const text of [
    '麻烦你帮我修复一下列表排序吧。以后请先给结论。谢谢！',
    '以后都先给结论。请帮我修复列表排序。请先给结论。',
    '请你修复列表排序，请先给结论。',
    '请修复 列表排序。请先给结论。'
  ])assert.deepEqual(evolutionSignals(text),expected,text)
  const combined=evolutionSignals('请测试圆角按钮。以后都先给结论。请用中文回复。')
  assert.deepEqual(combined.map(row=>row.key).sort(),['conclusion','language'])
  assert.ok(combined.every(row=>row.family==='verify'&&row.anchor==='测试圆角按钮'))
})

test('examples, quotations, questions, conditional requests, sensitive or privileged work never seed evidence',()=>{
  for(const text of [
    null,{},'', '请先给结论。','我确认以后先给结论。','好的。请先给结论。','请继续。以后请先给结论。',
    '请修复排序。只读。以后都先给结论。','请修复排序。禁止跨项目共享。请先给结论。',
    '请修复排序。这次请先给结论。','请修复排序。我希望仅本项目先给结论。','请修复排序。暂时请用中文回复。',
    '请修复排序。如果可以请先给结论。','请修复排序。要不要先给结论？','请修复排序。以后请先给结论好吗。',
    '请修复排序。以后请先给结论？','请修复排序。你说以后先给结论。','请修复排序。“以后请先给结论”。',
    '请修复排序。示例：以后请先给结论。','请编写回复模板。请先给结论。','请翻译如下内容。请先给结论。',
    '请测试以下语句。以后请用中文回复。','请测试回复时先给结论。','请更新权限。请先给结论。',
    '请修改设置。以后自动调用工具。请先给结论。','请修复排序。我确认以后优先调用子代理。',
    '请修改排序。请发送消息给用户。请先给结论。','请核验转账。请先给结论。',
    '请修改密码。请先给结论。','请整理 /tmp/example/data。请先给结论。',
    '请检查联系号码 123456789。请先给结论。','请修复排序。以后请先给结论。以后不要先给结论。',
    '请修复排序。以后都先给结论。'+'好'.repeat(6000)
  ])assert.deepEqual(evolutionSignals(text),[],String(text).slice(0,150))
})

test('an explicit scope belongs to the user selection path, not inferred sharing',()=>{
  for(const scope of ['本项目','仅本项目','只在本项目','当前项目','此项目','这个项目','所有项目','各个项目','每个项目','同类项目','其他项目','所有工作区','同类任务','全局','跨项目','这项任务','仅本机','本次对话','本次会话','这个会话','本地','global','projectOnly']){
    for(const text of ['请修复列表排序。'+scope+'都请先给结论。','请修复列表排序。以后请先给结论。'+scope+'。','请修改'+scope+'的设置。请先给结论。']){
      assert.deepEqual(evolutionSignals(text),[],text)
    }
  }
})

test('a clear standalone opposite pauses an existing habit without granting new scope',()=>{
  for(const [text,key] of [
    ['以后不要先给结论。','conclusion'],
    ['请不要再用中文回答。','language'],
    ['以后需要我操作时，不要给直达入口。','actions'],
    ['以后操作失败时，不用再说明原因。','diagnosis'],
    ['今后复核时不要先展示候选内容。','review']
  ]){
    const rows=evolutionSignals(text)
    assert.equal(rows.length,1,text)
    assert.equal(rows[0].key,key)
    assert.equal(rows[0].negative,true)
    assert.equal(rows[0].anchor,'')
    assert.equal(rows[0].family,'other')
  }
  for(const text of ['这次不要先给结论。','如果失败就不要先给结论。','难道以后不要先给结论吗？','“以后不要先给结论”','后续如何处理。不要先给结论。'])
    assert.deepEqual(evolutionSignals(text),[],text)
})

test('only supported topics have fixed minimal wording and existing titles',()=>{
  for(const key of ['conclusion','language','actions','diagnosis','review']){
    const value=evolutionText(key)
    assert.equal(value.title,preferenceText(key).title)
    assert.ok(value.body.length>3&&value.body.length<32)
    assert.doesNotMatch(value.body,/授权|执行|依据|预填|影响|保留|范围|上传|再次/u)
  }
  for(const key of ['delegation','release','custom','constructor','__proto__',null])assert.equal(evolutionText(key),undefined)
})
