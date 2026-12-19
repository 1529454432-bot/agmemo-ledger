import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {runInNewContext} from 'node:vm'
import {projectCategory,initialize} from '../lib/setup.mjs'
import {fixture} from './helpers.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {checkConsult,countConsult,manageSkills,projectSkills,registerSkills,skillUpdate} from '../lib/skills.mjs'
import {plainGuide} from '../lib/skill-lifecycle.mjs'
import {capture,incompleteWorker,snapshot,supportsWorker} from '../lib/skill-release.mjs'

const gpt='codex-secondary',gemini='gemini-web-delegate'
const describe=p=>({id:p.id,label:p.id,status:'ready'})
const guide=id=>'.agents/skills/'+id+'/SKILL.md'
const markdown=(id,description='示例说明',body='示例用法')=>'---\nname: '+id+'\ndescription: '+description+'\n---\n# 示例\n'+body
const privateData=/alpha|bravo|夹具|synthetic_note|never_show|\.py|\.md|\.venv|skillAccess|epoch|binding/u
function setup(t){
  const {a,b,dir}=fixture(t),root=a.root
  const file=path.join(dir,'projects.local.json')
  const text=()=>fs.readFileSync(file,'utf8')
  const put=(name,data)=>{
    const target=path.join(root,name)
    fs.mkdirSync(path.dirname(target),{recursive:true})
    fs.writeFileSync(target,data,{mode:0o700})
  }
  put('run_bridge.py','# fake launcher')
  put('gemini_delegate/runtime.py','# stub')
  put(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python','')
  for(const id of [gpt,gemini])put(guide(id),markdown(id))
  const preview=registerSkills(dir,root)
  registerSkills(dir,root,preview.confirm)
  const view=()=>manageSkills(dir,describe)
  const apply=(args,state=view())=>manageSkills(dir,describe,{revision:state.revision,...args})
  const policy=auto=>apply({action:'policy',auto})
  const grant=(p,skill,access)=>apply({project:p.id,skill,access})
  const update=(state,reauthorize=[])=>apply({action:'update',version:state.releases.development.id,reauthorize},state)
  const worker=()=>{
    put('gemini_worker.py','# launch never_show')
    put('gemini_delegate/worker.py','# worker_busy self.sessions')
    put('gemini_delegate/pipe.py','# transport')
    put('gemini_delegate/cli.py','provider.control(command)')
    put('gemini_delegate/runtime.py','controls = ["warmup", "metrics", "shutdown"]')
  }
  return {a,b,dir,root,put,view,apply,policy,grant,update,worker,text,initial:preview.version}
}

// Exercise the same preselection and request fields as the release dialog.
// The full hub still validates each submitted grant against the live registry.
const ui=fs.readFileSync(new URL('../ui/skills.js',import.meta.url),'utf8')
function dialog(state,target=state.releases.development){
  const {skillRenewals}=runInNewContext(ui+'\n;({skillRenewals})',{document:{createElement:()=>({})}})
  const rows=skillRenewals(state,target)
  const selection=()=>JSON.parse(JSON.stringify({
    reauthorize:rows.filter(x=>x.box.checked&&x.grant).map(x=>x.grant),
    inherit:rows.filter(x=>x.box.checked&&x.inherit).map(x=>x.inherit)
  }))
  return {rows,selection}
}
test('a reviewed switch defaults to existing levels, exceptions and future rules on update and rollback',t=>{
  const {a,b,dir,grant,view,apply,put,initial,update}=setup(t)
  const defaults=(skill,access,excluded=[])=>apply({action:'scope',mode:'all',access,skill,excluded,category:''})
  defaults(gpt,'consult')
  defaults(gemini,'guide',[b.id])
  grant(b,gpt,'guide')
  const epoch=checkConsult(a,gpt).epoch
  put('run_bridge.py','# next')
  const state=view(),{rows,selection}=dialog(state)
  assert.equal(rows.length,5)
  assert.ok(rows.every(r=>r.box.checked&&r.box.autocomplete==='off'))
  assert.deepEqual(selection(),{reauthorize:[
    {project:a.id,skill:gpt,access:'consult'},{project:a.id,skill:gemini,access:'guide'},
    {project:b.id,skill:gpt,access:'guide'}],inherit:[gpt,gemini]})
  assert.equal(view().revision,state.revision)
  const switched=apply({action:'update',version:state.releases.development.id,...selection()},state)
  assert.throws(()=>checkConsult(a,gpt,epoch))
  assert.equal(projectSkills(b,gpt).access,'guide')
  assert.deepEqual(projectSkills(b).skills.map(s=>s.id),[gpt])
  assert.deepEqual(switched.projects.find(p=>p.id===b.id).excluded,[gemini])
  assert.throws(()=>update(state,selection().reauthorize))
  const back=dialog(switched,switched.releases.history.find(r=>r.id===initial))
  assert.deepEqual(back.selection(),selection())
  back.rows.find(r=>r.grant?.project===b.id).box.checked=false
  back.rows.find(r=>r.inherit===gemini).box.checked=false
  apply({action:'rollback',version:initial,...back.selection()},switched)
  assert.deepEqual(projectSkills(b).skills,[])
  assert.equal(projectSkills(a,gemini).access,'guide')
  const folder=path.join(dir,'..','next')
  fs.mkdirSync(folder)
  initialize('next',folder,dir)
  assert.deepEqual(view().projects.find(r=>r.id==='next').access,{[gpt]:'consult',[gemini]:'off'})
  put('run_bridge.py','# later')
  const again=dialog(view()).selection()
  assert.deepEqual(again.inherit,[gpt])
  assert.ok(!again.reauthorize.some(r=>r.project===b.id))
})

test('stable updates retain category rules without activating nonmatching projects or restoring exclusions',t=>{
  const {a,b,view,put,apply}=setup(t)
  apply({action:'scope',skill:gpt,mode:'category',category:'research',access:'consult',excluded:[b.id]})
  put('run_bridge.py','# changed')
  const state=view(),{selection}=dialog(state)
  assert.deepEqual(selection(),{reauthorize:[],inherit:[gpt]})
  apply({action:'update',version:state.releases.development.id,...selection()},state)
  for(const p of [a,b]){
    assert.deepEqual(projectSkills(p).skills,[])
    projectCategory(p,'research',{apply:true})
  }
  assert.equal(projectSkills(a,gpt).access,'consult')
  assert.deepEqual(projectSkills(b).skills,[])
  projectCategory(a,'general',{apply:true})
  assert.deepEqual(projectSkills(a).skills,[])
})

test('a paused category grant stays paused through a nonmatching category and a later release',t=>{
  const {a,view,put,apply}=setup(t)
  projectCategory(a,'research',{apply:true})
  apply({action:'scope',skill:gpt,mode:'category',category:'research',access:'consult',excluded:[]})
  put('run_bridge.py','# first switch')
  const first=view()
  apply({action:'update',version:first.releases.development.id,inherit:[gpt]},first)
  assert.deepEqual(projectSkills(a).skills,[])
  projectCategory(a,'general',{apply:true})
  put('run_bridge.py','# second switch')
  const second=view()
  apply({action:'update',version:second.releases.development.id,...dialog(second).selection()},second)
  projectCategory(a,'research',{apply:true})
  assert.deepEqual(projectSkills(a).skills,[])
  assert.ok(view().projects.find(p=>p.id===a.id).suspended.includes(gpt))
})

test('plain edits, invalid releases, excluded or unavailable skills never get new renewal choices',t=>{
  const {a,b,grant,view,put,apply}=setup(t)
  grant(a,gpt,'guide')
  grant(b,gemini,'consult')
  put(guide(gpt),markdown(gpt,'示例说明','普通文字'))
  assert.equal(dialog(view()).rows.length,0)
  put(guide(gemini),markdown(gemini).replace('description:', 'permissions: files\ndescription:'))
  const state=view(),target=state.releases.development
  assert.deepEqual(dialog(state).selection(),{reauthorize:[{project:b.id,skill:gemini,access:'consult'}],inherit:[]})
  assert.equal(dialog(state,{...target,validation:{passed:false}}).rows.length,0)
  assert.equal(dialog(state,{...target,removedSkills:[gemini]}).rows.length,0)
  const row=state.projects.find(p=>p.id===b.id)
  row.status='offline'
  assert.equal(dialog(state).rows.length,0)
  row.status='ready'
  row.suspended.push(gemini)
  assert.equal(dialog(state).rows.length,0)
  apply({action:'update',version:target.id})
  assert.equal(projectSkills(a,gpt).access,'guide')
  assert.deepEqual(projectSkills(b).skills,[])
})

test('a skill update jump is bound to the reviewed source version and cannot publish or renew a grant',async t=>{
  const {a,b,put,initial,worker,text,view}=setup(t)
  worker()
  const first=skillUpdate(a).version
  const calls=[]
  const link=async (project,version)=>{
    const server=await reviewLauncher(project,url=>calls.push(url))
    t.after(server.close)
    const {origin,pathname,hash}=new URL(server.link(version,'skills'))
    assert.equal(pathname,'/skill-update')
    assert.doesNotMatch(hash,new RegExp(version))
    return async (data,route='/api/open')=>(await fetch(origin+route,{method:'POST',
      headers:{authorization:'Bearer '+hash.slice(1),origin,'content-type':'application/json'},
      body:JSON.stringify(data)})).status
  }
  const before=text(),body={view:'skills'},old=await link(a,first),foreign=await link(b,first)
  assert.equal(await foreign(body),410)
  assert.equal(await old({...body,pair:''},'/api/inline/start'),403)
  put('gemini_delegate/runtime.py','controls = ["warmup", "metrics", "shutdown"]\n# another edit')
  assert.equal(await old(body),410)
  assert.equal(calls.length,0)
  const next=skillUpdate(a).version,current=await link(a,next)
  assert.notEqual(next,first)
  assert.equal(await current({...body,action:'update'}),400)
  assert.equal(await current(body),200)
  assert.equal(await current(body),403)
  assert.equal(calls.length,1)
  assert.ok(calls[0].endsWith(':skills:'+next))
  assert.equal(view().releases.current,initial)
  assert.equal(text(),before)
})

test('source-only discovery and policy changes never publish a preview, a low-risk hook preserves scope and rollback sticks',t=>{
  const {a,b,dir,root,put,view,apply,policy,grant,initial,text}=setup(t)
  assert.equal(skillUpdate(a),null)
  assert.deepEqual(view().releases.policy,{enabled:false,active:false,available:true})
  grant(b,gemini,'consult')
  const old=checkConsult(b,gemini)
  countConsult(b,gemini,old.epoch,'succeeded')
  put(guide(gpt),markdown(gpt,'新说明','synthetic_note'))
  const before=text(),pending=skillUpdate(a,{auto:true})
  assert.equal(pending.state,'pending')
  assert.equal(skillUpdate(b,{auto:true}),null)
  assert.equal(skillUpdate({...b,root:a.root},{auto:true}),null)
  assert.deepEqual(Object.keys(pending).sort(),['capabilities','reason','state','version'])
  assert.doesNotMatch(JSON.stringify(pending),privateData)
  assert.equal(text(),before)
  assert.equal(registerSkills(dir,root).risk,'low')
  const policyState=policy(true)
  assert.equal(policyState.releases.current,initial)
  assert.equal(policyState.releases.development.autoEligible,true)
  assert.deepEqual(skillUpdate(a),pending)
  assert.deepEqual(skillUpdate(a,{auto:'true'}),pending)
  assert.ok(apply({action:'diff',version:pending.version},policyState).files.length)
  assert.throws(()=>snapshot(dir,pending.version))
  const switched=skillUpdate(a,{auto:true})
  assert.equal(switched.version,pending.version)
  assert.equal(switched.state,'updated')
  assert.doesNotMatch(JSON.stringify(switched),privateData)
  assert.equal(skillUpdate(a,{auto:true}),null)
  const after=view()
  assert.equal(after.releases.current,pending.version)
  assert.equal(after.projects[1].stats[gemini].succeeded,1)
  assert.equal(projectSkills(b,gemini).access,'consult')
  assert.throws(()=>checkConsult(b,gemini,old.epoch))
  assert.deepEqual(projectSkills(a).skills,[])
  assert.equal(snapshot(dir,initial).id,initial)
  const restored=apply({action:'rollback',version:initial})
  assert.equal(restored.releases.policy.active,true)
  assert.equal(restored.releases.development.autoEligible,false)
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.equal(view().releases.current,initial)
  assert.equal(policy(false).releases.policy.active,false)
})

test('only plain descriptions and prose qualify, structured declarations or operational text need review in either direction',()=>{
  const base=Buffer.from(markdown(gpt))
  for(const after of [markdown(gpt,'说明有更新'),markdown(gpt,undefined,'现在也有中文说明。'),
    markdown(gpt).replace('description: 示例说明\n',''),markdown(gpt).replaceAll('\n','\r\n')]){
    assert.ok(plainGuide(base,Buffer.from(after)),after)
    assert.ok(plainGuide(Buffer.from(after),base),after)
  }
  for(const after of [
    ...['|\n  value','[a, b]','!!str payload','&x value','safe\ndescription: again','safe\nallowed-tools: Bash',
      'safe\npermissions: files','safe\nmachine: test','safe\n  nested','safe\renv: test','--worker','读取文件',
      'true','FALSE','123','null','off','2026-01-01'].map(d=>markdown(gpt,d)),
    ...['allowed-tools: Bash','运行脚本','use shell','provider.control(command)','bridge permissions',
      'npm install','git status','pip install requests','pnpm test','启动服务','下载资源',
      '<script>','~~~\nrun\n~~~','[text](target)','python task.py','metric\u200bs','worker','MCP','--allow',
      'token=synthetic_note','工具已启用','  indented','---\nname: extra','{"allow":true}'].map(body=>markdown(gpt,undefined,body))
  ]){
    assert.equal(plainGuide(base,Buffer.from(after)),false,after)
    assert.equal(plainGuide(Buffer.from(after),base),false,after)
  }
  const fenced=markdown(gpt,undefined,'~~~\nbefore\n~~~')
  assert.equal(plainGuide(Buffer.from(fenced),Buffer.from(fenced.replace('before','after'))),false)
})

test('CLI preview requires fresh consent on runtime or source rebinding even with identical file hashes',t=>{
  const {dir,root,initial,a,grant,view,text,put,policy}=setup(t)
  grant(a,gpt,'consult')
  policy(true)
  const before=text(),copy=path.join(path.dirname(root),'rebound')
  fs.cpSync(root,copy,{recursive:true})
  const moved=registerSkills(dir,copy)
  put('.venv/pyvenv.cfg','synthetic')
  const replaced=registerSkills(dir,root)
  for(const preview of [moved,replaced]){
    assert.equal(preview.version,initial)
    assert.equal(preview.changed,true)
    assert.equal(preview.risk,'high')
    assert.match(preview.summary,/来源或运行环境/u)
    assert.equal(preview.autoEligible,false)
    assert.deepEqual(preview.reauthorize,[gpt,gemini])
  }
  assert.equal(text(),before)
  registerSkills(dir,root,replaced.confirm)
  assert.deepEqual(view().projects[0].suspended,[gpt])
  assert.equal(view().releases.policy.enabled,false)
})

test('shared worker changes require scoped confirmation, never restore revoked grants or upgrade guide access',t=>{
  const {a,b,dir,view,worker,apply,grant,policy,initial,update,text}=setup(t)
  grant(a,gpt,'guide')
  grant(a,gemini,'consult')
  grant(b,gemini,'consult')
  const old=checkConsult(b,gemini)
  countConsult(b,gemini,old.epoch,'succeeded')
  policy(true)
  worker()
  const before=text(),state=view(),candidate=state.releases.development
  const notice=skillUpdate(a,{auto:true})
  assert.equal(notice.state,'pending')
  assert.match(notice.capabilities,/预热.*指标.*关闭/u)
  assert.doesNotMatch(JSON.stringify(notice),privateData)
  assert.equal(candidate.risk,'high')
  assert.equal(candidate.validation.passed,true)
  assert.equal(candidate.autoEligible,false)
  assert.deepEqual(candidate.reauthorizeSkills,[gpt,gemini])
  assert.match(candidate.summary,/共用桥接.*新增/u)
  assert.equal(state.releases.current,initial)
  assert.equal(checkConsult(b,gemini).worker,false)
  const guideGrant={project:a.id,skill:gpt,access:'guide'}
  const existing={project:b.id,skill:gemini,access:'consult'}
  for(const list of [[{...guideGrant,access:'consult'}],[{...guideGrant,project:b.id}],[{...existing,access:'guide'}],
    [{...existing,extra:true}],[existing,existing],[{...existing,project:'absent'}],null,true,{}])
    assert.throws(()=>update(state,list))
  assert.throws(()=>apply({action:'diff',version:candidate.id,reauthorize:[existing]},state))
  assert.equal(text(),before)
  const changed=update(state,[guideGrant,existing])
  assert.equal(changed.releases.current,candidate.id)
  assert.deepEqual(changed.projects.map(r=>r.suspended),[[gemini],[]])
  assert.equal(changed.projects[1].stats[gemini].succeeded,0)
  assert.equal(supportsWorker(snapshot(dir,candidate.id)),true)
  assert.throws(()=>checkConsult(b,gemini,old.epoch))
  assert.equal(checkConsult(b,gemini).worker,true)
  assert.equal(projectSkills(b,gemini).worker,true)
  assert.match(projectSkills(b,gemini).instructions,/metrics.*warmup.*shutdown/u)
  assert.doesNotMatch(JSON.stringify(projectSkills(b)),privateData)
  assert.equal(projectSkills(a,gpt).worker,undefined)
  assert.throws(()=>checkConsult(a,gpt))
  assert.throws(()=>apply({action:'rollback',version:initial,reauthorize:[{...existing,project:a.id}]}))
  grant(b,gemini,'off')
  assert.throws(()=>apply({action:'rollback',version:initial,reauthorize:[existing]}))
  apply({action:'rollback',version:initial,reauthorize:[guideGrant]})
  assert.deepEqual(projectSkills(b).skills,[])
  assert.equal(projectSkills(a,gpt).access,'guide')
  assert.throws(()=>checkConsult(a,gemini))
})

test('a single permission change cannot reauthorize a different skill, a stale approval or a replacement project',t=>{
  const {a,b,put,grant,policy,view,update,initial}=setup(t)
  grant(b,gemini,'consult')
  grant(a,gpt,'guide')
  policy(true)
  put(guide(gemini),markdown(gemini).replace('description:', 'permissions: files\ndescription:'))
  const state=view()
  assert.deepEqual(state.releases.development.reauthorizeSkills,[gemini])
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.throws(()=>update(state,[{project:a.id,skill:gpt,access:'guide'}]))
  const rows=[{project:b.id,skill:gemini,access:'consult'}]
  grant(b,gemini,'off')
  assert.throws(()=>update(state,rows))
  grant(b,gemini,'consult')
  const ready=view()
  fs.renameSync(b.root,b.root+'-old')
  fs.cpSync(b.root+'-old',b.root,{recursive:true})
  assert.throws(()=>update(ready,rows))
  assert.throws(()=>update(view(),rows))
  assert.equal(view().releases.current,initial)
  update(view())
  assert.equal(projectSkills(a,gpt).access,'guide')
  assert.deepEqual(projectSkills(b).skills,[])
})

test('an incomplete launcher, changed runtime or corrupted prior snapshot cannot silently switch the release',t=>{
  const {a,dir,root,worker,put,grant,view,policy,initial,update}=setup(t)
  grant(a,gemini,'consult')
  policy(true)
  put('gemini_worker.py','# partial')
  const incomplete=capture(root)
  assert.notEqual(incomplete.engine,snapshot(dir,initial).engine)
  assert.equal(incompleteWorker(incomplete),true)
  assert.equal(view().releases.development.validation.passed,false)
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.throws(()=>update(view()))
  assert.throws(()=>registerSkills(dir,root,registerSkills(dir,root).confirm))
  assert.equal(projectSkills(a,gemini).access,'consult')
  worker()
  const planned=view()
  put('gemini_delegate/worker.py','# incomplete')
  assert.throws(()=>update(planned))
  assert.throws(()=>update(view()))
  worker()
  put('.venv/pyvenv.cfg','test')
  assert.equal(view().releases.development.validation.runtime,false)
  assert.throws(()=>update(view()))
  assert.deepEqual(projectSkills(a).skills,[])
  fs.unlinkSync(path.join(root,'.venv/pyvenv.cfg'))
  fs.appendFileSync(path.join(snapshot(dir,initial).root,'run_bridge.py'),'# changed')
  const damaged=view()
  assert.equal(damaged.releases.policy.active,false)
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.throws(()=>update(damaged,[{project:a.id,skill:gemini,access:'consult'}]))
  assert.equal(view().releases.current,initial)
})

test('policy is strict, source-bound, rechecked under lock and fails closed after replacement',t=>{
  const {a,dir,root,put,view,policy,apply,initial,text}=setup(t)
  const state=view()
  for(const patch of [{auto:1},{auto:'true'},{auto:true,project:a.id},{auto:true,version:initial},{auto:false}])
    assert.throws(()=>apply({action:'policy',...patch},state))
  policy(true)
  assert.throws(()=>apply({action:'policy',auto:false},state))
  put(guide(gpt),markdown(gpt,'新说明'))
  const before=text(),lock=path.join(dir,'.registry.lock')
  fs.writeFileSync(lock,'')
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.equal(text(),before)
  fs.unlinkSync(lock)
  const open=fs.openSync
  const change=t.mock.method(fs,'openSync',(file,...args)=>{
    if(file===lock)put('gemini_delegate/runtime.py','# concurrent change')
    return open(file,...args)
  })
  try{assert.equal(skillUpdate(a,{auto:true}).state,'pending')}finally{change.mock.restore()}
  assert.equal(text(),before)
  put('gemini_delegate/runtime.py','# stub')
  fs.renameSync(root,root+'-old')
  fs.cpSync(root+'-old',root,{recursive:true})
  assert.equal(view().releases.policy.active,false)
  assert.equal(skillUpdate(a,{auto:true}).state,'pending')
  assert.equal(view().releases.current,initial)
  policy(false)
  policy(true)
  assert.equal(skillUpdate(a,{auto:true}).state,'updated')
})
