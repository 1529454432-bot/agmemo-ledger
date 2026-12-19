import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {deflateSync,inflateSync} from 'node:zlib'
import {DatabaseSync} from 'node:sqlite'
import {hash,projects,readSource,requireThat,safeText,trustedPath,types} from './base.mjs'
import {databaseFile} from './store.mjs'
import {parseFile,restrictedNote} from './notes.mjs'

export const digest=(...parts)=>hash(JSON.stringify(parts))
export const binding=p=>digest('organize-v1',p.id,p.root)
export const noteKey=(p,r)=>digest(binding(p),r.file,r.date,r.title,cleanBody(r.body)).slice(0,24)
// Stable across Markdown line movement. Used both by the trusted writer
// and the global screen so a save cannot grant access to a neighbour.
export const assessmentKey=(p,r)=>hash([p.id,r.file,r.date,r.title,cleanBody(r.body)].join('\0'))
export function registered(p){
  const live=projects(p.base).find(x=>x.id===p.id&&x.root===p.root)
  requireThat(live,'项目绑定已更改，请重新连接')
  return live
}
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const source=(p,file)=>{
  requireThat(types.some(t=>file==='memory/'+t+'.md'),'版本来源无效')
  trustedPath(p.root,'memory','directory')
  return trustedPath(p.root,file)
}

// Transactions are short and synchronous. Never hold one over an inference,
// a child process, or a user review. The rebuildable search DB is separate.
export function ledger(p,fn,create=true,{readOnly=false}={}){
  const dir=path.dirname(databaseFile(p)),file=path.join(dir,'organize.sqlite')
  for(const folder of [path.dirname(dir),dir]){
    if(!exists(folder)){
      if(!create)return fn(null)
      fs.mkdirSync(folder,{recursive:true,mode:0o700})
    }
    trustedPath(p.base,folder,'directory')
  }
  if(!create&&!exists(file))return fn(null)
  for(const ext of ['','-journal','-wal','-shm'])if(exists(file+ext))trustedPath(p.base,file+ext)
  const db=new DatabaseSync(file,{timeout:readOnly?100:1500,allowExtension:false,readOnly})
  try{
    if(readOnly){
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN')
      requireThat(db.prepare("SELECT v FROM meta WHERE k='binding'").get()?.v===binding(p),'整理库与项目不匹配')
      return fn(db)
    }
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE')
    db.exec('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT NOT NULL)')
    const bind=db.prepare("SELECT v FROM meta WHERE k='binding'").get()
    if(!bind){
      requireThat(!db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name!='meta'").get(),'整理库缺少项目绑定')
      db.prepare("INSERT INTO meta VALUES('binding',?)").run(binding(p))
    }else requireThat(bind.v===binding(p),'整理库与项目不匹配')
    db.exec('CREATE TABLE IF NOT EXISTS revisions(id TEXT UNIQUE, at INTEGER, op TEXT, actor TEXT, file TEXT, title TEXT, prior TEXT, next TEXT, delta BLOB, checksum TEXT, done INTEGER)')
    const result=fn(db)
    requireThat(!result?.then,'整理操作必须在本地事务内完成')
    db.exec('COMMIT')
    return result
  }finally{db.close()}
}
export function get(db,k,fallback){
  const str=db?.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v
  return str===undefined?fallback:JSON.parse(str)
}
export function put(db,k,data){
  requireThat(k!=='binding','项目绑定不可修改')
  db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(k,JSON.stringify(data))
}
const fields='id,at,op,actor,file,title,prior,next'
function recover(p,db,locked=false){
  if(!locked&&exists(path.join(p.root,'memory','.agent-memory.lock')))return
  for(const r of db.prepare('SELECT id,file,prior,next FROM revisions WHERE done=0').all()){
    const actual=hash(readSource(source(p,r.file)))
    if(actual===r.next)db.prepare('UPDATE revisions SET done=1 WHERE id=?').run(r.id)
    else if(actual===r.prior)db.prepare('DELETE FROM revisions WHERE id=?').run(r.id)
    else throw Error('写入中断后原文已变化，需复核版本记录')
  }
}
// Store the exact inverse splice for a byte-identical rollback, plus only
// the touched sections and their nearest surviving anchors. Later unrelated
// edits can then survive an undo without retaining two whole file images.
function deltaFor(p,file,before,after){
  let start=0,tail=0
  const shortest=Math.min(before.length,after.length)
  while(start<shortest&&before[start]===after[start])start++
  while(tail<shortest-start&&before.at(-1-tail)===after.at(-1-tail))tail++
  const previous=split(p,file,before).sections,current=split(p,file,after).sections
  const pending=new Map()
  for(const text of current)pending.set(text,(pending.get(text)||0)+1)
  const removed=[],anchors=[]
  let anchor=null
  for(let i=previous.length-1;i>=0;i--){
    const text=previous[i]
    if(pending.get(text)){
      pending.set(text,pending.get(text)-1)
      anchor=hash(text)
    }else{
      removed.unshift(text)
      anchors.unshift({i,anchor})
    }
  }
  const added=current.filter(text=>{
    if(!pending.get(text))return false
    pending.set(text,pending.get(text)-1)
    return true
  })
  const splice={start,length:after.length-start-tail,replace:before.slice(start,before.length-tail)}
  return deflateSync(JSON.stringify({splice,removed,anchors,added}))
}
const checksum=(p,id,file,prior,next,delta)=>digest(binding(p),id,file,prior,next,hash(delta))
// Persist before rename. Both hashes identify which side survived a crash.
export function versionedReplace(p,now,tmp,{actor='manager',op='edit',title}){
  const {file}=now.result
  const id=randomUUID(),prior=hash(now.current),next=hash(now.content)
  requireThat(prior!==next,'正文没有变化')
  const delta=deltaFor(p,file,now.current,now.content)
  ledger(p,db=>{
    recover(p,db,true)
    if(now.baseline){
      const {key,stamp}=now.baseline
      const queue=get(db,'queue',{})
      queue.checks??={}
      queue.checks[key]={base:stamp,current:stamp,checked:0,concerns:[]}
      put(db,'queue',queue)
    }
    db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?,?,?,?,?,?,0)').run(id,Date.now(),op,actor,file,title||op,
      prior,next,delta,checksum(p,id,file,prior,next,delta))
  })
  requireThat(source(p,file)===now.location&&readSource(now.location)===now.current,'文件已被修改，请重新核对')
  fs.renameSync(tmp,now.location)
  // A durable pending row already exists. Never report a failed write merely
  // because another process temporarily prevented updating the receipt.
  try{ledger(p,db=>db.prepare('UPDATE revisions SET done=1 WHERE id=?').run(id))}catch{}
  return id
}
export function versions(p){
  return ledger(p,db=>{
    if(!db)return []
    recover(p,db)
    return db.prepare('SELECT '+fields+' FROM revisions WHERE done=1 ORDER BY rowid DESC').all()
  },false)
}
function revision(p,id){
  return ledger(p,db=>{
    if(db)recover(p,db)
    const row=db?.prepare('SELECT * FROM revisions WHERE done=1 AND id=?').get(id)
    requireThat(row,'版本不存在或不属于当前项目')
    requireThat(row.checksum===checksum(p,id,row.file,row.prior,row.next,row.delta),'版本校验失败')
    const diff=JSON.parse(inflateSync(row.delta,{maxOutputLength:8*1024*1024}).toString('utf8'))
    for(const text of [...diff.removed,...diff.added])safeText(text)
    return {...row,...diff}
  },false)
}

const footer=/\n+最近整理\s+\d{4}-\d\d-\d\d。?\s*$/u
export const cleanBody=s=>s.replace(footer,'').trim()
function split(p,file,text){
  const rows=parseFile(p,file,text),lines=text.split(/\r?\n/)
  const head=lines.slice(0,rows.length?rows[0].line-1:lines.length).join('\n')
    .replace(footer,'').replace('<!-- agent-memory:empty -->','').trimEnd()
  const tail=text.match(footer)?.[0].trim()||''
  const sections=rows.map((r,i)=>lines.slice(r.line-1,rows[i+1]?rows[i+1].line-1:lines.length).join('\n').replace(footer,'').trimEnd())
  return {head,tail,sections}
}
export function rebuild(p,file,current,change){
  const {head,tail,sections}=split(p,file,current)
  const rows=parseFile(p,file,current)
  const next=change(rows,sections)
  const content=([head,...(next.length?next:['<!-- agent-memory:empty -->']),tail].filter(Boolean).join('\n\n')+'\n')
    .replaceAll('\n',current.includes('\r\n')?'\r\n':'\n')
  safeText(content)
  requireThat(Buffer.byteLength(content)<=1024*1024&&parseFile(p,file,content,true).length===next.length,'请检查小节数量、来源或文件长度')
  return content
}
export function versionDetail(p,id){
  const r=revision(p,id),{removed,added}=r
  return {id,file:r.file,removed,added}
}
// Invert just the sections touched by the revision. If a section has since
// changed, do not overwrite it or guess which one the user meant.
export function undoPlan(p,id){
  const r=revision(p,id),file=r.file,location=source(p,file),current=readSource(location)
  const {removed,added,anchors,splice}=r
  // A rollback must restore the exact revision. Refuse a replacement that
  // would also revoke a local restriction. Deleting a note is still allowed.
  if(removed.length&&added.length&&parseFile(p,file,added.join('\n\n')).some(restrictedNote))
    requireThat(parseFile(p,file,removed.join('\n\n')).every(restrictedNote),'回滚会移除“仅限本项目”限制，请在编辑中恢复正文')
  let content
  if(hash(current)===r.next){
    content=current.slice(0,splice.start)+splice.replace+current.slice(splice.start+splice.length)
    requireThat(hash(content)===r.prior,'恢复内容校验失败')
    safeText(content)
  }else{
    content=rebuild(p,file,current,(_,sections)=>{
      for(const s of added){
        requireThat(sections.filter(x=>x===s).length===1,'对应小节已被修改，请先回滚后续变更')
        sections.splice(sections.indexOf(s),1)
      }
      for(const [n,s] of removed.entries()){
        const header=s.split('\n')[0]
        requireThat(!sections.some(x=>x.split('\n')[0]===header),'同名小节已存在，需手动复核')
        const {i,anchor}=anchors[n]
        const index=anchor?sections.findIndex(v=>hash(v)===anchor):-1
        sections.splice(index>=0?index:Math.min(i,sections.length),0,s)
      }
      return sections
    })
  }
  parseFile(p,file,content,true)
  requireThat(content!==current,'该版本已经恢复')
  const preview=['回滚「'+r.title+'」 · '+file,added.length?'将撤下\n'+added.join('\n\n'):'',removed.length?'将恢复\n'+removed.join('\n\n'):''].filter(Boolean).join('\n\n')
  return {current,location,content,title:r.title,result:{file,status:'preview',preview,confirm:digest(binding(p),'undo',id,current,content).slice(0,32)}}
}
export function purgeHistory(p,confirm){
  return ledger(p,db=>{
    requireThat(db&&!exists(path.join(p.root,'memory','.agent-memory.lock')),'暂无历史或正在写入')
    recover(p,db)
    const ids=db.prepare('SELECT id FROM revisions ORDER BY rowid').all()
    requireThat(ids.length,'没有可移除的历史版本')
    const check=digest(binding(p),'purge',ids).slice(0,32)
    if(!confirm)return {status:'preview',confirm:check,preview:'永久移除本项目全部 '+ids.length+' 条修改历史。现有笔记不变，之后无法用这些版本回滚。'}
    requireThat(confirm===check,'版本已变更，请重新核对')
    db.exec('DELETE FROM revisions')
    return {status:'saved'}
  },false)
}
