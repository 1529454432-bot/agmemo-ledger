import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,init,req} from './helpers.mjs'
import {connect} from '../lib/setup.mjs'

const profile={target:'profile',kind:'request',title:'图注形式',summary:'用户要求以后图注统一采用短句并在末尾注明量纲。',source:'图注校对样例',ref:'fig.md'}
const result={target:'progress',kind:'verified',title:'网格热场校验',summary:'对照热场网格，复算得到相对误差小于千分之三。',source:'边界条件对照',ref:'grid.md'}
const rootCause={target:'mistakes',kind:'verified',title:'空白单元格异常',summary:'逐列排查并复现空白单元格导致的除零异常，定位到缺失值分支。',source:'表格回归用例',ref:'cell.md'}

function pair(t,actor){
  const f=fixture(t),{a,run}=f
  for(const c of [profile,result,rootCause])fs.writeFileSync(path.join(a.root,c.ref),c.summary)
  connect(a,actor,{apply:true})
  let round=0,seq=0,prompt,session='sandbox'
  function hook(event,extra={}){
    const base={cwd:a.root,...(actor==='codex'?{session_id:session,turn_id:'r'+round,hook_event_name:event,prompt}:
      {workspacePaths:[a.root],conversationId:session,rootConversationId:session,invocationNum:0,hookEventName:event,lastUserInput:prompt})}
    return JSON.parse(run(actor==='codex'?'hooks':'antigravity',['--project',a.id],JSON.stringify({...base,...extra})))
  }
  function start(text='请检查报告中的图表和误差。',sid='sandbox'){
    session=sid;round++;prompt=text
    return hook(actor==='codex'?'UserPromptSubmit':'PreInvocation')
  }
  const ctx=(args,id)=>actor==='codex'?{tool_name:'mcp__agent_memory__memory_record',tool_input:args,tool_use_id:id}:
    {toolCall:{name:'mcp_agent_memory_alpha_memory_record',args,id}}
  const before=(args,id='attempt')=>hook('PreToolUse',ctx(args,id))
  const after=(args,id,response)=>hook('PostToolUse',{...ctx(args,id),...actor==='codex'?{tool_response:response}:{result:response}})
  function send(args){
    const payload=[...init,req(2,'tools/call',{name:'memory_record',arguments:args})].map(m=>JSON.stringify(m)).join('\n')+'\n'
    return JSON.parse(run('mcp',['--project',a.id,'--client',actor],payload).split('\n').at(-1)).result
  }
  function call(args) {
    const id='call'+(++seq)
    assert.deepEqual(before(args,id),{})
    const r=send(args)
    assert.equal(r.isError,false,JSON.stringify(r))
    after(args,id,r)
    return JSON.parse(r.content[0].text)
  }
  function save(value,candidate) {
    const entry={...value,candidate}
    const p=call(entry)
    assert.equal(p.status,'preview')
    const final=call({...entry,confirm:p.confirm,...p.reviewRequired?{review:'checked'}:{}})
    assert.equal(final.status,'saved')
    return final
  }
  function stop(){
    return hook('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0,
      last_assistant_message:'已检查。',lastAssistantMessage:'已检查。',stop_hook_active:false})
  }
  return {...f,hook,start,before,after,send,call,save,stop}
}


export {pair,profile,result,rootCause}
