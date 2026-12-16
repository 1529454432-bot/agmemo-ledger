import path from 'node:path'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {hash,requireThat,trustedPath,types} from './base.mjs'
import {readNotes} from './notes.mjs'
import {tokens} from './tokens.mjs'
import {modelId,dimension,getEncoder} from './embed.mjs'

const schema='am-1.1.0'
export function databaseFile(p,archive=false) {
  const name=p.id+'-'+hash(p.root.toLowerCase()).slice(0,12)
  return path.join(p.base,'data',name,archive?'archive.sqlite':'active.sqlite')
}
function sourceStamp(p,archive) {
  const folder=trustedPath(p.root,archive?'memory/archive':'memory','directory')
  const files=archive?fs.readdirSync(folder).filter(x=>x.toLowerCase().endsWith('.md')).sort():types.map(t=>t+'.md')
  const meta=files.map(f=>{
    const st=fs.statSync(trustedPath(p.root,path.join(folder,f)),{bigint:true})
    return [f,String(st.ino),String(st.size),String(st.mtimeNs),String(st.ctimeNs)]
  })
  return hash(JSON.stringify([p.id,archive,schema,modelId,meta]))
}
function open(p,archive) {
  const file=databaseFile(p,archive)
  const dir=path.dirname(file)
  let db
  try {
    for(const part of [path.dirname(dir),dir]) {
      if(!fs.existsSync(part)) fs.mkdirSync(part,{recursive:true})
      trustedPath(p.base,part,'directory')
    }
    for(const ext of ['','-journal','-wal','-shm']) {
      if(fs.lstatSync(file+ext,{throwIfNoEntry:false})) trustedPath(p.base,file+ext)
    }
    db=new DatabaseSync(file,{timeout:2000,allowExtension:false})
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY')
    return {db,storage:'disk'}
  } catch {
    db?.close()
    try {
      trustedPath(p.base,file)
      const ro=new DatabaseSync(file,{readOnly:true,timeout:2000,allowExtension:false})
      ro.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
      return {db:ro,storage:'readonly'}
    } catch {return {db:new DatabaseSync(':memory:'),storage:'memory'}}
  }
}
function cached(db) {
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('meta','notes','terms')").all()
  if(tables.length!==3)return {}
  return db.prepare('SELECT stamp,embedded FROM meta WHERE id=1').get()??{}
}
function createSchema(db) {
  db.exec("CREATE TABLE IF NOT EXISTS meta(id INTEGER PRIMARY KEY, stamp TEXT, embedded INTEGER);"+
    "CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, kind TEXT, date TEXT, title TEXT, search TEXT, detail TEXT, vec BLOB);"+
    "CREATE INDEX IF NOT EXISTS by_date ON notes(date,kind);"+
    "CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(id UNINDEXED,heading,content_tokens,tokenize='unicode61');")
}
function install(db,stamp,rows,vecs,embedded) {
  db.exec('BEGIN IMMEDIATE')
  try {
    createSchema(db)
    db.exec('DELETE FROM notes; DELETE FROM terms;')
    const save=db.prepare('INSERT INTO notes VALUES(?,?,?,?,?,?,?)')
    const words=db.prepare('INSERT INTO terms VALUES(?,?,?)')
    for(const row of rows){
      const {id,kind,date,title,searchable}=row
      save.run(id,kind,date,title,searchable,JSON.stringify(row),vecs.get(id)??null)
      words.run(id,tokens(title).join(' '),tokens(searchable).join(' '))
    }
    db.prepare('INSERT OR REPLACE INTO meta VALUES(1,?,?)').run(stamp,embedded?1:0)
    db.exec('COMMIT')
  } catch(e) {
    db.exec('ROLLBACK')
    throw e
  }
}
// Quarantine only a damaged, derived database on an explicit reindex request.
// Ordinary lookups never rename files. Keep a copy for diagnosis or recovery.
function damagedCache(p,archive) {
  const file=databaseFile(p,archive)
  if(!fs.existsSync(file))return false
  trustedPath(p.base,file)
  let db
  try {
    db=new DatabaseSync(file,{readOnly:true,timeout:1500})
    return db.prepare('PRAGMA quick_check').get().quick_check!=='ok'
  } catch(e) {
    return [11,26].includes(e.errcode)
  } finally {db?.close()}
}
export async function index(p,{archive=false,refresh=false,lexical=false,runtime}={}) {
  const stamp=sourceStamp(p,archive)
  let quarantined=false
  if(refresh && damagedCache(p,archive)) {
    const file=databaseFile(p,archive)
    const backup=file+'.invalid-'+Date.now()
    requireThat(!['-journal','-wal','-shm'].some(ext=>fs.existsSync(file+ext))&&!fs.existsSync(backup),'请先关闭正在使用的索引')
    readNotes(p,{archive,checkLinks:true})
    fs.renameSync(trustedPath(p.base,file),backup)
    quarantined=true
  }
  let {db,storage}=open(p,archive)
  let reason=quarantined?'已在索引旁保留损坏副本并从原文重建':'',encoder
  try {
    let old
    try { old=cached(db) } catch(e) {
      db.close()
      storage='memory'
      db=new DatabaseSync(':memory:')
      old={}
      reason='磁盘索引无法读取，暂用内存'
    }
    const changed=refresh||old.stamp!==stamp
    if(!changed && (lexical||old.embedded)) return {db,storage,reason,updated:false,embedded:Boolean(old.embedded)}
    if(!lexical) {
      try { encoder=await getEncoder(runtime??path.join(p.base,'runtime'),p,archive) } catch { reason+=(reason?'。':'')+'语义模型不可用，保留关键词与同义词检索' }
    }
    if(!changed && !encoder) return {db,storage,reason,updated:false,embedded:false}
    const rows=readNotes(p,{archive})
    const vecs=new Map()
    const previous=old.stamp && !refresh?db.prepare('SELECT vec FROM notes WHERE id=?'):null
    for(const row of rows) {
      let v=previous?.get(row.id)?.vec
      if(!v || v.length!==dimension*4) {
        if(encoder) {
          try { v=Buffer.from((await encoder(row.searchable)).buffer) }
          catch { encoder=null; reason='语义计算失败，暂用关键词与同义词检索' }
        }
      }
      if(v?.length===dimension*4)vecs.set(row.id,v)
    }
    requireThat(stamp===sourceStamp(p,archive),'记忆在构建期间发生变化，请重试')
    const embedded=Boolean(encoder) && vecs.size===rows.length
    try {
      install(db,stamp,rows,vecs,embedded)
    } catch(e) {
      if(storage==='memory') throw e
      db.close()
      db=new DatabaseSync(':memory:')
      storage='memory'
      install(db,stamp,rows,vecs,embedded)
    }
    return {db,storage,reason,updated:true,embedded}
  } catch(e) {db.close();throw e}
}
export async function indexed(p,options,fn) {
  const {db,...state}=await index(p,options)
  try {
    if(state.storage==='memory') state.reason=state.reason||'索引目录不可写，使用进程内索引'
    db.exec('BEGIN')
    requireThat(cached(db).stamp===sourceStamp(p,!!options.archive),'索引与来源版本不一致，请重试')
    return await fn(db,state)
  } finally {db.close()}
}
export async function status(p,options={}) {
  return indexed(p,options,async(db,state)=>{
    if(options.verifyModel&&state.embedded) {
      try {
        const enc=await getEncoder(options.runtime??path.join(p.base,'runtime'),p,options.archive)
        const test=await enc('本地语义索引检查')
        requireThat(test.length===dimension,'模型向量维数错误')
      } catch {
        state.embedded=false
        state.reason='已缓存向量，模型暂不可用，搜索回退到关键词和同义词'
      }
    }
    const counts=db.prepare('SELECT count(*) AS notes, count(vec) AS vectors FROM notes').get()
    const bytes=db.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count(),pragma_page_size()').get().bytes
    const ok=db.prepare('PRAGMA quick_check').get().quick_check==='ok'
    requireThat(ok,'索引自检失败')
    return {project:p.id,archive:!!options.archive,...counts,bytes,...state,ok}
  })
}
