import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {get,ledger} from '../lib/ledger.mjs'
import {readNotes,localMark} from '../lib/notes.mjs'
import {admin} from '../lib/organizer-admin.mjs'
import {schedule,claim,settings} from '../lib/organize.mjs'
import {submit} from '../lib/review.mjs'
import {beginRecent,endRecent,cacheAction} from '../lib/recent.mjs'
import {prioritize} from '../lib/aging.mjs'

const day=86400000,at=Date.parse('2026-10-10')
const note=(id,days,extra={})=>({id,kind:'progress',flags:['verified'],title:'阶段记录',date:new Date(at-days*day).toISOString().slice(0,10),...extra})
const edge=(src,dst,relation='supersedes')=>({src,dst,relation})
function rank({nodes=[note('old',180),note('new',3)],edges=[],checks={},drafts=[],report}={}){
  const status={history:{items:nodes.map(({id})=>({id}))},drafts,report}
  const verified=Object.fromEntries(nodes.map(({id})=>[id,{checked:at,current:'local',concerns:[],...checks[id]}]))
  return prioritize(status,{nodes,edges},verified,at)
}
const item=(s,id='old')=>s.aging.find(x=>x.id===id)

test('aging score ranks checks, uses explicit review time and never infers replacement from age',()=>{
  const s=rank({checks:{new:{concerns:['changed']}}})
  assert.equal(s.history.items[0].id,'new')
  assert.equal(s.aging[0].id,'new')
  assert.equal(item(s,'new').action,'review')
  assert.notEqual(item(s).action,'archive')
  const reviewed=rank({checks:{old:{reviewed:at-day}}})
  assert.ok(item(reviewed).score<item(s).score)
  assert.equal(item(reviewed).action,'keep')
  assert.equal(item(rank({nodes:[note('old',-7)]})).score,0)
})
test('archive advice needs a high score plus an explicit, newer, checked replacement and no unresolved cautions',()=>{
  const edges=[edge('new','old')]
  assert.equal(item(rank({edges})).action,'archive')
  for(const override of [
    {nodes:[note('old',4),note('new',2)]},
    {nodes:[note('old',97),note('new',2)]},
    {nodes:[note('old',150),note('new',160)]},
    {nodes:[note('old',150),note('new',2,{obsolete:true})]},
    {nodes:[note('old',150),note('new',2,{flags:['hypothesis']})]},
    {nodes:[note('old',150,{flags:['open']}),note('new',2)]},
    {nodes:[note('old',150,{kind:'decisions'}),note('new',2,{kind:'decisions'})]},
    {checks:{old:{checked:0}}},
    {checks:{new:{checked:at-day-1}}},
    {checks:{old:{current:null,concerns:['unavailable']}}},
    {checks:{new:{concerns:['changed']}}},
    {edges:[...edges,edge('new','old','contradicts')]},
    {edges:[edge('foreign','old')]},
    {edges:[...edges,edge('old','new')]},
    {edges:[...edges,edge('new','old','depends')]},
    {drafts:[{type:'conflict',sources:['new','old']}]},
    {report:{sources:['old'],at:at-day}}
  ])assert.notEqual(item(rank({edges,...override})).action,'archive')
})
test('use and historical importance protect stable entries, prioritize disputed ones and never exceed 100',()=>{
  const stable=rank(),used=rank({edges:[edge('new','old','depends')]})
  assert.ok(item(stable).score>item(used).score)
  const historical=rank({nodes:[note('old',180,{kind:'mistakes'})]})
  assert.ok(item(historical).score<item(stable).score)
  const checks={old:{concerns:['changed']}}
  assert.ok(item(rank({checks,edges:[edge('new','old','depends')]})).score>item(rank({checks})).score)
  const many=rank({checks,edges:[edge('new','old','depends'),edge('new','old'),edge('new','old','contradicts')]})
  assert.equal(item(many).score,100)
  for(const s of [stable,used,historical,many])for(const r of s.aging){
    assert.equal(r.score,Math.min(100,Math.max(0,r.factors.reduce((n,x)=>n+x.points,0))))
    assert.ok(r.advice&&r.factors.every(x=>x.reason))
  }
})
test('review order uses the strongest source or a live nomination deadline, without altering evidence or extending its life',()=>{
  const proposal=(id,source,expires)=>({id,type:expires?'promote':'link',sources:[source],evidence:[{id:source,expires}]})
  const drafts=[proposal('later','topic1',at+5*day),proposal('stable','new'),proposal('soon','topic2',at+day/2),proposal('changed','old')]
  const before=structuredClone(drafts)
  const s=rank({drafts,checks:{old:{concerns:['changed']}}})
  assert.deepEqual(drafts,before)
  assert.equal(s.drafts[0].id,'soon')
  assert.ok(s.drafts.findIndex(x=>x.id==='changed')<s.drafts.findIndex(x=>x.id==='stable'))
  assert.equal(s.drafts[0].evidence[0].expires,at+day/2)
  assert.doesNotMatch(JSON.stringify(s.aging),/topic1|topic2/)
})
test('topic nomination priority is transient, respects consent and disappears when the cache is cleared',t=>{
  const {a}=fixture(t)
  cacheAction(a,'mode',{mode:'standard',shortDays:1,apply:true})
  beginRecent(a,'codex','again','1','能否比较天文馆和图书馆两种场地方案？')
  endRecent(a,'codex','again','1','图书馆靠近校园，天文馆靠近车站。')
  const status=()=>admin(a,{action:'status'})
  assert.doesNotMatch(JSON.stringify(status()),/天文馆/)
  const prefs={includeTopics:true,dailyCalls:6}
  settings(a,prefs,settings(a,prefs).confirm)
  schedule(a,'deep')
  let work=claim(a,'codex')
  if(work.entries[0].kind!=='topic'){
    submit(a,'codex',work.token,{items:[]})
    work=claim(a,'codex')
  }
  const {id,expires}=work.entries[0]
  submit(a,'codex',work.token,{items:[{type:'promote',sources:[id]}]})
  const [draft]=status().drafts
  assert.equal(draft.priority.score,75)
  assert.equal(draft.evidence[0].expires,expires)
  assert.doesNotMatch(JSON.stringify(ledger(a,db=>get(db,'queue'))),/天文馆|priority|aging/)
  cacheAction(a,'clear',{apply:true})
  assert.deepEqual(status().drafts,[])
})
test('organizer rechecks local links on every status, protects isolated entries, and never modifies the queue or notes on scoring',t=>{
  const {a,b}=fixture(t)
  const file=path.join(a.root,'memory','progress.md')
  fs.writeFileSync(file,'# Progress\n\n## 2000-01-01 · 初版\n\n【已验证】初版。\n来源见[依据](../README.md)。\n\n'+
    '## '+new Date().toISOString().slice(0,10)+' · 后续版本\n\n【已验证】新版本。\n来源见[依据](../README.md)。\n\n'+
    '## 2021-01-01 · 私有版本\n\n【已验证】'+localMark+'\n来源见[依据](../README.md)。\n')
  const status=()=>admin(a,{action:'status'})
  const apply=op=>admin(a,op,admin(a,op).confirm)
  const id=title=>status().graph.nodes.find(n=>n.title===title).id
  const link={action:'relate',src:id('后续版本'),dst:id('初版'),relation:'supersedes'}
  apply(link)
  apply({action:'inspect'})
  const queue=()=>ledger(a,db=>get(db,'queue'),false,{readOnly:true})
  const before=queue(),notes=readNotes(a)
  const s=status()
  assert.equal(item(s,link.dst).action,'archive')
  assert.equal(s.aging.length,5)
  assert.deepEqual(queue(),before)
  assert.deepEqual(readNotes(a),notes)
  assert.doesNotMatch(JSON.stringify(s.aging),/私有版本|偏好记录|旧装置|bravo|README\.md|localMark/)
  assert.equal(item(admin(b,{action:'status'}),link.dst),undefined)
  apply({...link,action:'unlink'})
  assert.notEqual(item(status(),link.dst).action,'archive')
  assert.deepEqual(readNotes(a),notes)
})
