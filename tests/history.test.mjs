import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append} from './helpers.mjs'
import {ledger,get} from '../lib/ledger.mjs'
import {snapshot,schedule,settings,claim,finish,release} from '../lib/organize.mjs'
import {review,submit} from '../lib/review.mjs'
import {admin} from '../lib/organizer-admin.mjs'
import {relation} from '../lib/knowledge.mjs'
import {readNotes} from '../lib/notes.mjs'

const day=86400000
const note={target:'progress',title:'旋转半径公差',kind:'verified',ref:'grid.md',source:'半径对照表',
  summary:'复算三种旋转半径，确认径向偏移小于两毫米。'}
function sample(t){
  const fixtureData=fixture(t),{a}=fixtureData
  const file=path.join(a.root,note.ref)
  fs.writeFileSync(file,note.summary)
  append(a,note)
  return {...fixtureData,file}
}
function configure(a,at){
  const values={mode:'session',idleMinutes:0,intervalHours:24,threshold:1}
  settings(a,values,settings(a,values,undefined,at).confirm,at)
}
function apply(p,request){
  const plan=admin(p,request)
  assert.equal(plan.status,'preview')
  return admin(p,request,plan.confirm)
}
const inspect=p=>apply(p,{action:'inspect'})
const issues=(p,at)=>snapshot(p,at).history.items
const item=(p,at)=>issues(p,at).find(r=>r.title===note.title)

test('periodic source checks compare newly written evidence to the original, coalesce, and never send evidence text',t=>{
  const {a,b,file}=sample(t),at=Date.now()
  configure(a,at)
  const original=readNotes(a)
  fs.writeFileSync(file,'unseen-material-for-local-inspection')
  assert.equal(schedule(a,'tick',at).status,'queued')
  const lease=claim(a,'codex',at)
  const entry=lease.entries.find(r=>r.title===note.title)
  assert.ok(entry.concerns?.includes('changed'))
  assert.doesNotMatch(JSON.stringify(lease),/unseen-material|grid\.md/)
  finish(a,'codex',lease.token,()=>({count:0}),at)
  assert.ok(item(a,at).concerns.includes('changed'))
  assert.equal(schedule(a,'tick',at+day).status,'idle')
  assert.equal(snapshot(a,at+day).changes,0)
  fs.unlinkSync(file)
  assert.equal(schedule(a,'tick',at+2*day).status,'queued')
  assert.ok(item(a,at+2*day).concerns.includes('unavailable'))
  assert.equal(snapshot(a,at+2*day).changes,1)
  assert.ok(!item(b,at+2*day))
  assert.deepEqual(readNotes(a),original)
  assert.doesNotMatch(JSON.stringify(ledger(a,db=>get(db,'queue'))),/unseen-material|grid\.md|旋转半径/)
})
test('rechecks require a current evidence-bound confirmation and cannot approve missing or sensitive files',t=>{
  const {a,b,file}=sample(t)
  const before=readNotes(a)
  fs.writeFileSync(file,'旋转半径更新，加入新误差范围。')
  const plan=admin(a,{action:'inspect'})
  assert.throws(()=>admin(b,{action:'inspect'},plan.confirm))
  admin(a,{action:'inspect'},plan.confirm)
  const action={action:'acknowledge',id:item(a).id}
  const preview=admin(a,action)
  assert.throws(()=>admin(b,action,preview.confirm))
  fs.writeFileSync(file,'第二次变化。')
  assert.throws(()=>admin(a,action,preview.confirm))
  inspect(a)
  apply(a,action)
  assert.equal(item(a),undefined)
  inspect(a)
  assert.equal(item(a),undefined)
  fs.writeFileSync(file,'密码=FAKE_SECRET')
  inspect(a)
  assert.ok(item(a).concerns.includes('unavailable'))
  assert.throws(()=>admin(a,action))
  assert.doesNotMatch(JSON.stringify(snapshot(a)),/FAKE_SECRET/)
  assert.deepEqual(readNotes(a),before)
})
test('old notes acquire a baseline without declaring them false and explicit contradictions are flagged on both sides',t=>{
  const {a}=fixture(t)
  const file=path.join(a.root,'memory','progress.md')
  fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('2026-01-12','2001-01-01'))
  const graph=admin(a,{action:'graph'})
  const [l,r]=graph.nodes.filter(x=>['progress','decisions'].includes(x.kind))
  const link={action:'relate',src:l.id,dst:r.id,relation:'contradicts'}
  relation(a,link,relation(a,link).confirm)
  inspect(a)
  const old=issues(a).filter(x=>x.concerns.includes('conflict'))
  assert.equal(old.length,2)
  assert.ok(old.some(x=>x.concerns.includes('stale')))
  assert.ok(!old.some(x=>x.concerns.includes('changed')))
  assert.equal(readNotes(a).length,5)
  fs.writeFileSync(path.join(a.root,'README.md'),'另一份说明')
  inspect(a)
  assert.ok(issues(a).some(x=>x.concerns.includes('changed')))
})
test('external evidence changes invalidate in-flight submissions and outstanding recommendations',t=>{
  const {a,file}=sample(t),at=Date.now()
  schedule(a,'queue',at)
  const lease=claim(a,'codex',at)
  fs.writeFileSync(file,'修订第一版')
  assert.throws(()=>submit(a,'codex',lease.token,{items:[]},at),/来源/)
  release(a,'codex',lease.token,at)
  const next=claim(a,'antigravity',at+day)
  const ids=next.entries.filter(e=>e.kind==='progress').map(e=>e.id)
  const proposal={type:'conflict',sources:ids,reason:'两条记录的适用范围有重叠。'}
  submit(a,'antigravity',next.token,{items:[proposal]},at+day)
  const id=snapshot(a,at+day).drafts[0].id
  const action={id,action:'accept'}
  const plan=review(a,action,undefined,at+day)
  fs.writeFileSync(file,'修订第二版')
  assert.throws(()=>review(a,action,plan.confirm,at+day),/来源/)
  assert.equal(admin(a,{action:'graph'}).edges.length,0)
})

test('retrieval and handoff clearly mark historical concerns without changing the original or trusting stale measurements',async t=>{
  const {a,file}=sample(t)
  const {search,context,render}=await import('../lib/search.mjs')
  const original=readNotes(a)
  fs.writeFileSync(file,'旋转半径修订。')
  inspect(a)
  const opts={query:'旋转半径公差',mode:'keyword'}
  const found=await search(a,opts)
  assert.ok(found.hits[0].concerns?.includes('changed'))
  assert.match(render(found),/待复核.*依据文件已变化/)
  assert.match(render(context(a)),/待复核.*依据文件已变化/)
  assert.ok(!((await search(a,{...opts,confidence:'verified'})).hits.some(x=>x.title===note.title)))
  const handoff=admin(a,{action:'handoff'})
  assert.ok(handoff.sections.risks.some(line=>line.text.includes(note.title)))
  assert.ok(!handoff.sections.progress.some(line=>line.text.includes(note.title)))
  assert.deepEqual(readNotes(a),original)
  apply(a,{action:'acknowledge',id:item(a).id})
  assert.equal((await search(a,opts)).hits[0].concerns,undefined)
})
