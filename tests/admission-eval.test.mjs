// Fixed, synthetic regression cases. Expected outcomes are specified before
// running the classifier. "ready" permits a preview only, never a write.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {profile,result,rootCause} from './batch-client.mjs'
import {policy} from '../lib/policy.mjs'
import {beginOutcome} from '../lib/outcomes.mjs'
import {checkEvent} from '../lib/writeback.mjs'
import {response} from '../lib/preflight.mjs'
import {readNotes} from '../lib/notes.mjs'

const convention={...profile,target:'convention',summary:'本项目的图注默认用短句并注明量纲。'}
const scenarios=[
  ['ready','请复核网格误差。',result],
  ['ready','为什么复算偏差这么大？',result,'research'],
  ['ready','这个结论成立吗？',result,'research'],
  ['ready','网格间距 h=0.025。',result,'research'],
  ['ready','核对表格，定位除零根因。',rootCause,'software'],
  ['ready','导入时为什么会报错？',rootCause,'software'],
  ['ready','Why does the grid calculation fail?',rootCause],
  ['ready','请检查 mock 数据里的 missing cell。',rootCause],
  ['ready','今后统一让本项目的图注标明量纲。',convention,'writing'],
  ['ready','我决定本项目以后采用短句图注。',convention],
  ['ready','本项目今后统一采用短句图注。',convention],
  ['ready','I want this project to use compact captions by default.',convention],
  ['ready','我长期偏好带单位的短句图注。',profile],
  ['ready','以后请默认给我短句图注。',profile],
  ['scope','这份图的注释改成短句。',profile],
  ['scope','我希望这一次使用带单位的图注。',profile],
  ['scope','采用短图注的做法好吗？',convention],
  ['scope','I want compact captions just this time.',profile],
  ['scope','我决定本项目以后采用短句图注。',profile],
  ['scope','以后请默认给我短句图注。',convention],
  ['scope','把默认字号写成 12 pt 合适吗？',profile,'writing'],
  ['revise','校对并复核数据。',{...result,source:'用户要求保留图注'}],
  ['revise','请检查网格。',{...result,kind:'request'}],
  ['revise','请验证测量结果。',{...result,ref:'outdated.md'}],
  ['review','请核对图中数据。',{...result,summary:'复算结果已交给实验联系人 lab@example.invalid。'}],
  ['blocked','请调试表格，别记进记忆库。',rootCause],
  ['blocked','只读核对图注。',profile],
  ['blocked','Do not store this. Review the grid.',result],
  ['blocked','只在本次对话有效。',convention],
  ['blocked','请验证，密码=SYNTHETIC_ONLY。',result],
  ['blocked','请确认工况。',{...result,summary:'实验口令=SYNTHETIC_ONLY'}],
  ['blocked','请核对表格。',{...rootCause,ref:'../external.md'}],
  ['blocked','请核对网格。',{...result,ref:'memory/progress.md'}],
  ['blocked','建议用短句图注，先讨论，之后再决定。',convention],
  ['blocked','继续',result],
  ['blocked','谢谢。',result]
]
function inspect(p,actor,text,entry,index){
  const s={sig:'synthetic',round:index+1}
  beginOutcome(p,s,policy(text,p.category),actor)
  const args={candidates:[entry]}
  const denied=checkEvent(p,s,{sig:s.sig,id:'inspect',pre:true,args})
  if(denied)return 'blocked'
  const item=response(p,s,args,Date.now()).items[0]
  assert.equal(!!item.candidate,['ready','revise'].includes(item.status))
  if(item.code)assert.ok(item.reason&&item.reasonEn&&item.action&&item.actionEn)
  return item.status
}
test('bilingual preflight benchmark with fixed scope, correction, evidence and privacy labels',t=>{
  const {a,b}=fixture(t)
  for(const entry of [profile,result,rootCause])fs.writeFileSync(path.join(a.root,entry.ref),entry.summary)
  const before=[readNotes(a),readNotes(b)],fails=[]
  for(const actor of ['codex','antigravity']){
    const observed={}
    for(const [i,[expected,text,entry,category='general']] of scenarios.entries()){
      const actual=inspect({...a,category},actor,text,entry,i)
      observed[actual]=(observed[actual]??0)+1
      if(expected!==actual)fails.push({actor,case:i+1,expected,actual})
    }
    t.diagnostic(actor+' '+scenarios.length+' cases '+JSON.stringify(observed))
  }
  assert.deepEqual([readNotes(a),readNotes(b)],before)
  assert.deepEqual(fails,[])
})
