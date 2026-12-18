import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,init,req} from './helpers.mjs'
import {receipt} from '../lib/turns.mjs'
import {connect,projectWriteback} from '../lib/setup.mjs'
import {databaseFile} from '../lib/store.mjs'
import {beginOutcome,closeReview,observeTool} from '../lib/outcomes.mjs'
import {policy,previousInstruction,v10Instruction,instruction,writer} from '../lib/policy.mjs'

const progress={title:'弧线积分数值对照',summary:'对照两组弧线积分的仿真结果，复算得到误差小于千分之一。',target:'progress',kind:'verified',ref:'arc.md',source:'弧线数值记录'}
const fault={...progress,title:'空数组的除法边界',summary:'复现空数组导致的计算失败，定位到分母为零的边界分支。',target:'mistakes',ref:'edge.md',source:'空数组复现记录'}
const another={...progress,title:'导出格式回归',summary:'运行回归测试验证导出后列名与原表一致。',ref:'export.md'}
const overflow={...progress,title:'矩形求积上界',summary:'枚举矩形边界，证实面积上界等于十二。',ref:'box.md'}
const examples=[progress,fault,another,overflow]

test('a Windows Codex Bash event may carry only Node test statistics, never trust isolated output phrases',t=>{
  const {a}=fixture(t)
  const observe=(text,command='node --test example.test.mjs')=>{
    const s={}
    beginOutcome(a,s,policy('请检查构建。'),'codex')
    observeTool(s,'Bash',{command},text)
    closeReview(s,'运行结束。')
    assert.doesNotMatch(JSON.stringify(s),/example\.test|tests 3|fixture/i)
    return s.outcome.items
  }
  const output='✔ fixture (0.3ms)\nℹ tests 3\nℹ suites 0\nℹ pass 3\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 153.9\n'
  assert.equal(observe(output)[0]?.reason,'test')
  assert.equal(observe(output.replaceAll('\n','\r\n'))[0]?.reason,'test')
  const failed=output.replace('pass 3','pass 2').replace('fail 0','fail 1')
  assert.equal(observe(failed)[0]?.reason,'testFailure')
  assert.equal(observe(failed+'\n✖ failing tests:\n\ntest at example.test.mjs')[0]?.reason,'testFailure')
  for(const text of ['all tests passed','ℹ pass 3\nℹ fail 0',output.replace('pass 3','pass 2'),output.replace('tests 3','tests 0'),
    output.replace('pass 3','pass 0').replace('skipped 0','skipped 3'),output+'extra',output+output,'x'.repeat(65536)+output])
    assert.deepEqual(observe(text),[])
  assert.deepEqual(observe(output,'echo node --test example.test.mjs'),[])
  assert.deepEqual(observe(output,'npm test'),[])
  assert.deepEqual(observe(output,'node --test example.test.mjs; echo done'),[])
})

test('upgrade replaces only a complete generated block and configuration stays stable as limits change',t=>{
  const {a}=fixture(t)
  const file=path.join(a.root,'AGENTS.md')
  const block=fn=>['# Team','','<!-- agent-memory:start -->','## AgentMemory','开始时核对项目目标与进度，按需检索已有证据。',
    fn(a).replace(writer(a),'memory_record'),'<!-- agent-memory:end -->','','# Local rules'].join('\r\n')
  fs.writeFileSync(file,block(previousInstruction))
  for(const actor of ['codex','antigravity'])connect(a,actor,{apply:true})
  assert.equal(fs.readFileSync(file,'utf8'),block(instruction))
  const anti=path.join(a.root,'.agents','rules','agent-memory.md')
  const expected=fs.readFileSync(anti,'utf8')
  fs.writeFileSync(file,block(v10Instruction))
  fs.writeFileSync(anti,expected.replace(instruction(a),v10Instruction(a)))
  for(const actor of ['codex','antigravity'])connect(a,actor,{apply:true})
  assert.equal(fs.readFileSync(file,'utf8'),block(instruction))
  assert.equal(fs.readFileSync(anti,'utf8'),expected)
  assert.match(expected,/review="checked"/)
  for(const actor of ['codex','antigravity'])assert.deepEqual(connect({...a,writeback:{maxEntries:2}},actor).changes,[])
  const local=block(previousInstruction).replace('只记一条','自定义')
  fs.writeFileSync(file,local)
  assert.deepEqual(connect(a,'codex',{apply:true}).changes,[])
  assert.equal(fs.readFileSync(file,'utf8'),local)
})

test('a negative clause must not hide an independent cause and a successful regression',t=>{
  const {a}=fixture(t)
  const s={}
  beginOutcome(a,s,policy('请修复边界异常。'),'codex')
  assert.equal(closeReview(s,'完整测试未通过，但已复现了边界错误，已定位到数组分支。独立的导出回归通过。'),true)
  assert.deepEqual(s.outcome.items.map(x=>x.target),['mistakes','progress'])
  for(const answer of ['根因尚未确认。','暂未定位到根因。','无法复现失败。','测试未通过。','尚未成功复现异常。',
    '尝试复现失败，仍未找到原因。','定位根因失败。','没有修复，验证没有通过。','可能是边界问题，计划复现该错误。']){
    const blocked={}
    beginOutcome(a,blocked,policy('请排查边界异常。'),'codex')
    assert.equal(closeReview(blocked,answer),false,answer)
  }
})
test('a verified reproduction counts without a fix, a failed attempt is not a verified cause',t=>{
  const {a,start,submit,stop,save}=exercise(t,'codex',false)
  start('请排查空数组错误。')
  const failed={...fault,summary:'尝试复现失败，仍未定位到空数组错误的原因。'}
  fs.writeFileSync(path.join(a.root,'edge.md'),failed.summary)
  const preview=submit(failed)
  assert.ok(preview.risks.some(r=>r.code==='UNCERTAINTY'))
  assert.equal(submit({...failed,confirm:preview.confirm}).status,'review')
  assert.equal(receipt(a).currentTurn.saves,0)
  stop('')
  const reproduced={...fault,summary:'使用空数组重复测试三次，均触发分母为零的异常。'}
  fs.writeFileSync(path.join(a.root,'edge.md'),reproduced.summary)
  start('为什么处理空数组会异常？')
  save(reproduced)
})

test('a continuation expires after one idle hour, closes on completion and never reuses an explicit decision',t=>{
  const {a}=fixture(t)
  const p={...a,category:'research',writeback:{taskMinutes:60}},now=Date.now()
  const begin=(s,q,at)=>beginOutcome(p,s,policy(q,p.category),'codex',at)
  const s={}
  begin(s,'请进行数值实验。',now)
  assert.equal(begin(s,'换一个参数再试。',now+3500000),true)
  assert.equal(begin(s,'继续',now+7100000),false)
  begin(s,'我决定采用第二版。',now)
  assert.equal(begin(s,'继续',now+1),false)
  assert.equal(s.explicit,false)
  begin(s,'请进行数值实验。',now)
  closeReview(s,'所有研究任务已结束。')
  assert.equal(begin(s,'进入下一步',now+1),false)
})

function exercise(t,client='codex',research=true){
  const f=fixture(t),{a,b,run}=f
  for(const p of [a,b]){
    if(research)run('cli',['category','research','--apply','-p',p.id])
    for(const item of examples)fs.writeFileSync(path.join(p.root,item.ref),item.summary)
  }
  let turn=0,callId=0,text='',session='case',p=a
  const agent=()=>client==='antigravity'
  const hook=(cx,ag,data={})=>{
    const common=agent()?{hookEventName:ag,cwd:p.root,workspacePaths:[p.root],lastUserInput:text,conversationId:session,invocationNum:0}:
      {hook_event_name:cx,cwd:p.root,session_id:session,turn_id:String(turn),prompt:text}
    return JSON.parse(run(agent()?'antigravity':'hooks',['--project',p.id],JSON.stringify({...common,...data}),p.root))
  }
  const start=(input,extra={})=>{turn++;text=input;return hook('UserPromptSubmit','PreInvocation',extra)}
  const stop=(answer='',extra={})=>hook('Stop','Stop',agent()?{terminationReason:'NO_TOOL_CALL',fullyIdle:true,
    continuationActive:false,executionNum:0,...extra}:{last_assistant_message:answer,stop_hook_active:false,...extra})
  const tool=args=>agent()?{toolCall:{name:'mcp_agent_memory_'+p.id+'_memory_record',args,id:String(callId)}}:
    {tool_name:'mcp__agent_memory__memory_record',tool_input:args,tool_use_id:String(callId)}
  const pre=args=>{callId++;return hook('PreToolUse','PreToolUse',tool(args))}
  const post=(args,result)=>hook('PostToolUse','PostToolUse',{...tool(args),...agent()?{result}:{tool_response:result}})
  const submit=args=>{
    assert.deepEqual(pre(args),{})
    const input=[...init,req(2,'tools/call',{name:'memory_record',arguments:args})].map(r=>JSON.stringify(r)).join('\n')+'\n'
    const res=JSON.parse(run('mcp',['--client',client,'--project',p.id],input,p.root).split('\n').at(-1)).result
    assert.equal(res.isError,false)
    post(args,res)
    return JSON.parse(res.content[0].text)
  }
  const save=args=>{
    const preview=submit(args)
    assert.equal(preview.status,'preview')
    assert.equal(submit({...args,confirm:preview.confirm}).status,'saved')
  }
  const signal=(exit=0)=>hook('PostToolUse','PostToolUse',agent()?
    {toolCall:{name:'run_command',args:{CommandLine:'node --test private-fixture.test.mjs'}},result:{exitCode:exit}}:
    {tool_name:'exec_command',tool_input:{cmd:'node --test private-fixture.test.mjs'},tool_response:{exit_code:exit}})
  return {...f,start,stop,pre,post,save,submit,hook,signal,report:()=>receipt(p).outcome,
    switchTo:(project,actor,sid)=>{p=project;client=actor;session=sid}}
}

for(const actor of ['codex','antigravity']){
  test(actor+' can flag a concrete result at stop even without test hooks, but never reopens a denied call',t=>{
    const {start,stop,pre,report}=exercise(t,actor,false)
    const end=answer=>stop(answer,actor==='antigravity'?{lastAssistantMessage:answer}:{})
    const result='已复现空数组触发异常，已定位到分母为零的根因。'
    for(const unresolved of ['假设已经定位到根因。','这个说法没有依据。','预计测试通过。','尚未复现异常。']){
      start('这个边界对吗？')
      assert.deepEqual(end(unresolved),{})
      assert.equal(report().status,'skipped')
    }
    start('这个边界对吗？')
    assert.deepEqual(end(result),{})
    assert.equal(report().items[0]?.status,'review')
    assert.equal(report().items[0].target,'mistakes')
    start('这个边界对吗？')
    assert.match(JSON.stringify(pre({...fault,target:'decisions'})),/AM_QUESTION/)
    assert.deepEqual(end(result),{})
    assert.equal(report().status,'blocked')
    start('不要记录这个边界。')
    assert.deepEqual(end(result),{})
    assert.equal(report().status,'blocked')
  })
  test(actor+' can reassess a soft question after an independent project test, without adopting a proposal',t=>{
    const {start,save,pre,stop,signal,report}=exercise(t,actor,false)
    for(const q of ['这个边界对吗？','这一组边界数据。']){
      start(q)
      signal(0)
      const result=report()
      assert.notEqual(result.status,'blocked')
      save(q.startsWith('这个')?another:progress)
      stop('测试通过。')
      assert.equal(report().status,'saved')
    }
    start('你觉得选哪一种？')
    signal(0)
    assert.deepEqual(pre(fault),{})
    stop('')
    start('你觉得选哪一种？')
    signal(0)
    assert.match(JSON.stringify(pre({...fault,target:'decisions',kind:'request'})),/deny/)
    stop('')
    for(const q of ['我还在考虑这套方案。','只读，核对边界值。','不要记录。']){
      start(q)
      signal(0)
      assert.match(JSON.stringify(pre(fault)),/deny/)
      stop('')
    }
  })
  test(actor+' rechecks a continued research task against new evidence and clears it on a topic change',t=>{
    const {a,start,stop,save,report,pre}=exercise(t,actor)
    start('请开始下一组弧线积分仿真。')
    stop('分组中。')
    start('继续')
    save(progress)
    assert.equal(report().continued,true)
    assert.equal(receipt(a).currentTurn.saves,1)
    stop('已完成。')
    start('进入下一步')
    save(fault)
    stop('已定位。')
    start('什么是对偶空间？')
    assert.deepEqual(stop('定义如下。'),{})
    assert.equal(report().status,'skipped')
    start('继续')
    assert.match(JSON.stringify(pre(another)),/AM_NO_TASK/)
  })
  test(actor+' defers a diagnostic question but never promotes a user preference or hearsay',t=>{
    const {start,save,pre,stop,report}=exercise(t,actor,false)
    start('为什么导出空数组时报错？')
    save(fault)
    assert.equal(report().status,'saved')
    stop()
    for(const q of ['为什么会出错？','继续，但不要记录。','只读，为什么会出错？','只讨论一下，哪种方案好？']){
      start(q)
      const out=pre(q.includes('为什么会出错？')&&q.startsWith('为什么')?{...fault,kind:'request'}:fault)
      assert.match(JSON.stringify(out),/deny/)
      assert.deepEqual(stop('发现空数组失败，已经定位到分母。'),{})
    }
  })
  test(actor+' saves four legacy entries without a cap and can still flag a missed failure',t=>{
    const {start,save,report,stop}=exercise(t,actor)
    start('请进行实验并复核各组结果。')
    for(const item of [progress,another,overflow,{...fault,target:'progress'}])save(item)
    assert.equal(report().items.filter(i=>i.status==='saved').length,4)
    const answer='已复现空数组触发异常，已定位到分母为零的根因。'
    assert.equal(stop(answer,actor==='antigravity'?{lastAssistantMessage:answer}:{}).decision,actor==='codex'?'block':'continue')
    assert.equal(report().items.at(-1).status,'missed')
  })
  test(actor+' honors an explicit three-entry limit even when it was the old default',t=>{
    const {a,start,save,pre,report,stop}=exercise(t,actor)
    const values={maxEntries:3,taskMinutes:90}
    projectWriteback(a,values,projectWriteback(a,values).confirm)
    start('请进行实验并复核各组结果。')
    for(const row of [progress,fault,another])save(row)
    assert.deepEqual(report().items.map(x=>x.status),['saved','saved','saved'])
    assert.equal(receipt(a).currentTurn.saves,3)
    assert.match(JSON.stringify(pre(overflow)),/AM_TURN_LIMIT/)
    assert.equal(report().items.filter(x=>x.status==='review').length,1)
    assert.deepEqual(stop('测试通过。'),{})
    assert.ok(!fs.readFileSync(path.join(a.root,'memory/progress.md'),'utf8').includes(overflow.title))
  })
  test(actor+' observes test outcomes independently, but does not record commands or treat a failed test as a verified cause',t=>{
    const {a,start,signal,stop,report}=exercise(t,actor,false)
    start('请修复导出功能。')
    signal(1)
    assert.deepEqual(stop('任务失败，尚无原因。'),{})
    assert.equal(report().status,'review')
    start('请核对文件。')
    signal()
    assert.equal(stop('工作完成。').decision,actor==='codex'?'block':'continue')
    assert.deepEqual(stop('工作完成。'),{})
    assert.equal(report().status,'missed')
    const file=path.join(path.dirname(databaseFile(a)),'turns.sqlite')
    for(const word of ['private-fixture','请核对文件','工作完成','任务失败'])assert.ok(!fs.readFileSync(file).includes(word))
  })
  test(actor+' no automatic retry after permission denial, interrupt, missing result or explicit opt-out',t=>{
    const {start,signal,stop,pre,post,report}=exercise(t,actor,false)
    start('请修复导出。')
    assert.deepEqual(pre(fault),{})
    post(fault,{isError:true,content:[{text:'permission denied by user'}]})
    assert.match(JSON.stringify(pre(another)),/deny/)
    assert.deepEqual(stop('已修复并测试通过。'),{})
    assert.equal(report().status,'blocked')
    start('请核对导出。')
    assert.deepEqual(pre(fault),{})
    assert.deepEqual(stop('已修复并测试通过。'),{})
    assert.equal(report().status,'unknown')
    start('请只读核对，禁止记录。')
    signal()
    assert.deepEqual(stop('已修复并测试通过。'),{})
    assert.equal(report().status,'blocked')
    assert.equal(report().items.length,0)
  })
}
test('Codex asks once for a separately verified failure even after saving progress',t=>{
  const {start,save,stop,report}=exercise(t)
  start('请进行数值仿真。')
  save(progress)
  const answer='复算已完成，还复现了空数组失败，定位到具体根因。'
  assert.equal(stop(answer).decision,'block')
  assert.equal(report().status,'missed')
  save(fault)
  assert.deepEqual(stop(answer,{stop_hook_active:true}),{})
  assert.equal(report().status,'saved')
  assert.deepEqual(report().items.map(x=>x.target),['progress','mistakes'])
})
test('a turn can never borrow continuation, authorization or prior user choices from another binding',t=>{
  const {a,b,switchTo,start,stop,pre}=exercise(t)
  start('请推导一个递推关系。')
  stop('尚在核对。')
  for(const [project,actor,sid] of [[b,'codex','case'],[a,'codex','other'],[a,'antigravity','codex:case']]){
    switchTo(project,actor,sid)
    start('继续')
    assert.match(JSON.stringify(pre(progress)),/AM_NO_TASK/)
  }
  switchTo(a,'codex','case')
  start('继续')
  assert.match(JSON.stringify(pre({...progress,kind:'request'})),/deny/)
})
test('a host error without Stop cannot be mistaken for a decision to skip',t=>{
  const {start,report,stop}=exercise(t)
  start('为什么边界值异常？')
  assert.equal(report().status,'unknown')
  assert.equal(report().closed,false)
  stop('暂无新发现。')
  assert.equal(report().status,'skipped')
})

test('legacy Codex hooks with no tool callbacks report unknown, avoiding a spurious second write',t=>{
  const {a,start,stop,report}=exercise(t)
  connect(a,'codex',{apply:true})
  const file=path.join(a.root,'.codex/hooks.json'),cfg=JSON.parse(fs.readFileSync(file))
  for(const k of ['PreToolUse','PostToolUse','Interrupt'])delete cfg.hooks[k]
  fs.writeFileSync(file,JSON.stringify(cfg))
  start('请修复导出。')
  assert.deepEqual(stop('已修复并测试通过。'),{})
  assert.equal(report().status,'unknown')
})

test('generated hooks observe only selected tool outcomes and upgrade unmodified earlier templates',t=>{
  const {a}=fixture(t)
  for(const actor of ['codex','antigravity']){
    connect(a,actor,{apply:true})
    const cx=actor==='codex'
    const file=path.join(a.root,cx?'.codex/hooks.json':'.agents/hooks.json')
    const read=()=>JSON.parse(fs.readFileSync(file))
    const cfg=read(),h=cfg[cx?'hooks':'agent-memory']
    const name=cx?'exec_command':'run_command'
    assert.ok(h.PostToolUse.some(entry=>new RegExp(entry.matcher).test(name)))
    assert.ok(!h.PreToolUse.some(entry=>new RegExp(entry.matcher).test(name)))
    const previous=h.PostToolUse.filter(entry=>entry.matcher.includes('memory_record')||entry.matcher==='call_mcp_tool')
    h.PostToolUse=previous
    fs.writeFileSync(file,JSON.stringify(cfg))
    assert.ok(connect(a,actor).changes.some(e=>e.file.endsWith('hooks.json')))
    assert.deepEqual(read(),cfg)
    connect(a,actor,{apply:true})
    assert.ok(read()[cx?'hooks':'agent-memory'].PostToolUse.some(entry=>new RegExp(entry.matcher).test(name)))
    h.PostToolUse[0].hooks[0].enabled=false
    fs.writeFileSync(file,JSON.stringify(cfg))
    assert.throws(()=>connect(a,actor,{apply:true}))
    assert.deepEqual(read(),cfg)
  }
})

test('configured hosts need a live matching preflight even if an approval callback disappears',t=>{
  for(const actor of ['codex','antigravity']){
    const {a,run,start,pre,post,stop}=exercise(t,actor,false)
    connect(a,actor,{apply:true})
    const send=args=>{
      const input=[...init,req(2,'tools/call',{name:'memory_record',arguments:args})].map(r=>JSON.stringify(r)).join('\n')+'\n'
      return JSON.parse(run('mcp',['--project',a.id,'--client',actor],input,a.root).split('\n').at(-1)).result
    }
    start('只读，不要保存。')
    assert.equal(send(progress).isError,true)
    stop()
    start('请复核报表。')
    assert.deepEqual(pre(progress),{})
    assert.equal(send(fault).isError,true)
    const plan=send(progress)
    assert.equal(plan.isError,false)
    assert.equal(send(progress).isError,true)
    post(progress,plan)
    const confirmed={...progress,confirm:JSON.parse(plan.content[0].text).confirm}
    assert.deepEqual(pre(confirmed),{})
    stop()
    assert.equal(send(confirmed).isError,true)
    assert.ok(!fs.readFileSync(path.join(a.root,'memory/progress.md'),'utf8').includes(progress.summary))
  }
})

for(const actor of ['codex','antigravity']){
  test(actor+' lets a new verified result reach evidence checks before a soft no-task veto',t=>{
    const {start,save,stop,pre,report}=exercise(t,actor)
    start('接下去沿弧线多跑两组。')
    save(progress)
    assert.equal(report().items[0].status,'saved')
    stop('数值吻合。')
    start('让步幅减半再来一遍。')
    assert.match(JSON.stringify(pre({...progress,ref:'missing.md'})),/AM_INVALID_REFERENCE/)
    assert.match(JSON.stringify(pre(another)),/AM_TURN_RESTRICTED/)
    stop('不再写回。')
    start('另跑一轮。')
    assert.match(JSON.stringify(pre({...progress,target:'decisions',kind:'request'})),/AM_UNCONFIRMED_REQUEST|AM_NO_TASK/)
  })
  test(actor+' retains safe context on a soft refusal, but never nominates it or retries',async t=>{
    const {cacheAction,history,cachedReports,standardTopics}=await import('../lib/recent.mjs')
    const {a,start,stop,pre,report}=exercise(t,actor,false)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    start('你觉得弧线积分哪种方法更好？')
    assert.match(JSON.stringify(pre({...progress,target:'decisions'})),/AM_QUESTION/)
    const answer='对照实验观察到积分误差降低。'
    assert.deepEqual(stop(answer,actor==='antigravity'?{lastAssistantMessage:answer}:{}),{})
    assert.equal(report().status,'blocked')
    const later=Date.now()+7200000,rows=history(a,later)
    assert.equal(rows.filter(x=>x.layer==='short').length,1)
    assert.match(rows[0].summary,/弧线.*写回受限/)
    assert.deepEqual(standardTopics(a,later),[])
    assert.deepEqual(cachedReports(a,later),[])
  })
}

for(const actor of ['codex','antigravity']){
  test(actor+' accepts an independently checked result after a question or an unclassified task, without borrowing authority',t=>{
    const {a,start,stop,submit,pre,report}=exercise(t,actor,false)
    connect(a,actor,{apply:true})
    for(const [prompt,original,code] of [['两次积分相差多少？',progress,'QUESTION'],['沿另一条曲线再来一遍。',another,'NO_TASK']]){
      start(prompt)
      const entry={...original,summary:original.summary+'其他边界尚未检验。'}
      const plan=submit(entry)
      assert.ok(plan.risks.some(r=>r.code===code))
      assert.ok(plan.risks.some(r=>r.code==='UNCERTAINTY'))
      assert.equal(submit({...entry,confirm:plan.confirm,review:'checked'}).status,'saved')
      stop()
      assert.equal(report().status,'saved')
      assert.ok(report().items[0].risks.includes('UNCERTAINTY'))
    }
    start('你觉得哪种方案好？')
    assert.match(JSON.stringify(pre({...fault,kind:'request',target:'decisions'})),/deny/)
    stop()
    start('只读，不记录这个问题。')
    assert.match(JSON.stringify(pre(fault)),/deny/)
  })
  test(actor+' unanswered risk stays reviewable, cannot retry a confirm or publish without a current admission',t=>{
    const {a,start,stop,submit,pre,report}=exercise(t,actor,false)
    connect(a,actor,{apply:true})
    const entry={...fault,summary:'复核结果有待确认，输入长度可能与分支有关。'}
    start('请排查导出故障。')
    const plan=submit(entry)
    const result=submit({...entry,confirm:plan.confirm})
    assert.equal(result.status,'review')
    assert.equal(receipt(a).currentTurn.saves,0)
    assert.equal(receipt(a).currentTurn.rejected,0)
    assert.equal(receipt(a).currentTurn.unreported,0)
    assert.equal(report().items[0].reason,'evidence')
    assert.match(JSON.stringify(pre({...entry,confirm:plan.confirm,review:'checked'})),/deny/)
    stop()
    assert.ok(!fs.readFileSync(path.join(a.root,'memory/mistakes.md'),'utf8').includes(entry.title))
  })
}

for(const actor of ['codex','antigravity']){
  test(actor+' preserves scoped claims and rejects changed fields across both configured hook calls',t=>{
    const {a,start,submit,pre,stop,report}=exercise(t,actor)
    connect(a,actor,{apply:true})
    const args={...progress,claims:[
      {kind:'limitation',text:'只覆盖半径为四的圆弧。'},
      {kind:'hypothesis',text:'可能受采样间隔影响。',verify:'减半采样间隔后重复计算。'}
    ]}
    start('请进行新一组弧线积分的仿真。')
    const plan=submit(args)
    assert.equal(plan.status,'preview')
    assert.match(plan.section,/【局限性】/)
    const changed={...args,claims:args.claims.slice(1),confirm:plan.confirm}
    assert.match(JSON.stringify(pre(changed)),/STALE_PREVIEW/)
    stop('')
    assert.equal(receipt(a).currentTurn.saves,0)
    start('开始下一阶段的弧线积分仿真。')
    const entry={...another,claims:[{kind:'open',text:'表格能否兼容移动端导出？'}]}
    const fresh=submit(entry)
    assert.equal(submit({...entry,confirm:fresh.confirm}).status,'saved')
    stop('')
    assert.equal(report().status,'saved')
  })
}
