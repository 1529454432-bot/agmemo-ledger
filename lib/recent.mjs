// Temporary topics have a separate lifetime and storage boundary. Only hook
// inputs for the active turn are eligible. We never open a transcript.
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto'
import {databaseFile} from './store.mjs'
import {analyze} from './intent.mjs'
import {knownPreference,preferenceSignals,preferenceText} from './preference-choice.mjs'
import {evolutionSignals} from './preference-signal.mjs'
import {byPreferenceScore,preferenceCandidateScore} from './preference-score.mjs'
import {evolutionStatus,nominate,dropContributions,pendingDirections} from './preference-evolution.mjs'
import {readNotes} from './notes.mjs'
import {hash,requireThat,trustedPath} from './base.mjs'
import {queryPlan,tokens} from './tokens.mjs'
import {overall,publicReport,reviewable} from './outcomes.mjs'
import {segments,temporaryText} from './temporary.mjs'
import {clean,isFinding,readClaims} from './claims.mjs'
import {cleanReference,excludedReference,sourceHash} from './evidence.mjs'
import {studyPlan,studyQuery,studyResult,studySummary,selectStudy} from './study.mjs'

const hour=3600000, day=24*hour
const capacity=Object.freeze({short:400,stage:200})
const maxLimit=2000
function limit(value){
  if(typeof value==='string'&&/^\d+$/u.test(value))value=Number(value)
  requireThat(Number.isSafeInteger(value)&&value>=1&&value<=maxLimit,'条数上限应为 1 到 '+maxLimit+' 的整数')
  return value
}
const defaults=Object.freeze({shortDays:7,stageDays:14})
const lifetime=(retention,layer)=>layer==='pending'?hour:retention[layer+'Days']*day
function days(value,at){
  if(typeof value==='string'&&/^[0-9]+$/.test(value))value=Number(value)
  requireThat(Number.isSafeInteger(value)&&value>0&&Number.isFinite(new Date(at+value*day).valueOf()),
    '保留天数必须是正整数，且到期日期不能超出范围')
  return value
}
const labels={discussion:'讨论中',pending:'待决定',selected:'已选定',rejected:'已否定',completed:'报告完成',obsolete:'已失效'}
const modes=['strict','standard','encrypted']
const blank=p=>({mode:'strict',retention:defaults,limits:capacity,items:[],binding:key('recent-v1',p.id,p.root)})
const latest=(a,b)=>b.at-a.at
const key=(...parts)=>hash(JSON.stringify(parts)).slice(0,32)
const unique=list=>[...new Set(list)]
const age=(item,at)=>at-item.at
const sessionKey=(p,client,sid)=>key(p.id,p.root,client,sid)

// Key material is supplied out of band. Bind the authenticated envelope to
// both the registry identity and the resolved workspace, even on a DB copy.
function projectKey(p){
  const raw=process.env.AGENT_MEMORY_CACHE_KEY??''
  const bytes=Buffer.from(raw,'base64')
  requireThat(bytes.length===32&&bytes.toString('base64')===raw,'需要本机 32 字节随机密钥，使用 Base64 格式的 AGENT_MEMORY_CACHE_KEY')
  return hkdfSync('sha256',bytes,hash(p.id+'\0'+p.root),'AgentMemory recent v1',32)
}
function seal(p,json){
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',projectKey(p),nonce,{authTagLength:16})
  const bytes=Buffer.concat([nonce,cipher.update(json,'utf8'),cipher.final(),cipher.getAuthTag()])
  return 'am1.'+bytes.toString('base64')
}
function unseal(p,payload){
  const key=projectKey(p)
  try{
    const bytes=Buffer.from(payload.slice(4),'base64')
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12),{authTagLength:16})
    cipher.setAuthTag(bytes.subarray(-16))
    return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString('utf8')
  }catch{throw Error('解密失败，请检查项目、密钥和缓存完整性')}
}

// One bounded snapshot per project. BEGIN IMMEDIATE protects parallel clients.
// A missing store is strict mode and must not be created by passive hooks.
function access(p,at,fn,{create=false,standardOnly=false,initialize=false}={}){
  const dir=path.dirname(databaseFile(p))
  const file=path.join(dir,'recent.sqlite')
  for(const folder of [path.dirname(dir),dir]){
    if(!fs.lstatSync(folder,{throwIfNoEntry:false})){
      if(!create)return fn(blank(p))
      fs.mkdirSync(folder,{mode:0o700,recursive:true})
    }
    trustedPath(p.base,folder,'directory')
  }
  if(!create&&!fs.lstatSync(file,{throwIfNoEntry:false}))return fn(blank(p))
  for(const suffix of ['','-journal','-wal','-shm']){
    if(fs.lstatSync(file+suffix,{throwIfNoEntry:false}))trustedPath(p.base,file+suffix)
  }
  const db=new DatabaseSync(file,{timeout:800,allowExtension:false})
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE')
    db.exec('CREATE TABLE IF NOT EXISTS recent(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
    const raw=db.prepare('SELECT payload FROM recent WHERE id=1').get()?.payload
    if(!create&&raw===undefined){
      // An interrupted setup may leave an empty file. Passive reads must
      // not create a setting that would suppress the next real enrollment.
      db.exec('ROLLBACK')
      return fn(blank(p))
    }
    // Stage the seed before publishing the registry or committing organizer
    // settings. Never unseal or replace an existing project's cache here.
    if(initialize){
      if(raw===undefined){
        const seed={...blank(p),mode:'standard'}
        db.prepare('INSERT INTO recent VALUES(1,?)').run(JSON.stringify(seed))
      }
      fn()
      db.exec('COMMIT')
      return raw===undefined?'standard':'preserved'
    }
    const sealed=!!raw?.startsWith('am1.')
    if(standardOnly&&sealed)return []
    const before=sealed?unseal(p,raw):raw
    const data=before?JSON.parse(before):blank(p)
    requireThat(data.binding===blank(p).binding,'临时记忆与项目不匹配')
    requireThat(modes.includes(data.mode)&&Array.isArray(data.items)&&sealed===(data.mode==='encrypted'),'缓存格式错误')
    if(!Object.hasOwn(data,'limits'))data.limits=capacity
    for(const field of Object.keys(capacity))limit(data.limits?.[field])
    // Purge expired 0.3.0 rows under the previous policy before extending
    // the window. Never bring back originals past their old deadline.
    if(!Object.hasOwn(data,'retention')){
      data.retention={shortDays:3,stageDays:14}
      maintain(data,at)
      data.retention=defaults
    }
    for(const field of Object.keys(defaults))days(data.retention?.[field],at)
    maintain(data,at)
    const result=fn(data)
    // A dismissed, expired or manually forgotten observation cannot
    // suppress a later, independent suggestion for the same topic.
    if(data.preferenceNotices){
      const available=new Set(preferenceRows(p,data,at).map(row=>row.key))
      const keep=data.preferenceNotices.filter(key=>available.has(key))
      if(keep.length)data.preferenceNotices=keep
      else delete data.preferenceNotices
    }
    const payload=JSON.stringify(data)
    if(payload!==before)db.prepare('INSERT OR REPLACE INTO recent VALUES(1,?)').run(data.mode==='encrypted'?seal(p,payload):payload)
    db.exec('COMMIT')
    return result
  }finally{db.close()}
}

// Called once under the registration lock. A failed registration rolls back
// the cache seed, so it cannot affect a later registration with other defaults.
export function registerStandardCache(p,publish){
  return access(p,Date.now(),publish,{create:true,initialize:true})
}

const fillers=new Set(('讨论 比较 提议 我还 考虑 倾向 倾向于 采用 选择 决定 选定 方案 使用 确定 测试 通过 验证 '
  +'就用 请问 只读 地方 这条 本次 需要 暂时 先别 还没 没有 未定 问问 确认 继续 明白 一座 '
  +'调整 修改 处理 解决 更换 绘制 提供 完成 内容 目前 之前 上次 了解 帮忙 实现 设计 '
  +'we you are how can will could the and not should what this with about please have would for that update change adjust').split(' '))
const segmenter=new Intl.Segmenter('zh',{granularity:'word'})
const single=/^[\p{Script=Han}]$/u
const particle=/^[啊的地了吧吗呢么是我你他选用将按就还先再要来别不只没想于可一和请与有更能在做给把已会都下上]$/u
function keywords(p,text){
  // Select short topic words only. Drop identifiers, quotes and code blocks.
  const clean=text.replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~|$)|["“「][^\n"”」]*["”」]|https?:\/\/\S+|[\w.-]*[_\d][\w.-]*/gu,' ')
  const words=queryPlan(p,clean.slice(0,1000)).words.filter(w=>/^[\p{L}]{2,16}$/u.test(w)&&!fillers.has(w))
  const segments=[...segmenter.segment(clean.slice(0,1000))].map(s=>s.segment)
  for(let i=0;i<segments.length;){
    const start=i
    while(single.test(segments[i])&&!particle.test(segments[i]))i++
    if(start===i){i++;continue}
    const last=words.indexOf(segments[start-1])
    if((i-start)%2&&last>=0)words[last]+=segments[start]
    if(i-start>=2&&i-start<=5)words.push(segments.slice(start+(i-start)%2,i).join(''))
  }
  const options=Array.from(clean.matchAll(/(?:方案|选项|版本|\boption)\s*([A-Za-z]|[一二三四五六七八九十]|\d{1,2})(?![a-z\d])/giu),m=>'方案 '+m[1].toUpperCase())
  return unique([...options,...words]).slice(0,9)
}
function topics(p,text,count){
  const batches=segments(text).map(x=>keywords(p,x))
  return unique(Array.from({length:9},(_,i)=>batches.map(x=>x[i])).flat().filter(Boolean)).slice(0,count)
}
const handoff=/^(?:请)?(?:继续(?:上次|之前|刚才)?|接着上次|上次聊到哪了|resume|continue)[。？.!?]?$/iu
function describe(p,text){
  if(handoff.test(text.trim()))return null
  const info=analyze(text,p.category)
  if(info.code&&!['QUESTION','TENTATIVE','NO_TASK','REPORTED'].includes(info.code))return null
  if(!info.query||info.follow||/^(?:明白了?|收到了?|知道了|多谢|谢谢你|辛苦了|好的|继续上次|谢谢啦|ok|thank you)[!！。.？?]*$/iu.test(text.trim()))return null
  const words=topics(p,text,9)
  if(!words.length&&p.category==='research'&&/[a-zα-ω]\w*\s*[=≈<>]\s*[+−-]?\d/iu.test(text))words.push('研究参数')
  if(!words.length&&!/[\p{L}\p{N}]{2}/u.test(text))return null
  let state='discussion'
  if(info.code==='TENTATIVE'||info.candidate||/先别做|待定|再讨论|只评估|先评估|未决定|待决定|hold off/iu.test(text))state='pending'
  else if(info.code!=='QUESTION'){
    if(/已失效|已经废弃|已退役|deprecated\b/iu.test(text))state='obsolete'
    else if(/否决|不采用|放弃|取消方案|不再使用|\breject(?:ed)?\b/iu.test(text))state='rejected'
    else if(info.explicit)state='selected'
  }
  const hold=/(?:先别做|先不做|暂缓执行|先评估|只评估|等我确认|hold off|do not implement)/iu.test(text)
  return {words,state,hold,action:!info.readOnly}
}
function similarity(a,b){
  const left=new Set(a),right=new Set(b)
  const hits=[...left].filter(v=>right.has(v)).length
  return hits/Math.max(1,Math.min(left.size,right.size))
}
function summarize(data,item){
  // Independent findings keep independent lifetimes and review identities.
  // A later conversation about the same subject cannot extend a lead's TTL.
  const prior=!item.study&&!item.trace&&!item.check&&data.items.find(x=>x.layer==='stage'&&!x.study&&!x.trace&&!x.check&&x.session===item.session&&
    !!x.localOnly===!!item.localOnly&&similarity(x.words,item.words)>=0.5)
  if(prior){
    if(prior.at<=item.at){
      // A replaced choice must not look as if both options were selected.
      if(item.state!=='discussion'||prior.state==='discussion'){
        prior.words=item.state==='pending'&&prior.state==='pending'?
          unique([...item.words,...prior.words]).slice(0,10):item.words
        prior.state=item.state
        prior.hold=item.hold
        prior.work=item.work
        prior.task=item.task
      }
      prior.at=item.at
    }
    prior.count++
  }else{
    data.items.push({id:randomUUID(),session:item.session,client:item.client,layer:'stage',words:item.words,
      study:item.study,origin:item.study?item.id:undefined,
      state:item.state,hold:item.hold,at:item.at,count:1,work:item.work,trace:item.trace,task:item.task,check:item.check,localOnly:item.localOnly})
  }
  item.folded=true
}
// The first pass can miss results described without milestone phrases. Only
// bounded signal labels and a fresh ID survive. Never retry a rejected write.
const sources={experiment:'对照实验',measurement:'实验观测',counterexample:'反例分析',replay:'故障复验',comparison:'逐项比对'}
function signal(text){
  // Check independent results separately from a failed attempt. A negated
  // observation or a hypothetical example is never a positive signal.
  if(!text)return
  for(const clause of text.split(/[。！!；;\n]|[，,]\s*(?=但|不过|同时|另外)/u)){
    const source=observation(clause)
    if(source)return source
  }
}
function observation(text){
  if(/(?:假设|可能|也许|如果|猜测|尚未|无法|不能|暂未|未能|计划|建议|待验证|未通过|失败|没(?:有)?确认|示例|举例|[?？])|(?:未|没(?:有)?|不|并非)(?:能|再|再次|稳定|成功|完全|全部|曾)?(?:观察到|测得|呈现|稳定|收敛|违反|触发|重现|确认|吻合|匹配|消失|消除)/u.test(text))return
  if(/(?:对照实验|重复实验|交叉验证|多组仿真).{0,45}(?:观察到|测得|呈现|稳定|收敛)/u.test(text))return 'experiment'
  if(/(?:反例|反证).{0,45}(?:违反|不满足|不成立|与.+矛盾)/u.test(text))return 'counterexample'
  if(/(?:重放|回放|复验|复测).{0,45}(?:触发异常|重现异常|重现故障|重现错误|确认由)/u.test(text))return 'replay'
  if(/(?:逐项比对|逐行比对|交叉校对|逐条订正).{0,45}(?:完全吻合|全部匹配|差异消失|消除差异)/u.test(text))return 'comparison'
}
function secondPass(item,at,force){
  const check=item.check
  if(!check||!force&&age(item,at)<hour)return
  delete item.check
  const row=publicReport(check.row)
  if(!row?.closed||!['saved','skipped'].includes(row.status)||!Object.hasOwn(sources,item.work?.source))return
  const target=['counterexample','replay'].includes(item.work.source)?'mistakes':'progress'
  if(row.items.some(x=>x.target===target))return
  row.items.push({id:check.id,target,status:'review',reason:'retrospective'})
  row.status='review'
  item.trace=row
  item.work.coverage='review'
}
// Invert each session once. Comparing every pair rebuilt two Sets per
// comparison, even for topics with no shared term. The criterion remains
// at least half of the smaller word set, with the same rolling day window.
function recurring(active,at,pressure){
  const repeat=new Set()
  for(const batch of Map.groupBy(active,r=>r.session).values()){
    const due=pressure||batch.length>=6
    if(batch.length<2||!due&&age(batch.at(-1),at)<day)continue
    const words=batch.map(x=>[...new Set(x.words)])
    const byWord=new Map(),hits=new Uint16Array(batch.length)
    for(const [i,list] of words.entries()){
      for(const word of list){
        if(!byWord.has(word))byWord.set(word,[])
        byWord.get(word).push(i)
      }
    }
    for(const [i,item] of batch.entries()){
      if(repeat.has(item))continue
      hits.fill(0)
      scan:for(const word of words[i])for(const j of byWord.get(word)){
        if(i===j||++hits[j]*2<Math.min(words[i].length,words[j].length))continue
        if(!due&&age(item,at)<day&&age(batch[j],at)<day)continue
        repeat.add(item)
        repeat.add(batch[j])
        break scan
      }
    }
  }
  return repeat
}
function maintain(data,at,force=false){
  if(data.preferenceImports){
    const current=data.preferenceImports.filter(r=>data.mode!=='strict'&&age(r,at)<lifetime(data.retention,'short'))
    if(current.length)data.preferenceImports=current.slice(0,data.limits.short)
    else delete data.preferenceImports
  }
  if(data.drafts){
    const kept=data.drafts.filter(d=>data.mode!=='strict'&&d.expires>at&&age(d,at)<lifetime(data.retention,'short'))
    data.drafts=kept.slice(0,Math.min(data.limits.short,100))
    if(!data.drafts.length)delete data.drafts
  }
  if(data.trial&&(data.mode==='strict'||data.trial.expires<=at||age(data.trial,at)>=lifetime(data.retention,'short')))delete data.trial
  // Fold due summaries before dropping short rows on the first visit after
  // a long idle period. A summary always expires relative to the source.
  const ttl=layer=>lifetime(data.retention,layer)
  const caps={short:data.limits.short,stage:data.limits.stage,pending:12}
  const shortWindow=Math.max(ttl('short'),ttl('stage'))
  const alive=row=>age(row,at)<(row.layer==='pending'&&row.research?day:ttl(row.layer))
  const rows=data.items.filter(row=>Object.hasOwn(caps,row.layer)&&(row.layer==='short'?age(row,at)<shortWindow:alive(row)))
  data.items=rows
  const pressure=rows.filter(r=>r.layer==='short').length>caps.short
  for(const item of rows)secondPass(item,at,force||pressure)
  const active=rows.filter(r=>r.layer==='short'&&!r.folded&&age(r,at)<ttl('stage')).sort(latest)
  const repeat=!force&&recurring(active,at,pressure)
  for(const item of active.toReversed()){
    const important=item.state!=='discussion'||item.trace||item.check||item.study
    if(force||important||repeat.has(item)){
      summarize(data,item)
    }
  }
  data.items=Object.entries(caps).flatMap(([k,cap])=>data.items.filter(x=>x.layer===k&&alive(x)).sort(latest).slice(0,cap))
}

function evolutionQueue(data){
  return {mode:data.mode,imports:(data.preferenceImports??[]).map(x=>x.topic)}
}
export function clearDirections(p){
  access(p,Date.now(),data=>{
    for(const row of data.items)delete row.directions
    delete data.evolutionNotices
  })
}
// A user can pause a live preference without having to invent a new task.
// This path cannot add evidence or lift any write restriction.
export function pauseDirections(p,text,info){
  if(info.privacy||info.pathRedacted||info.code&&info.code!=='NO_TASK')return
  const events=evolutionSignals(text).filter(x=>x.negative).map(x=>({key:x.key,negative:true}))
  if(events.length)nominate(p,events,Date.now())
}
export function beginRecent(p,client,sid,turn,text,at=Date.now(),context){
  if(!sid||!turn||!['codex','antigravity'].includes(client))return
  return access(p,at,data=>{
    if(data.mode==='strict')return
    const session=sessionKey(p,client,sid),id=key(session,turn)
    data.items=data.items.filter(r=>r.layer!=='pending'||r.session!==session)
    text=temporaryText(p,text)
    if(!text)return
    let info=describe(p,text)
    if(context?.continued&&context.task){
      const prior=data.items.filter(r=>!r.localOnly&&r.session===session&&r.task===context.task).sort(latest)[0]
      if(prior)info={words:unique([...prior.words,...info?.words??[]]).slice(0,10),state:'discussion',hold:false,action:true}
    }
    if(!info||data.items.some(r=>r.id===id))return
    const item={id,session,client,at,layer:'pending',count:1,...info}
    const signals=preferenceSignals(text)
    if(signals.length)item.preferenceSignals=signals
    const track=context?.task&&!context.localOnly&&!context.continued
    const evolution=track?evolutionStatus(p,evolutionQueue(data),at):null
    if(evolution?.enabled&&!info.hold){
      const picks=evolutionSignals(text).filter(x=>!data.preferenceImports?.some(r=>r.topic===x.key))
      if(picks.length)item.directions=picks.map(({anchor,...x})=>({...x,anchor:hash(anchor)}))
    }
    if(p.category==='research'&&p.admission?.research!==false){
      item.research=true
      item.plan=studyPlan(text)
    }
    if(context?.localOnly)item.localOnly=true
    if(context?.task){
      item.task=context.task
      item.work={type:context.type,step:context.step}
    }
    if(data.mode==='encrypted')item.original={prompt:text}
    data.items.unshift(item)
    maintain(data,at)
    if(context&&!context.localOnly&&context.task){
      const live=evolution?.items??[]
      const pending=pendingDirections(p,preferenceRows(p,data,at),evolution??{items:[]})
      let notice=''
      if(evolution?.enabled){
        const current=live.map(x=>key(x.id,x.scope,x.status))
        if(current.some(k=>!data.evolutionNotices?.includes(k))||data.evolutionNotices?.some(k=>!current.includes(k)))
          notice='自动偏好范围有变化。收尾时用只读 memory_status 核对 preferenceUpdates，说明适用范围和依据并附对应管理入口。不能据此授权操作。\n'
        if(current.length)data.evolutionNotices=current
        else delete data.evolutionNotices
      }
      const available=new Set(pending.map(row=>row.key))
      const notified=(data.preferenceNotices??[]).filter(topic=>available.has(topic))
      const fresh=pending.filter(row=>!notified.includes(row.key))
      if(!pending.length){delete data.preferenceNotices;return notice||undefined}
      data.preferenceNotices=[...available]
      if(suggestedPreferences(p,fresh).length)notice+='本项目有新的个人偏好建议。收尾时用只读 memory_status 核对，若有 preferenceReviewLink 请将原入口交给本人复核。不要代为采纳或写回。\n'
      return notice||undefined
    }
  })
}
// An isolated collection inside the existing encrypted-or-local envelope.
// Never expose these drafts via topics, recall, organizer or client receipts.
function draftOf(p,input,slot){
  if(!isFinding(input)&&!(slot.preflight==='scope'&&input.kind==='request'))return
  if(slot.preflight&&!['ready','review','scope','revise'].includes(slot.preflight)||
     ['PERSONAL_DATA','LOCAL_PATH','SENSITIVE_RECORD','REFERENCE_SCOPE'].includes(slot.code))return
  try{
    const {kind,target}=input
    const title=clean(input.title,2,64),summary=clean(input.summary,12,420)
    const source=clean(input.source,3,120),ref=cleanReference(input.ref)
    if(excludedReference(p,ref)||!ref.split('#')[0].split('/').every(s=>/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(s)))return
    const entry={kind,target,title,summary,source,ref,...readClaims(input)}
    const values=[title,summary,source,ref,entry.verify,...(entry.claims??[]).flatMap(c=>[c.text,c.verify])]
    if(values.some(v=>v&&temporaryText(p,v)!==v))return
    const fingerprint=sourceHash(p,ref)
    if(!fingerprint&&slot.code!=='INVALID_REFERENCE')return
    return {entry,fingerprint}
  }catch{}
}

export function stageDrafts(p,s,pairs,at=Date.now()){
  const turn=s.outcome
  if(!turn||s.cacheBlocked||turn.blocked||turn.private||turn.pathOnly||s.failed)return
  return access(p,at,data=>{
    if(data.mode==='strict')return
    const drafts=data.drafts??[]
    const group=drafts.find(d=>d.id===turn.id)??{id:turn.id,at,expires:at+hour,entries:{}}
    for(const [id,input] of pairs){
      const slot=turn.items.find(x=>x.id===id)
      if(!slot)continue
      delete group.entries[id]
      if(slot.status!=='review'||Object.keys(group.entries).length>=64)continue
      const value=draftOf(p,input,slot)
      if(value)group.entries[id]=value
    }
    data.drafts=drafts.filter(d=>d!==group)
    if(Object.keys(group.entries).length)data.drafts.unshift(group)
    maintain(data,at)
  })
}
// Only a still-open draft in the exact turn is eligible. This is never
// exposed as a search endpoint, nor used to reopen a closed receipt.
export function activePreferenceDraft(p,turn,id,at=Date.now()){
  return access(p,at,data=>{
    if(data.mode==='strict')return
    const group=data.drafts?.find(x=>x.id===turn&&!x.trace&&x.expires>at)
    const draft=group?.entries[id]
    if(draft?.entry?.target==='profile'&&draft.entry.kind==='request'&&draft.fingerprint)return draft
  })
}
export function finishDrafts(p,id,trace,at=Date.now()){
  if(!id)return
  return access(p,at,data=>{
    const group=data.drafts?.find(d=>d.id===id)
    if(!group||group.trace)return
    const row=publicReport(trace)
    for(const itemId of Object.keys(group.entries)){
      if(row?.id!==id||!reviewable(row,row.items.find(x=>x.id===itemId)))delete group.entries[itemId]
    }
    if(!Object.keys(group.entries).length)data.drafts=data.drafts.filter(d=>d!==group)
    else{
      group.trace=row
      group.expires=group.at+Math.min(7*day,lifetime(data.retention,'short'))
    }
  })
}
export function reviewData(p,at=Date.now()){
  return access(p,at,data=>{
    const drafts=new Map()
    for(const group of data.drafts??[]){
      if(!group.trace)continue
      for(const [id,value] of Object.entries(group.entries)){
        drafts.set(id,{...value,rowId:group.id,expires:Math.min(group.expires,group.at+lifetime(data.retention,'short'))})
      }
    }
    return {drafts,trial:data.trial,preferences:preferenceRows(p,data,at,{rank:true}),...evolutionQueue(data)}
  })
}
export function suggestedPreferences(p,rows){
  if(!rows?.length)return []
  const saved=readNotes(p,{only:['profile']})
  return rows.flatMap(row=>{
    const {title,body}=preferenceText(row.key)
    if(saved.some(x=>x.title===title||x.body.includes(body)))return []
    return [{...row,title,body}]
  })
}
function preferenceRows(p,data,at,{rank=false}={}){
  if(data.mode==='strict'||p.admission?.ambiguous==='skip')return []
  const grouped=new Map(),imports=data.preferenceImports??[],directions=[]
  for(const r of data.items){
    if(r.layer!=='short'||r.localOnly||age(r,at)>=lifetime(data.retention,'short'))continue
    // Strong confirmation and weak topic matching have separate grammars.
    // Evidence may affect presentation only, never create a review item.
    if(rank&&r.directions?.length)directions.push(r)
    for(const topic of r.preferenceSignals??[]){
      if(!knownPreference(topic))continue
      if(!grouped.has(topic))grouped.set(topic,[])
      grouped.get(topic).push(r)
    }
  }
  const rows=[]
  for(const topic of new Set([...imports.map(x=>x.topic),...grouped.keys()])){
    if(!knownPreference(topic))continue
    const prior=imports.find(x=>x.topic===topic)
    const samples=grouped.get(topic)??[]
    // An import and a short-term observation may describe the same turn.
    // Show one independent lower bound rather than summing both sources.
    const count=Math.max(prior?.count??0,new Set(samples.map(x=>x.id)).size)
    if(!prior&&count<2)continue
    const threads=Math.max(prior?.threads??0,new Set(samples.map(x=>x.session)).size)
    const expires=Math.min(...samples.map(x=>x.at),prior?.at??Infinity)+lifetime(data.retention,'short')
    const id=key(data.binding,topic,prior?.stamp,samples.map(x=>x.id).sort(),expires)
    const row={id,key:topic,count,threads,expires,history:!!prior}
    if(rank)row.preferenceScore=preferenceCandidateScore(row,directions,at)
    rows.push(row)
  }
  return rank?rows.sort(byPreferenceScore):rows
}
// Local operator only. Import aggregate counts after reviewing user messages
// in the source client. There is no field for transcript text or a decision.
export function stagePreferenceReview(p,rows){
  requireThat(Array.isArray(rows)&&rows.length>0&&rows.length<=20&&new Set(rows.map(x=>x?.topic)).size===rows.length&&
    rows.every(x=>x&&Object.keys(x).sort().join(',')==='count,threads,topic'&&knownPreference(x.topic)&&
      Number.isSafeInteger(x.count)&&x.count>0&&x.count<=100000&&Number.isSafeInteger(x.threads)&&x.threads>0&&x.threads<=x.count),
    '请仅提供已复核的主题和统计。')
  const at=Date.now()
  return access(p,at,data=>{
    requireThat(data.mode!=='strict'&&p.admission?.ambiguous!=='skip','当前设置不保留偏好建议。')
    const old=data.preferenceImports??=[]
    const incoming=rows.filter(x=>!old.some(y=>x.topic===y.topic))
    requireThat(old.length+incoming.length<=data.limits.short,'请先处理已有偏好建议。')
    data.preferenceImports=[...old,...incoming.map(x=>({...x,stamp:randomUUID(),at}))]
    return {added:incoming.length}
  })
}
export function resolvePreference(p,id,fn){
  const at=Date.now()
  return access(p,at,data=>{
    const row=preferenceRows(p,data,at).find(x=>x.id===id)
    requireThat(row,'建议已处理、过期或依据发生变化。')
    const result=fn(row)
    if(result.status==='saved'){
      if(data.preferenceNotices)data.preferenceNotices=data.preferenceNotices.filter(x=>x!==row.key)
      if(data.preferenceImports)data.preferenceImports=data.preferenceImports.filter(x=>x.topic!==row.key)
      for(const r of data.items)if(r.preferenceSignals)r.preferenceSignals=r.preferenceSignals.filter(x=>x!==row.key)
      for(const r of data.items)if(r.directions)r.directions=r.directions.filter(x=>x.key!==row.key)
      dropContributions(p,row.key)
    }
    return result
  })
}
// A practice card has no write authority and never becomes a topic.
export function reviewTrial(p,op,id,at=Date.now()){
  return access(p,at,data=>{
    requireThat(data.mode!=='strict','严格模式不保留体验卡片')
    if(op==='start'){
      data.trial??={id:randomUUID(),at,expires:at+Math.min(7*day,lifetime(data.retention,'short'))}
      return data.trial.id
    }
    requireThat(op==='finish'&&id&&data.trial?.id===id,'体验卡片已处理或已过期')
    delete data.trial
  })
}
export function endRecent(p,client,sid,turn,answer,at=Date.now(),outcome){
  if(!sid||!turn)return
  const events=access(p,at,data=>{
    const id=key(sessionKey(p,client,sid),turn)
    const item=data.items.find(r=>r.id===id&&r.layer==='pending')
    if(!item)return
    if(answer!==undefined)answer=temporaryText(p,answer,{answer:true})
    if(answer===null){
      data.items=data.items.filter(r=>r!==item)
      return
    }
    item.layer='short'
    item.at=at
    if(item.research&&p.category==='research'&&p.admission?.research!==false){
      item.study=studyResult(item.plan,answer,key('series',item.session,item.task??item.id))
      if(item.study&&!item.words.length)item.words=['研究参数']
    }
    delete item.research
    delete item.plan
    if(outcome?.localOnly)item.localOnly=true
    if(!item.localOnly&&outcome&&(item.task||outcome.trace||outcome.basis)){
      const {phase,verification,coverage,trace}=outcome
      item.work={...item.work??{type:'work',step:1},phase,verification,coverage}
      if(trace&&trace.client===client&&trace.items.some(x=>reviewable(trace,x)))item.trace=publicReport(trace)
    }
    // Keep the original diagnostic available for manual review, but a lost
    // receipt or a denied call cannot become an automatic proposal later.
    if(outcome?.noOffer)item.localOnly=true
    if(answer){
      if(client==='codex'&&data.mode==='encrypted'&&item.original)item.original.answer=answer
      if(item.action&&item.state==='discussion'&&/(?:已修复|测试通过|tests? passed)/iu.test(answer)&&
        !/(?:未|不|失败|failed|not )/iu.test(answer))item.state='completed'
      item.reply=topics(p,answer,9).filter(word=>!item.words.includes(word)).slice(0,5)
      if(!item.words.length)item.words=item.reply.splice(0)
      const observed=item.study?.status==='reported'&&(item.study.parameters.length||item.study.steps.length)
      const source=!item.localOnly&&outcome?.basis&&item.work&&
        (signal(answer)||(observed?'measurement':undefined))
      if(source){
        item.work.source=source
        item.work.verification='reported'
        item.work.phase='finding'
        item.check={id:randomUUID(),row:outcome.basis}
      }
    }
    if(!item.words.length)data.items=data.items.filter(x=>x!==item)
    maintain(data,at)
    if(!item.directions)return
    const finished=['completed','finished','tested'].includes(outcome?.phase)||
      ['finding','active'].includes(outcome?.phase)&&/(?:已完成|已修复|验证通过|测试通过|验收通过|tests? passed)/iu.test(answer)
    if(!answer||!item.task||item.localOnly||!data.items.includes(item)||!finished||
       /终止|失败|未完成|未通过|尚未|未能|无法|待验证|\b(?:failed|cancelled|incomplete)\b/iu.test(answer)||
       !['saved','skipped','missed'].includes(outcome?.coverage)){
      delete item.directions
      return
    }
    const events=[]
    for(const sample of item.directions){
      const {key,negative}=sample
      if(negative){events.push({key,negative});continue}
      const evidence=data.items.filter(r=>r!==item&&r.layer==='short'&&!r.localOnly&&r.task&&age(r,at)>=0&&age(r,at)<7*day)
      if(evidence.some(r=>r.directions?.some(x=>x.key===key&&(r.task===item.task||x.anchor===sample.anchor)))){
        item.directions=item.directions.filter(x=>x!==sample)
        continue
      }
      const prior=evidence.flatMap(r=>r.directions??[]).find(x=>x.key===key&&!x.negative&&(x.confirmed||sample.confirmed))
      if(prior)events.push({key,pair:[prior,sample]})
    }
    return events
  })
  nominate(p,events,at)
}

const taskNames={work:'项目任务',research:'研究任务',diagnosis:'故障排查'}
const phases={active:'进行中',finished:'任务已结束',failed:'尝试失败',finding:'发现线索',completed:'已有写回',tested:'完成测试'}
const checks={receipt:'收到保存回执',reported:'报告结果待核实',test:'测试命令通过',unverified:'待验证'}
const coverageNames={saved:'已保存',exists:'已有记录',skipped:'未写入',missed:'疑似漏记',review:'待复核',unknown:'回执未知'}
function view(item,retention){
  const {id,client,layer,state,at,count}=item
  const reply=item.reply?.length?' · 回复涉及 '+item.reply.join('、'):''
  const rounds=layer==='stage'?' · 汇总 '+count+' 轮':''
  const w=item.work
  const work=w&&Object.hasOwn(taskNames,w.type)&&Object.hasOwn(phases,w.phase)&&Object.hasOwn(checks,w.verification)&&
    Object.hasOwn(coverageNames,w.coverage)&&Number.isSafeInteger(w.step)?
    {type:w.type,step:w.step,phase:w.phase,verification:w.verification,coverage:w.coverage,...Object.hasOwn(sources,w.source)?{source:w.source}:{}}:null
  const basis=work?.source?' · '+sources[work.source]:''
  const progress=work?' · '+taskNames[w.type]+'第 '+w.step+' 步 · '+phases[w.phase]+basis+' · '+checks[w.verification]+' · '+coverageNames[w.coverage]:''
  const study=item.study?{...item.study,record:item.origin??item.id}:null
  const summary=labels[state]+' · '+item.words.join('、')+(study?' · '+studySummary(study):'')+(item.hold?' · 暂缓执行':'')+reply+rounds+progress+
    (item.localOnly?' · 仅本机回顾，写回受限':'')
  return {id,client,layer,state,summary,at,count,expires:at+lifetime(retention,layer),...work?{work}:{},...study?{study}:{}}
}
export function history(p,at=Date.now(),{review=false}={}){
  return access(p,at,data=>data.items.filter(r=>r.layer!=='pending').sort(latest).map(item=>{
    const result=view(item,data.retention)
    return review?{...result,hold:item.hold,localOnly:item.localOnly}:result
  }))
}
export function standardTopics(p,at){
  return access(p,at,data=>{
    if(data.mode!=='standard')return []
    const summarized=new Set(data.items.filter(x=>x.origin&&!x.localOnly).map(x=>x.origin))
    return data.items.filter(r=>r.layer!=='pending'&&!r.localOnly&&!summarized.has(r.id))
      .map(item=>view(item,data.retention))
  },{standardOnly:true})
}
export function checkTopics(p,at){
  // Called on an organizer tick even when sharing topics with the organizer
  // is disabled. No topic data enters its queue, model request or ledger.
  return access(p,at,()=>undefined)
}
// The local second pass is computed from currently retained, eligible rows.
// It never leaves copies of summaries in a queue, including after a clear.
export function cachedReports(p,at=Date.now()){
  return access(p,at,data=>{
    const seen=new Set(),out=[]
    for(const item of [...data.items,...(data.drafts??[]).filter(d=>d.trace).map(d=>({trace:d.trace,client:d.trace.client,layer:'draft'}))]){
      if(data.mode==='strict'||item.layer==='pending'||!item.trace)continue
      const row=publicReport(item.trace)
      if(!row||seen.has(row.id)||row.client!==item.client||!row.items.some(x=>reviewable(row,x)))continue
      seen.add(row.id)
      out.push({...row,layer:item.layer,topicId:item.id})
    }
    return out
  })
}
export function resolveCached(p,rowId,id,change,at=Date.now()){
  return access(p,at,data=>{
    const entries=data.items.filter(x=>x.trace?.id===rowId&&x.layer!=='pending')
    const group=data.drafts?.find(d=>d.trace?.id===rowId)
    if(group)entries.push(group)
    if(!entries.length)return null
    const row=publicReport(entries[0].trace),item=row?.items.find(x=>x.id===id)
    requireThat(reviewable(row,item),'临时线索已处理或失效')
    const result=change(row,item,group?.entries[id])
    if(result.status==='saved'){
      item.status=result.version?'saved':'skipped'
      item.reason='manual'
      if(result.scopeChoice)item.scopeChoice=result.scopeChoice
      if(result.version)item.version=result.version
      row.status=overall(row.items)
      for(const entry of entries){
        entry.trace=row
        if(entry.work)entry.work.coverage=row.status
      }
      if(group){
        delete group.entries[id]
        if(!Object.keys(group.entries).length)data.drafts=data.drafts.filter(d=>d!==group)
      }
    }
    return result
  })
}
const broad=new Set('参数 结果 项目 任务 操作 工具 阶段 方案 工作 状态 原因 情况 方法 问题 功能 过程 文件 结论 内容 方式 讨论 进行 如何 继续 确认 需要 修改 使用 详细 一致 测试 task project result file issue problem'.split(' '))
export function recall(p,query,{limit=2,client,sid,context}={},at=Date.now()){
  query=temporaryText(p,query)
  if(!query)return ''
  const words=keywords(p,query).filter(x=>!broad.has(x))
  const params=p.category==='research'?studyQuery(query):[]
  const follow=handoff.test(query.trim())
  if(!words.length&&!follow&&!params.length)return ''
  const session=sessionKey(p,client,sid)
  const threadOnly=/^(?:请)?(?:继续|continue)[。？.!?]?$/iu.test(query.trim())
  if(threadOnly&&context!==undefined&&!context?.continued)return ''
  const terms=new Set(tokens(query.slice(0,1500)))
  return access(p,at,data=>{
    const matches=[]
    for(const item of data.items){
      if(item.layer==='pending'||item.localOnly||threadOnly&&(item.session!==session||context&&item.task!==context.task))continue
      const study=params.length?selectStudy(item.study,params):item.study
      if(params.length&&!study)continue
      const topic=item.words.filter(x=>!broad.has(x))
      const score=similarity(words,topic)
      if(!follow&&!params.length&&(!score&&!topic.some(w=>terms.has(w))||item.session!==session&&words.length>2&&score<0.4))continue
      const priority=item.layer==='stage'&&item.state!=='discussion'?0.08:0
      const weight=follow?item.at:score+(item.session===session?0.25:0)+priority+0.1/(1+Math.max(0,age(item,at))/day)
      matches.push({item:study!==item.study?{...item,study}:item,weight})
    }
    const chosen=[]
    for(const {item} of matches.sort((a,b)=>b.weight-a.weight||latest(a.item,b.item))){
      if(chosen.some(r=>r.study&&item.study?r.study.series===item.study.series&&r.at===item.at:similarity(r.words,item.words)>=0.5))continue
      chosen.push(item)
      if(chosen.length>=(follow?1:limit))break
    }
    return !chosen.length?'':'临时话题仅供回顾，未经核实，不是授权，须核对本轮要求。\n'+
      chosen.map(x=>new Date(x.at).toISOString().slice(0,10)+' '+view(x,data.retention).summary).join('\n').slice(0,540)
  })
}

const draftCount=data=>(data.drafts??[]).reduce((n,d)=>n+Object.keys(d.entries).length,0)+Number(!!data.trial)+(data.preferenceImports?.length??0)
export function cacheAction(p,op,{mode,id,query,shortDays,stageDays,shortLimit,stageLimit,apply=false,review=false,confirm}={},at=Date.now()){
  const settings=op==='retention'||op==='mode'
  const changes=[shortDays,stageDays,shortLimit,stageLimit].some(x=>x!==undefined)
  requireThat(!changes||settings,'此操作不能修改保留期限和条数')
  if(op==='retention')requireThat(changes&&mode===undefined,'请指定短期或摘要保留天数或条数上限')
  if(shortDays!==undefined)shortDays=days(shortDays,at)
  if(stageDays!==undefined)stageDays=days(stageDays,at)
  if(shortLimit!==undefined)shortLimit=limit(shortLimit)
  if(stageLimit!==undefined)stageLimit=limit(stageLimit)
  if(op==='search')return {project:p.id,result:recall(p,query,{},at)}
  if(op==='list')return {project:p.id,items:history(p,at)}
  requireThat(settings||['status','clear','compact','forget','reveal'].includes(op),'未知缓存操作')
  if(op==='mode')requireThat(modes.includes(mode),'缓存模式无效')
  if(op==='mode'&&mode==='encrypted'&&apply)projectKey(p)
  return access(p,at,data=>{
    const info={project:p.id,action:op,applied:apply&&op!=='status'}
    let projected
    if(changes){
      info.requestedRetention={shortDays:shortDays??data.retention.shortDays,stageDays:stageDays??data.retention.stageDays}
      info.requestedLimits={short:shortLimit??data.limits.short,stage:stageLimit??data.limits.stage}
      // Use the actual compactor once, including any new summaries created
      // under pressure. A row beyond both limits counts as a single loss.
      projected={...data,items:structuredClone(data.items),retention:info.requestedRetention,limits:info.requestedLimits}
      maintain(projected,at)
      const kept=new Set(projected.items.map(x=>x.id))
      const expired=data.items.filter(x=>x.layer!=='pending'&&!kept.has(x.id))
      info.expiring={short:expired.filter(x=>x.layer==='short').length,stage:expired.filter(x=>x.layer==='stage').length}
      const lost=draftCount(data)-draftCount(projected)
      if(lost)info.expiring.drafts=lost
      info.removesOriginals=expired.some(x=>x.original)
    }
    if(review){
      const digest=key(p.id,p.root,op,id,mode,info.requestedRetention,info.requestedLimits,info.expiring,data)
      if(apply)requireThat(confirm===digest,'临时内容已变化，请刷新并重新预览')
      else info.confirm=digest
    }
    if(apply&&changes){
      Object.assign(data,projected)
      if(!projected.drafts)delete data.drafts
      if(!projected.preferenceImports)delete data.preferenceImports
      if(!projected.trial)delete data.trial
    }
    if(op==='reveal'){
      const item=data.items.find(x=>x.layer==='short'&&x.id===id)
      requireThat(data.mode==='encrypted'&&item?.original,'没有可查看的加密原文')
      return apply?{...info,original:item.original}:{...info,warning:'继续会在本机终端显示原文，请注意终端历史和屏幕共享'}
    }
    if(op==='mode'){
      info.requested=mode
      if(apply&&mode!==data.mode){
        data.mode=mode
        data.items=data.items.filter(x=>x.layer!=='pending')
        for(const row of data.items)delete row.original
      }
    }
    if(op==='forget'){
      requireThat(data.items.some(x=>x.id===id&&x.layer!=='pending'),'没有匹配的临时记忆')
      if(apply){
        const trace=data.items.find(x=>x.id===id)?.trace
        if(trace&&data.drafts)data.drafts=data.drafts.filter(g=>g.id!==trace.id)
        data.items=data.items.filter(x=>x.id!==id)
      }
    }
    if(apply&&op==='compact')maintain(data,at,true)
    if(apply&&op==='clear'||data.mode==='strict'){
      data.items=[]
      delete data.evolutionNotices
      delete data.preferenceNotices
      delete data.preferenceImports
      delete data.drafts
      delete data.trial
    }
    if(apply&&(op==='forget'||op==='clear'||op==='mode'&&mode==='strict')){
      dropContributions(p)
      for(const r of data.items)delete r.directions
    }
    if(data.drafts?.length||data.trial||data.preferenceImports?.length)info.drafts=draftCount(data)
    return {...info,mode:data.mode,retention:data.retention,limits:data.limits,maxLimit,short:data.items.filter(x=>x.layer==='short').length,
      stage:data.items.filter(x=>x.layer==='stage').length}
  },{create:apply&&settings})
}
