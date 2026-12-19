import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append,init,req} from './helpers.mjs'
import {manageGlobal,sharedRecall} from '../lib/global-memory.mjs'
import {call} from '../lib/protocol.mjs'
import {schedule,settings,snapshot} from '../lib/organize.mjs'

const samples=[
  ['解释器环境排查','切换 Python 环境后模块导入失败，先核对解释器路径并清理失效缓存，再执行回归测试。'],
  ['数据库恢复检查','数据库迁移时应当先验证备份可恢复，再执行部署脚本并检查数据完整性。'],
  ['文本乱码定位','导出文件编码错误时，先核对字符集和导出程序参数，再重新导出并检查显示。']
]
function configure(p,mode){
  const values={mode,dailyCalls:8}
  settings(p,values,settings(p,values).confirm)
}
function setup(t,mode='session'){
  const f=fixture(t),{a,dir,run}=f
  for(const [i,[title,summary]] of samples.entries()){
    const ref='probe-'+i+'.md'
    fs.writeFileSync(path.join(a.root,ref),summary)
    const result=append(a,{target:'mistakes',kind:'verified',title,summary,source:'合成依据',ref})
    assert.equal(result.status,'saved')
  }
  configure(a,mode)
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const {revision}=manageGlobal(dir,describe)
  manageGlobal(dir,describe,{action:'rescan',revision})
  let n=0
  function offer(actor='codex',prompt='我决定采用第二套图案。'){
    const cwd=a.root
    const event=actor==='codex'?{cwd,session_id:'worker',turn_id:String(++n),hook_event_name:'UserPromptSubmit',prompt}:
      {cwd,workspacePaths:[cwd],conversationId:'peer',lastUserInput:prompt,invocationNum:0,hookEventName:'PreInvocation'}
    return run(actor==='codex'?'hooks':'antigravity',['--project',a.id],JSON.stringify(event))
  }
  function mcp(actor,args){
    const messages=[...init,req(2,'tools/call',{name:'memory_organize',arguments:args})]
    const output=run('mcp',['--project',a.id,'--client',actor],messages.map(x=>JSON.stringify(x)).join('\n')+'\n',a.root)
    const {result}=JSON.parse(output.split('\n').at(-1))
    assert.equal(result.isError,false,result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  return {...f,offer,mcp}
}
function ticketOf(text){
  assert.match(text,/ticket=[a-f0-9-]{36}/)
  return text.match(/ticket=([a-f0-9-]{36})/)[1]
}
const action=async(p,args,actor='codex',link)=>JSON.parse(await call(p,'memory_organize',args,actor,link))
const status=async(p,actor='codex')=>JSON.parse(await call(p,'memory_status',{},actor,(id,view)=>'local/'+view+'/'+id))
function evaluations(batch){
  return JSON.stringify({items:batch.items.map(({id,title})=>{
    const i=samples.findIndex(([label])=>label===title)
    if(i<0)return {id,facts:[1],scores:[1,2,3,4,5],reason:'只描述单次进度。'}
    return {id,facts:[1],kind:'experience',title,summary:samples[i][1],reason:'有复现依据和核对步骤。',scope:i===2?'alpha 专用环境':'出现类似故障时',
      scores:i===1?[25,15,15,14,11]:[25,18,18,12,12]}
  })})
}

for(const actor of ['codex','antigravity'])test(actor+' can assess independently of the local queue and receives per-item decisions and links',async t=>{
  const {a,b,offer,mcp}=setup(t)
  const text=offer(actor),ticket=ticketOf(text)
  assert.match(text,/global_claim/)
  assert.match(text,/globalCancelLink/)
  assert.doesNotMatch(text,/action=claim/)
  await assert.rejects(action(a,{action:'claim',ticket},actor),/未获/)
  const request={action:'global_claim',ticket}
  const batch=mcp(actor,request)
  assert.equal(batch.status,'claimed')
  assert.ok(batch.items.length>=3&&batch.items.length<=8)
  assert.match(batch.instructions,/facts/)
  assert.doesNotMatch(JSON.stringify(batch.items),/probe-\d|合成依据|memory\/mistakes/)
  const submission={action:'global_submit',ticket,token:batch.token,result:evaluations(batch)}
  const result=mcp(actor,submission)
  assert.equal(result.status,'completed')
  const find=state=>result.items.find(r=>r.status===state)
  assert.match(find('auto').globalCancelLink,/\/global#[a-f0-9]{48}/)
  assert.match(find('auto').globalNotice,/已自动收录/)
  assert.match(find('review').globalReviewLink,/\/global#[a-f0-9]{48}/)
  assert.equal(find('blocked').code,'UNSAFE')
  assert.ok(find('blocked').reason)
  assert.match(result.globalDiagnosticsLink,/\/global#[a-f0-9]{48}/)
  assert.doesNotMatch(JSON.stringify(result),/alpha 专用环境/)
  const info=await status(a,actor)
  assert.equal(info.globalAutoCount,1)
  assert.ok(info.globalAssessment.feedback.some(x=>x.code==='UNSAFE'&&x.count===1))
  assert.ok(info.globalAutoAdmissions[0].globalCancelLink.includes(find('auto').id))
  assert.ok(info.globalReviewLink.includes(find('review').id))
  assert.equal(info.pendingGlobalReviews,1)
  const other=await status(b,actor)
  assert.equal(other.globalAutoAdmissions,undefined)
  assert.equal(other.globalReviewLink,undefined)
  assert.deepEqual(sharedRecall(b,{query:'Python 导入失败',mode:'keyword'}),[])
  assert.equal(snapshot(a).used.calls,0)
  assert.equal(info.globalAssessment.queue.usage.calls,1)
  await assert.rejects(action(a,submission,actor))
})

test('a fourth invitation can deliver results without links and later arrivals still get offers',async t=>{
  const {a,offer}=setup(t)
  for(let n=1;n<=3;n++){
    const ticket=ticketOf(offer())
    const {token}=await action(a,{action:'global_claim',ticket})
    assert.equal((await action(a,{action:'global_release',ticket,token})).status,'released')
    await assert.rejects(action(a,{action:'global_claim',ticket}))
    const {queue}=(await status(a)).globalAssessment
    assert.equal(queue.state,'ready')
    assert.equal(queue.usage.calls,n)
  }
  const ticket=ticketOf(offer())
  const batch=await action(a,{action:'global_claim',ticket})
  const result=await action(a,{action:'global_submit',ticket,token:batch.token,result:evaluations(batch)},'codex',()=>{throw Error()})
  assert.equal(result.status,'completed')
  assert.equal((await status(a)).globalAssessment.queue.usage.calls,4)
  assert.match(result.items.find(x=>x.status==='auto').globalLocation,/已收录/)
  assert.match(result.items.find(x=>x.status==='review').globalLocation,/待审核/)
  const [title,summary]=['网络连接排查','网络连接超时时先检查代理配置和防火墙规则，再使用本机诊断工具验证。']
  fs.writeFileSync(path.join(a.root,'network.md'),summary)
  assert.equal(append(a,{target:'mistakes',kind:'verified',title,summary,source:'合成依据',ref:'network.md'}).status,'saved')
  assert.ok((await status(a)).globalAssessment.waiting>0)
  assert.match(offer(),/global_claim/)
})

test('global invitations require opt-in and the same project, actor, turn and exact fields',async t=>{
  const {a,b,offer}=setup(t,'manual')
  schedule(a,'queue')
  const local=offer()
  assert.doesNotMatch(local,/global_claim/)
  await assert.rejects(action(a,{action:'global_claim',ticket:ticketOf(local)}),/未获/)
  configure(a,'session')
  const claim={action:'global_claim',ticket:ticketOf(offer())}
  await assert.rejects(action(a,claim,'antigravity'),/未获/)
  await assert.rejects(action(b,claim),/未获/)
  await assert.rejects(action(a,{...claim,result:'{}'}),/字段/)
  await assert.rejects(action(a,{...claim,action:'global_release'}),/凭证/)
  assert.doesNotMatch(offer('codex','请只读比较这两套图案。'),/global_claim/)
  await assert.rejects(action(a,claim),/未获/)
  const fresh={...claim,ticket:ticketOf(offer())}
  configure(a,'manual')
  await assert.rejects(action(a,fresh),/未启用/)
  assert.equal(snapshot(a).used.calls,0)
})

test('one turn can receive both tasks, and each lease only works in its own queue',async t=>{
  const {a,offer}=setup(t)
  const limits={dailyCalls:1}
  settings(a,limits,settings(a,limits).confirm)
  schedule(a,'queue')
  const text=offer(),ticket=ticketOf(text)
  assert.match(text,/action=claim/)
  assert.match(text,/action=global_claim/)
  const local=await action(a,{action:'claim',ticket})
  const global=await action(a,{action:'global_claim',ticket})
  assert.equal(local.status,'claimed')
  assert.equal(global.status,'claimed')
  await assert.rejects(action(a,{action:'global_release',ticket,token:local.token}))
  const released=await action(a,{action:'global_release',ticket,token:global.token})
  assert.equal(released.status,'released')
  assert.equal((await action(a,{action:'submit',ticket,token:local.token,result:'{"items":[]}'})).status,'completed')
  assert.equal(snapshot(a).used.calls,1)
  assert.equal((await status(a)).globalAssessment.queue.usage.calls,1)
  assert.equal(schedule(a,'deep').status,'budget')
  const next=offer()
  assert.doesNotMatch(next,/action=claim/)
  assert.match(next,/action=global_claim/)
  const nextTicket=ticketOf(next)
  const {token}=await action(a,{action:'global_claim',ticket:nextTicket})
  await action(a,{action:'global_release',ticket:nextTicket,token})
  assert.equal(snapshot(a).used.calls,1)
  assert.equal((await status(a)).globalAssessment.queue.usage.calls,2)
})
