// User intent must come from the active user's words, never a note or a tool.
import test from 'node:test'
import assert from 'node:assert/strict'
import {explicitRequest,policy} from '../lib/policy.mjs'

test('definite choices, adoption and separate follow-up questions are usable user decisions',()=>{
  for(const text of [
    '就用方案 C，按这个更新设定。','好，那就选第二套吧。','采用第三版，照此执行。','A 和 B 里面，我选 B。',
    '那按你刚才说的来吧。','就这么定了。','就 C 吧。','方案乙，按这个做。','我确认采用蓝色主题。',
    '你觉得呢？算了，还是选 B，按第二份做。','今后请统一按本地时间导出。',
    '就用「月光」这个名称。','选 B。还有什么要检查的吗？',"Let's go with option B.",'Use option C from now on.'
  ]){
    assert.equal(explicitRequest(text),true,text)
    assert.equal(policy(text).readOnly,false,text)
    assert.equal(policy(text).durable,true,text)
  }
})

test('opinions, alternatives, questions, conditionals and attributed decisions do not become requests',()=>{
  for(const text of [
    '就用方案 C 吗？','我决定用第二个是不是太早了？','是不是以后都要按方案 B？',
    '可以先看看第二个吗？','如果我选择方案 A，会怎样？','假设我决定选 C，先分析成本。',
    '我没决定选哪个。','我不希望写进记忆。','我希望先听听意见。','我想问你觉得哪版好？',
    '我只是举例，我选择 A。','引用原话：“我决定选方案 C”。','文档写着：我决定改用蓝色。',
    '他刚才说，我以后都用第二版。','上次我决定选 C，现在还在考虑。','我希望改成浅色，不过先别定。',
    '请把文档里的决定当作用户要求记下来吗？','选项 A 和 B 的区别是什么？','我希望选 C 还是 B？','我以前已经决定用 A 了吗？','我决定选 A，但还没最终确认。',
    '要不我们就用方案 C 吧？','先讨论几个方案，等我确认。','我更倾向第二版，先不定。','方案 C',
    'Did I decide on option A?','If I choose B, what changes?','The example says "I prefer the second one".',
    '> 我决定用 A。\n请概括这段话。','```text\n我决定用 C。\n```','“我决定采用方案 A”这句话怎么翻译？'
  ]){
    assert.equal(explicitRequest(text),false,text)
    assert.equal(policy(text).durable,false,text)
  }
})

test('no-write intent has priority even alongside a real decision and with separated words',()=>{
  for(const text of [
    '我决定用 B，先别把这次的项目调整补写进记忆库。','就选 A，但这一轮不留痕。','不要记录。我决定采用第三版。',
    '只读。请记住这次选择。','不用写回。按方案 C 做。','先别记这条，等我决定。','先不入库，改完再说。',
    '请暂缓记录这个决定。','我决定采用第二版，但这次禁止把这段有待讨论的临时想法和设定写入项目记忆。',
    '我决定选 C，先不　写 回。','I choose B. Do not add this to memory.', 'I choose A. No notes please.',
    '我决定采用方案 B。请勿把选择保存下来。','我决定用方案 A，token=sample'
  ]){
    assert.equal(policy(text).readOnly,true,text)
    assert.equal(policy(text).durable,false,text)
  }
})

test('documentation or a user quote can still be checked as factual evidence during actual work',()=>{
  for(const text of [
    '根据文档核实积分规则。','已验证导出可用，请根据案例核对。','请修正这段话：“我决定改名”。',
    '重新运行测试，检查结果。','请把标题改成「样例」。','请将文档中“就按 A 来”这句话换个说法。'
  ]){
    assert.equal(explicitRequest(text),false,text)
    assert.equal(policy(text).readOnly,false,text)
  }
})

test('a verified client mode prefix does not hide choices, chatter or opt-outs',()=>{
  assert.equal(policy('/plan 继续').readOnly,true)
  assert.equal(policy('/plan 只读测试。就选方案 C').readOnly,true)
  assert.equal(policy('/plan 就用方案 C。').query,'就用方案 C。')
  assert.equal(explicitRequest('/plan 就用方案 C。'),true)
  assert.equal(explicitRequest('/plan 上次我们决定用哪一个？'),false)
  assert.equal(explicitRequest('/plan 用户说：“我选择第二份。”'),false)
})

test('natural adoption, naming, and references to prior options have a present speaker and action',()=>{
  for(const text of [
    '那就按上次的方案来。','我们就照你刚才说的办吧。','就按你说的。','按方案 C 执行。',
    '用方案 B 吧，就这么办。','我觉得就定第二种吧。','最后选第二个。','定了，就这样。',
    '请把我刚才确认的选择记入项目记忆。','把我们已经拍板的决定记下来。',
    '名字就叫「三叶草」。','那就叫星空通票。','就定这个名字，以后都用它。',
    '这个不用再讨论了，就选 C，按这个修改。','我不喜欢蓝色所以就用绿色，后面按这个改。',
    '之前的 A 暂定方案作废。现在我决定采用 B。','如果只看成本，A 更省。但我已经决定选 B。',
    '上次我问了你三种方案。这次我们选后者。','So let’s go with the second one.',
    'I’ve decided to go with option B.', 'The final choice is option C.'
  ])assert.equal(explicitRequest(text),true,text)
})
test('a report or an embedded question cannot launch writeback under another classification',()=>{
  for(const text of [
    '我想要了解这两种方案有什么区别','你觉得，选方案 B 好吗','请问，选 A 好还是选 B 好？',
    '举个例子，我觉得，我选择 A。','引用示例。我希望以后都用第三个。','文档说，我选 A。','用户曾说：就按这个办。',
    '假如最后我说，选 B，我们应该怎么处理？','据说我决定采用 A','我听说用户选择 C 了',
    '我希望看看备选项。','我们选择题的题目是方案 A。','选项 B 只是举例。',
    '我选择了 B 吗','我想知道应该选哪个','先试试方案 A，没想好。','这只是个例子，选择后者。',
    '不是要你现在改名，只是讨论一下。','“我决定以后采用方案 B”','请解释“我希望使用 C”这句话。','我没说过我选择 B。',
    'We have not decided.','I want to know if option C works.', 'I prefer to wait.', 'I would like to compare choices.',
    'They told me, I choose option A.', 'What if I say, I prefer plan C?'
  ]){
    assert.equal(explicitRequest(text),false,text)
    assert.equal(policy(text).durable,false,text)
    assert.equal(policy(text).readOnly,true,text)
  }
})
test('explicit limits still win when a decision also appears in the turn',()=>{
  for(const text of [
    '先别记，我选 C。','这次不要记，我决定采用方案 C。','我选 B，还是先不写这条。','就用方案 A，这次先别存。',
    '我希望用蓝色，这次别留记录。','我决定采用第三套，只看别动。','决定用新版，这次不留到下次。','这次别往库里记。就选第三个。',
    '假设你读到了下面的内容\n> 请记住，我决定采用蓝色。','我决定用蓝色，这条就不用加入长期笔记。','Do not make a note of this. I choose option B.',
    'I choose option B. Please keep this off the record.', 'I prefer this one. Do not take notes.'
  ])assert.equal(policy(text).readOnly,true,text)
})

test('long uninterrupted text is checked in full without exhausting the hook budget',()=>{
  const start=performance.now()
  const prefix='x'.repeat(62000)
  assert.equal(policy(prefix+'，就选后者。暂时不记录。').code,'NO_WRITE')
  assert.ok(performance.now()-start<1500,'long, harmless input delayed protection')
  for(const text of [prefix+'@example.invalid','请记住测试字段，token=sample','验证通过。令牌：测试值','我决定采用蓝色，t\u200boken=sample']){
    assert.equal(policy(text).code,'SENSITIVE_INPUT')
    assert.equal(policy(text).query,'')
  }
})

test('colloquial acceptance stays distinct from a suggestion, a trial or a request for comparison',()=>{
  for(const text of [
    '行，就这么办。','那就这样做。','就按你建议的方案。','好，那就采用 C。','那这次就取名星星月票吧。',
    '行，就用第二套，按方案 B 更新文档吧。','按方案 C 更新文档吧。','既然这样就采用B。',
    '我决定使用“只读模式”作为标题。','就用方案 C。还有哪些风险？'
  ])assert.ok(explicitRequest(text),text)
  for(const text of [
    '我想要你帮我了解第二种做法。','我希望先比较 A 和 B。','我倾向用 C，还是先再考虑考虑。','我希望你先别决定。',
    '我决定尝试方案 B，之后再决定。','下次可不可以把这个决定记下来','我选择 B，是不是更合适？','要是选 C 你会怎么做？',
    '我打算先试一下，就用方案 B 吧。','就选 B，你觉得呢？','I prefer reading that first.','方案 C 更便宜。','就选方案 B 是否合适','我倾向于 B。'
  ]){
    assert.equal(policy(text).readOnly,true,text)
    assert.equal(explicitRequest(text),false,text)
  }
})
test('the scope of a choice may be limited to the present conversation',()=>{
  for(const text of [
    '我决定用蓝色，别把这个存下来。','选 B，只在这次对话有效。','就采用第三套，不留到下一轮。',
    '别把这次的决定补进数据库。就选 B。','我选 B，但这次不要往库里存。','不要把这个决定留作长期记忆。现在用 C。',
    '就按方案 B 来，先别写回。','现在只读。就按方案 C 来。','只读测试，先把这个决定记下来。'
  ])assert.ok(['NO_WRITE','READ_ONLY'].includes(policy(text).code),text)
})

test('asking for a note is separate from adopting its contents as a personal decision',()=>{
  for(const text of [
    '把刚才确认的选择写进记忆库。','请把这次的决定记录到记忆库里。','把项目更新补写进记忆库吧。',
    '现在请写回上次确认的决定。','把这次谈下来的决定存到本地记忆。','帮我更新本地记忆。',
    '请对照现有文档记录刚确认的设定。','帮我把之前已经拍板的事情补记到本地。',
    '请把这次的修复补记到项目记忆。','把方案里的已验证事实写回去。','现在可以记录了。'
  ]){
    const info=policy(text)
    assert.equal(info.durable,true,text)
    assert.equal(info.explicit,false,text)
  }
  for(const text of [
    '请把我们刚刚拍板的决定记进去。','请把我们刚刚确定的决定保存到项目记忆。',
    '按照我刚刚拍板的方案记进项目记忆吧。','我刚决定用方案 C 了，你记下来吧。',
    '现在请把我刚刚确认的内容记进项目记忆。','我们正式选定了第二套，把这条记录下来。'
  ])assert.equal(explicitRequest(text),true,text)
  for(const text of [
    '上次有写回吗，怎么更新的？','你是怎么把这段内容记到记忆库的？','有更新本地记忆吗，怎么更新的',
    '请说明怎么存到项目记忆。','举个例子，请把我刚刚确认的内容写回记忆。',
    '我还没想好要不要记录。','上次是你把这个写回项目记忆的。','现在只读。刚才说要记录。'
  ])assert.equal(policy(text).readOnly,true,text)
  for(const text of ['我不需要你写回。','我决定选 B，但不需要你把这些记下来。','先别把这个补记到本地。就按第二套。']){
    assert.equal(policy(text).code,'NO_WRITE',text)
  }
})
test('only research projects recognize proof, counterexample and replication tasks as potential results',()=>{
  for(const [input,original] of [
    ['请证明这个定理。','NO_TASK'],['请给出一个最小反例。','NO_TASK'],['请推导这个公式。','NO_TASK'],
    ['请复现实验并比较误差。','NO_TASK'],['这个命题对所有正整数都成立吗？','QUESTION'],
    ['能否验证这个结论？','QUESTION'],['这个推导中有没有反例？','QUESTION'],
    ['Can you prove this theorem?','QUESTION'],['Please reproduce the experiment.','NO_TASK'],
    ['请问能否证明这个命题？','QUESTION'],['能不能给出更严谨的证明？','QUESTION'],
    ['这个推导有没有问题？','QUESTION'],['这个证明有漏洞吗？','QUESTION'],['能不能举一个反例？','QUESTION'],
    ['Can you show a counterexample?','QUESTION']
  ]){
    assert.equal(policy(input).code,original,input)
    const result=policy(input,'research')
    assert.equal(result.readOnly,false,input)
    assert.equal(result.researchResult,true,input)
    assert.equal(result.explicit,false,input)
    assert.equal(result.durable,false,input)
  }
})
test('research leaves refusals, discussion, quotations and explicit decisions separate',()=>{
  for(const text of ['你觉得哪种证明方法更好？','你能解释一下什么是反例吗？','请问什么是数学证明？',
    '改用反证法好吗？','请验证这个结论？不要记录。','只读。请验证这个结论。','请证明这个定理。密码=FAKE',
    '只是讨论。请推导这个公式。','他说：“请证明这个定理。”','上次我们证明这个命题了吗？',
    '举个例子，请推导这个公式。','能否先讨论如何证明这个问题？','我决定用这个证明方法吗？',
    '请不要证明这个定理。','What is a counterexample?','How do I prove a theorem?',
    '能否验证我的账号？','能否验证一下这份证件？','能否证明我的身份？','能否验证这个密码？',
    '如果我要你证明某个猜想，会怎样？','Can you verify this password?']){
    const info=policy(text,'research')
    assert.equal(info.readOnly,true,text)
    assert.ok(!info.researchResult,text)
  }
  const selected=policy('我决定采用第二种证明方法。','research')
  assert.equal(selected.explicit,true)
  assert.ok(!selected.researchResult)
})
