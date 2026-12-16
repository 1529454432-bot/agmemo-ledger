import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {fixture,client} from './helpers.mjs'
import {cacheAction,history,recall} from '../lib/recent.mjs'
import {receipt} from '../lib/turns.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {schedule} from '../lib/organize.mjs'
import {databaseFile} from '../lib/store.mjs'

const issue='已复现采样失败，已定位到边界分支的根因。'
function scenario(t,actor='codex',mode='standard'){
  const f=fixture(t),{a,run}=f
  run('cli',['category','research','-p','alpha','--apply'])
  if(mode!=='strict')cacheAction(a,'mode',{mode,apply:true})
  let n=0
  const turn=(prompt,answer,extra={})=>{
    const cx=actor==='codex'
    const id=String(++n)
    const emit=(event,data={})=>JSON.parse(run(cx?'hooks':'antigravity',['--project',a.id],JSON.stringify({
      cwd:a.root,...cx?{hook_event_name:event,session_id:'g',turn_id:id,prompt}:
        {hookEventName:event,conversationId:'g',workspacePaths:[a.root],lastUserInput:prompt,invocationNum:0},...data})))
    const first=emit(cx?'UserPromptSubmit':'PreInvocation',extra)
    const last=repeat=>emit('Stop',cx?{last_assistant_message:answer,stop_hook_active:repeat,...extra}:
      {fullyIdle:true,executionNum:repeat?1:0,continuationActive:repeat,terminationReason:'NO_TOOL_CALL',lastAssistantMessage:answer,...extra})
    if(last(false).decision)last(true)
    return {first,r:receipt(a).outcome}
  }
  return {...f,turn,short:()=>history(a).filter(x=>x.layer==='short')}
}

for(const actor of ['codex','antigravity']){
  test(actor+' never recalls an ended task on a bare continuation, while explicit handoff stays available',t=>{
    const {turn}=scenario(t,actor)
    turn('开始进行光谱采样仿真。','计算中。')
    assert.match(JSON.stringify(turn('继续','所有研究任务已结束。').first),/临时话题仅供回顾/)
    assert.doesNotMatch(JSON.stringify(turn('继续','已结束。').first),/临时话题仅供回顾/)
    assert.match(JSON.stringify(turn('接着上次','按要求回顾。').first),/临时话题仅供回顾/)
  })

  test(actor+' carries only the same task across a five-step investigation and never treats a lead as proof',t=>{
    const {a,b,turn,short}=scenario(t,actor)
    const prompts=['开始进行第一阶段仿真','进入下一步','为什么结果不一致？','换一个参数试试','现在能确定原因了吗？']
    for(const [index,prompt] of prompts.entries()){
      const {r}=turn(prompt,index===4?issue:'正在核查，尚未定位。')
      assert.equal(r.step,index+1,prompt)
      assert.equal(r.continued,index>0)
    }
    const rows=short()
    assert.equal(rows.length,5)
    const last=rows[0]
    assert.equal(last.work.type,'research')
    assert.equal(last.work.step,5)
    assert.equal(last.work.verification,'reported')
    assert.equal(last.work.coverage,'missed')
    assert.match(last.summary,/仿真.*待核实.*疑似漏记/)
    assert.doesNotMatch(JSON.stringify(rows),/为什么结果不一致|已复现采样失败|现在能确定|workspaces|session_id|\.md/)
    assert.equal(recall(a,'继续',{sid:'new',client:actor}),'')
    assert.equal(recall(a,'怎么更换显示参数？',{sid:'new',client:actor}),'')
    assert.match(recall(a,'仿真',{sid:'new',client:actor}),/未经核实/)
    assert.deepEqual(history(b),[])
    assert.equal(turn('什么是调色盘？','色彩工具。').r.step,0)
    turn('继续','接着看。')
    assert.equal(short().length,6)
  })

  test(actor+' keeps tentative and failed work provisional and skips courtesy, secrets, opt-outs and read-only',t=>{
    const {a,turn,short}=scenario(t,actor)
    turn('先别做，我们讨论一下参数配置。','还未采纳。')
    assert.equal(short()[0].state,'pending')
    turn('为什么采样结果不一致？','尝试失败，暂未找到原因。')
    assert.equal(short()[0].work.phase,'failed')
    assert.equal(short()[0].work.verification,'unverified')
    assert.equal(short()[0].work.coverage,'skipped')
    for(const prompt of ['好的，谢谢','谢谢！','不记录本次仿真','只读，讨论采样误差','密码=FAKE_CONTENT']){
      turn(prompt,issue)
    }
    turn('仿真对照实验','口令=FAKE_CONTENT')
    assert.equal(short().length,2)
    assert.doesNotMatch(JSON.stringify(history(a)),/FAKE_CONTENT|疑似漏记/)
  })

  test(actor+' keeps privacy mode strict by default, without creating a temporary topic store',t=>{
    const {a,turn}=scenario(t,actor,'strict')
    turn('为什么采样结果不一致？',issue)
    assert.deepEqual(history(a),[])
    assert.ok(!fs.existsSync(path.join(path.dirname(databaseFile(a)),'recent.sqlite')))
  })
}

test('an unresolved lead is found once after the live session expires and scoped to its original lifetime',async t=>{
  const {a,b,turn}=scenario(t)
  const {send}=await client(t,a)
  const file=path.join(a.root,'memory/mistakes.md')
  const before=fs.readFileSync(file)
  turn('为什么采样结果不一致？',issue)
  const state=await send()
  assert.equal(state.writeback.pending,1)
  assert.equal(state.writeback.recent.length,1)
  const start=state.writeback.recent[0].at
  const later=writebackStatus(a,start+8*86400000)
  assert.equal(later.pending,1)
  assert.equal(later.recent[0].layer,'stage')
  assert.equal(writebackStatus(b).pending,0)
  assert.deepEqual(fs.readFileSync(file),before)
  assert.equal(writebackStatus(a,start+15*86400000).pending,0)
})

test('dismissing a live finding also closes its short and stage copies through expiration',async t=>{
  const {a,turn}=scenario(t)
  const {send,apply}=await client(t,a)
  turn('为什么采样结果不一致？',issue)
  const row=(await send()).writeback.recent[0]
  await apply({op:'writeback',request:JSON.stringify({action:'dismiss',id:row.items[0].id})})
  assert.equal((await send()).writeback.pending,0)
  assert.ok(history(a).every(x=>x.work.coverage==='skipped'))
  assert.equal(writebackStatus(a,row.at+8*86400000).pending,0)
})

test('a locked cache cannot leave a still-pending stage copy behind after dismissing the live item',t=>{
  const saved=process.env.AGENT_MEMORY_CACHE_KEY
  t.after(()=>{
    if(saved===undefined)delete process.env.AGENT_MEMORY_CACHE_KEY
    else process.env.AGENT_MEMORY_CACHE_KEY=saved
  })
  const key=randomBytes(32).toString('base64')
  process.env.AGENT_MEMORY_CACHE_KEY=key
  const {a,turn}=scenario(t,'codex','encrypted')
  const {r}=turn('为什么采样结果不一致？',issue)
  const request={action:'dismiss',id:r.items[0].id}
  const preview=writeback(a,request)
  delete process.env.AGENT_MEMORY_CACHE_KEY
  assert.equal(writebackStatus(a).cacheUnavailable,true)
  assert.throws(()=>writeback(a,request,preview.confirm),/缓存/)
  process.env.AGENT_MEMORY_CACHE_KEY=key
  assert.equal(writebackStatus(a).pending,1)
  assert.equal(writeback(a,request,preview.confirm).status,'saved')
  assert.equal(writebackStatus(a,r.at+8*86400000).pending,0)
})

test('scheduled local checks can find a result missed at stop, without granting authority or revealing text',t=>{
  const {a,b,turn}=scenario(t)
  const before=fs.readFileSync(path.join(a.root,'memory/progress.md'))
  const text='对照实验重复三组，观察到采样误差随网格加密稳定下降。'
  const {r}=turn('开始进行采样仿真。',text)
  assert.equal(r.status,'skipped')
  assert.equal(writebackStatus(a).pending,0)
  const later=Date.now()+7200000
  schedule(a,'tick',later)
  const state=writebackStatus(a,later)
  assert.equal(state.pending,1)
  assert.equal(state.recent.length,1)
  assert.equal(state.recent[0].items[0].reason,'retrospective')
  assert.equal(state.recent[0].items[0].status,'review')
  assert.doesNotMatch(JSON.stringify(state),/采样|网格|实验重复三组/)
  assert.match(history(a,later).find(x=>x.layer==='stage').summary,/对照实验.*待复核/)
  assert.ok(!recall(a,'继续',{sid:'other',client:'codex'},later))
  assert.equal(writebackStatus(b,later).pending,0)
  assert.deepEqual(fs.readFileSync(path.join(a.root,'memory/progress.md')),before)
  cacheAction(a,'clear',{apply:true},later)
  assert.equal(writebackStatus(a,later).pending,0)
})

test('speculation, a failed attempt, opt-out or discussion cannot become a candidate by waiting',t=>{
  const {a,turn}=scenario(t)
  const clue='对照实验重复三组，观察到采样误差稳定下降。'
  turn('请进行采样仿真。','可能在'+clue)
  turn('请进行采样仿真。','对照实验失败，无法确认采样误差趋势。')
  turn('请进行采样仿真。','对照实验没有观察到稳定下降。')
  turn('请进行采样仿真。','故障复测未触发异常。')
  turn('不要记录这次采样仿真。',clue)
  turn('先别做，讨论采样仿真。',clue)
  turn('什么是采样？',clue)
  assert.equal(writebackStatus(a,Date.now()+8*86400000).pending,0)
})

test('an independent result beside a failed attempt can still be suggested for review',t=>{
  const {a,turn}=scenario(t)
  turn('请进行采样仿真。','修正尝试失败。另一次对照实验观察到网格收敛。')
  turn('请复核采样仿真。','暂未找到修复方式，但故障回放三次都触发异常。')
  const state=writebackStatus(a,Date.now()+8*86400000)
  assert.deepEqual(state.recent.flatMap(r=>r.items.map(i=>i.target)).sort(),['mistakes','progress'])
  assert.ok(state.recent.every(r=>r.status==='review'))
})

for(const actor of ['codex','antigravity']){
  test(actor+' keeps useful turns with short inputs, long answers, local references and sample counts',t=>{
    const {a,turn,short}=scenario(t,actor)
    const result='网格对照实验测得偏差降低，趋势稳定。'
    const loc=path.join(a.root,'output','PRIVATE_LOCATION','grid.dat')
    turn('h = 0.025',result)
    turn('先比较两种网格。','记录。'.repeat(6300)+'最后计算收敛误差。')
    turn('下一组用样本量 N=10000000。',result+' 结果见 [图表]('+loc+')。')
    turn('沿网格复算。见 '+loc+'。',result)
    turn('“网格采样”这个表述还要改。',result)
    const rows=short()
    assert.equal(rows.length,5)
    assert.doesNotMatch(JSON.stringify(rows),/PRIVATE_LOCATION|private|grid\.dat|记录。记录。/i)
    assert.match(rows[3].summary,/收敛|误差/)
    assert.ok(!fs.readFileSync(path.join(path.dirname(databaseFile(a)),'recent.sqlite')).includes('PRIVATE_LOCATION'))
  })
}
test('redaction never masks a hard refusal, a credential, or unexplained long digits',async t=>{
  const {beginRecent,endRecent}=await import('../lib/recent.mjs')
  const {a,short}=scenario(t)
  const loc=path.join(a.root,'PRIVATE_LOCATION','plot.dat')
  const base='研究折线误差。'
  for(const [i,text] of [
    '密码=FAKE_CONTENT','不要记录本轮。','只读核对。','账号 12345678','样本量 N=13800000000','12345678',
    '联系 example@test.invalid','用户拒绝授权。','密钥 = FAKE_CONTENT','do not remember this',loc+'?token=FAKE_CONTENT'
  ].entries()){
    const sensitive=base+' '+loc+' '+text
    beginRecent(a,'codex','s','p'+i,sensitive)
    endRecent(a,'codex','s','p'+i,base)
    beginRecent(a,'codex','s','r'+i,base)
    endRecent(a,'codex','s','r'+i,sensitive)
    assert.deepEqual(short(),[],String(i))
  }
  beginRecent(a,'codex','s','end',base)
  endRecent(a,'codex','s','end','安全行。'.repeat(10000)+'密码=FAKE_CONTENT')
  assert.deepEqual(short(),[])
})
