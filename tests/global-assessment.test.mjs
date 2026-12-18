import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {append,fixture} from './helpers.mjs'
import {applyLocalRatings,globalAction,globalNotices,globalWork,manageGlobal,sharedRecall} from '../lib/global-memory.mjs'
import {settings} from '../lib/organize.mjs'

const summary='数据库迁移前先核对备份并验证可恢复性，再核对迁移后数据是否完整。'
const other='服务器超时后先检查网络连接和代理配置，再核对防火墙规则。'
const query={query:'数据库迁移'}
function setup(t){
  const f=fixture(t)
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const view=()=>manageGlobal(f.dir,describe)
  function act(action,data={}){
    return manageGlobal(f.dir,describe,{action,revision:view().revision,...data})
  }
  function seed(p,n,text=summary,more){
    const ref='proof-'+n+'.md'
    fs.writeFileSync(path.join(p.root,ref),text+(more??''))
    const title=({broken:'文档乱码处理',server:'连接超时定位'})[n]??'数据库恢复与备份检查'
    const result=append(p,{target:'mistakes',kind:'verified',title,summary:text,ref,source:'合成验证材料',
      ...more?{claims:[{kind:'verified',text:more}]}:{}})
    assert.equal(result.status,'saved')
    const row=view().assessment.rows.filter(r=>r.source.id===p.id&&r.status==='waiting'&&r.source.ref==='memory/mistakes.md')
      .sort((a,b)=>b.source.line-a.source.line)[0]
    assert.ok(row)
    return {id:row.id,summary:text,kind:'experience',title:n==='server'?'服务器超时排查':'数据库迁移检查',scope:'数据运维',
      scores:[28,18,18,14,14],facts:[1],reason:'故障条件清楚，有可核对的排查步骤。'}
  }
  return {...f,act,view,seed}
}

test('automatic admission is private and cancellable, and cancellation survives rescanning until restored',t=>{
  const {a,b,seed,act,view}=setup(t)
  const item=seed(a,'one')
  const {id}=item
  const result=applyLocalRatings(a,[item])
  assert.equal(result.items[0].status,'auto')
  const [entry]=view().entries
  assert.equal(entry.auto,true)
  assert.equal(entry.stale,false)
  assert.ok(entry.summary.includes(item.scope))
  assert.deepEqual(entry.grants,[])
  assert.equal(globalNotices(a)[0].status,'auto')
  assert.deepEqual(globalNotices(b),[])
  assert.deepEqual(sharedRecall(b,query),[])
  act('grant',{id,grants:[b.id]})
  const [hit]=sharedRecall(b,query)
  assert.deepEqual(Object.keys(hit).sort(),['kind','summary','title'])
  assert.match(hit.summary,/数据运维/)
  assert.equal(act('cancel',{id}).entries.length,0)
  assert.deepEqual(sharedRecall(b,query),[])
  assert.equal(act('rescan').candidates.find(x=>x.id===id).ignored,true)
  assert.equal(applyLocalRatings(a,[item]).items[0].code,'SOURCE_CHANGED')
  assert.equal(act('restore',{id}).candidates.find(x=>x.id===id).ignored,false)
  assert.equal(view().assessment.feedback.cancelled,1)
  act('exclude',{id})
  assert.throws(()=>act('restore',{id}))
  assert.equal(act('rescan').assessment.rows.find(x=>x.id===id).status,'excluded')
  assert.equal(view().entries.length,0)
})
test('high scores may require manual review, changing settings invalidates leases and stale previews',t=>{
  const {a,seed,act,view,dir}=setup(t)
  const item=seed(a,'one')
  const old=act('settings',{auto:false,client:true})
  assert.equal(applyLocalRatings(a,[item]).items[0].status,'review')
  assert.equal(view().entries.length,0)
  assert.throws(()=>manageGlobal(dir,()=>({}),{action:'rescan',revision:old.revision}))
  assert.throws(()=>act('settings',{auto:1,client:true}))
  assert.throws(()=>act('rescan',{id:item.id}))
  act('reevaluate',{id:item.id})
  const prefs={mode:'session'}
  settings(a,prefs,settings(a,prefs).confirm)
  const ticket='test-session'
  const claim=globalAction(a,'codex',{action:'global_claim',ticket})
  assert.equal(claim.status,'claimed')
  act('settings',{auto:true,client:false})
  assert.equal(globalWork(a).enabled,false)
  assert.throws(()=>act('rescan'))
  act('settings',{auto:true,client:true})
  assert.throws(()=>globalAction(a,'codex',{action:'global_release',ticket,token:claim.token}))
  assert.throws(()=>globalAction(a,'codex',{action:'global_claim',ticket}))
  assert.equal(applyLocalRatings(a,[item]).items[0].status,'auto')
})
test('a failed sibling and outdated source cannot stop unrelated admissions or disclose private material',t=>{
  const {a,seed,act,view}=setup(t)
  const first=seed(a,'one'),second=seed(a,'server',other)
  const broken=seed(a,'broken','文档导出失败时需要核对编码再测试输出文件是否完整。')
  fs.appendFileSync(path.join(a.root,'proof-one.md'),'变更')
  const results=applyLocalRatings(a,[first,{...broken,summary:'泄漏测试 secret.md 以及不应保存的内容。'},second])
  assert.deepEqual(results.items.map(x=>x.code),['SOURCE_CHANGED','UNSAFE','HIGH'])
  assert.equal(view().entries.length,1)
  assert.doesNotMatch(JSON.stringify(view()),/泄漏测试|secret\.md/)
  assert.equal(globalWork(a).feedback.some(x=>x.code==='UNSAFE'),true)
  assert.equal(act('reevaluate',{id:broken.id}).assessment.rows.find(x=>x.id===broken.id).status,'waiting')
  assert.throws(()=>act('reevaluate',{id:second.id}))
})
test('one note can yield independent recommendations with unique fact indexes and decisions',t=>{
  const {a,seed,act,view}=setup(t)
  const first=seed(a,'pair',summary,other)
  const second={...first,summary:other,title:'服务器超时检查',facts:[2],scores:[22,15,16,13,12]}
  const {items}=applyLocalRatings(a,[first,second,second])
  assert.deepEqual(items.map(x=>x.status),['auto','review','blocked'])
  assert.equal(items[2].code,'FACTS')
  assert.equal(new Set(items.map(x=>x.id)).size,3)
  act('exclude',{id:items[1].id})
  act('rescan')
  assert.equal(view().entries.length,1)
  assert.equal(view().candidates.length,0)
  assert.deepEqual(globalNotices(a).map(x=>x.id),[first.id])
})
test('only the administrator can merge similar items and no new projects gain access',t=>{
  const {a,b,seed,act,view}=setup(t)
  const one=seed(a,'one'),two=seed(b,'two')
  applyLocalRatings(a,[one])
  act('grant',{id:one.id,grants:[a.id]})
  const reply=applyLocalRatings(b,[two])
  assert.equal(reply.items[0].status,'review')
  assert.equal(reply.items[0].code,'REVIEW')
  assert.doesNotMatch(JSON.stringify(reply),new RegExp(one.id))
  const [duplicate]=view().candidates
  assert.equal(duplicate.status,'duplicate')
  assert.equal(duplicate.similar.id,one.id)
  const edit={id:two.id,target:one.id,title:one.title,summary:duplicate.summary,kind:one.kind}
  assert.throws(()=>act('merge',{...edit,grants:[b.id]}))
  assert.throws(()=>act('merge',{...edit,target:two.id}))
  const merged=act('merge',edit)
  assert.equal(merged.candidates.length,0)
  assert.equal(merged.entries[0].version,2)
  assert.equal(merged.assessment.feedback.merged,1)
  assert.deepEqual(merged.entries[0].grants,[a.id])
  assert.deepEqual(sharedRecall(b,query),[])
  assert.equal(sharedRecall(a,query).length,1)
  fs.appendFileSync(path.join(b.root,'proof-two.md'),'变更')
  assert.equal(view().entries[0].stale,true)
  assert.deepEqual(sharedRecall(a,query),[])
})
