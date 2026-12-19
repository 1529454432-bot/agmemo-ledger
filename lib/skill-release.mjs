import fs from 'node:fs'
import path from 'node:path'
import {hash,requireThat,trustedPath} from './base.mjs'

const skills=['codex-secondary','gemini-web-delegate']
export const routerSkills=['agy-delegate','multi-agent-orchestrator']
export const allSkills=[...skills,...routerSkills]
const entry='run_bridge.py',modules='gemini_delegate',worker='gemini_worker.py'
const guide=id=>'.agents/skills/'+id+'/SKILL.md'
const size=1024*1024
const check=ok=>requireThat(ok,'技能版本文件不完整、超出限制或校验失败')
const digest=value=>hash(JSON.stringify(value))
const present=file=>fs.lstatSync(file,{throwIfNoEntry:false})

function local(root){
  check(typeof root==='string'&&path.isAbsolute(root)&&!/^[/\\]{2}/u.test(root))
  const dir=path.resolve(root)
  check(dir!==path.parse(dir).root&&dir===fs.realpathSync.native(dir)&&fs.lstatSync(dir).isDirectory())
  return dir
}
function folder(parent,name,create=false){
  const dir=path.join(parent,name)
  if(create&&!present(dir))fs.mkdirSync(dir,{mode:0o700})
  return trustedPath(parent,name,'directory')
}
function read(dir,name,limit){
  const file=trustedPath(dir,name)
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0))
  try{
    const stat=fs.fstatSync(fd,{bigint:true})
    check(stat.isFile()&&stat.nlink===1n&&stat.size<=limit)
    const buf=Buffer.alloc(Number(stat.size)+1)
    let offset=0,n
    while(offset<buf.length&&(n=fs.readSync(fd,buf,offset,buf.length-offset))!==0)offset+=n
    const after=fs.lstatSync(trustedPath(dir,name),{bigint:true})
    check(offset===buf.length-1&&stat.ino===after.ino&&stat.dev===after.dev&&stat.mtimeNs===after.mtimeNs)
    return buf.subarray(0,offset)
  }finally{fs.closeSync(fd)}
}

// Hash the exact bytes captured at review. Keep the two legacy pin formats
// so registration can distinguish a migration from a changed development tree.
function release(names,get,hasWorker,registered){
  check(names.length<=128&&names.includes('runtime.py'))
  check(new Set(names.map(n=>n.toLowerCase())).size===names.length)
  for(const n of names)check(/^[a-z0-9_][a-z0-9_.-]{0,126}\.(py|js)$/iu.test(n)&&
    !n.includes('..')&&!/^(con|prn|aux|nul|com\d|lpt\d)\./iu.test(n))
  const bytes=new Map(),files={},sources={}
  let remaining=8*size
  function add(file,id){
    const limit=Math.min(remaining,id?65536:size)
    const data=get(file,limit)
    check(Buffer.isBuffer(data)&&data.length<=limit)
    const text=new TextDecoder('utf8',{fatal:true}).decode(data).replaceAll('\r\n','\n')
    check(!text.includes('\0'))
    if(id){
      const end=text.indexOf('\n---\n')
      const header=text.slice(4,end).split('\n').filter(line=>/^name\s*:/u.test(line))
      check(text.startsWith('---\n')&&end>4&&header.length===1&&header[0]==='name: '+id)
    }
    remaining-=data.length
    bytes.set(file,data)
    files[file]=hash(data)
    return files[file]
  }
  // Keep pre-worker pins byte-for-byte compatible. The optional launcher is
  // executable code, so adding, editing or removing it changes both pins.
  const parts=[add(entry),...names.sort().map(n=>[n,add(modules+'/'+n)])]
  if(hasWorker)parts.push([worker,add(worker)])
  const engine=digest(parts)
  for(const id of registered)sources[id]=add(guide(id),id)
  return {id:digest(Object.entries(files)),engine,sources,files,bytes}
}

// Static hints for a reviewed adapter, never a probe or a permission grant.
// A guide or a lone launcher cannot advertise process controls.
export function supportsWorker(release){
  const bytes=release?.bytes
  if(!bytes?.has(worker)||!['worker','pipe','cli','runtime'].every(n=>bytes.has(modules+'/'+n+'.py')))return false
  const runtime=bytes.get(modules+'/runtime.py').toString('utf8')
  const cli=bytes.get(modules+'/cli.py').toString('utf8')
  const implementation=bytes.get(modules+'/worker.py').toString('utf8')
  return ['warmup','metrics','shutdown'].every(name=>runtime.includes("'"+name+"'")||runtime.includes('"'+name+'"'))&&
    cli.includes('provider.control(command)')&&implementation.includes('worker_busy')&&implementation.includes('self.sessions')
}
export function incompleteWorker(release){
  const cli=release?.bytes.get(modules+'/cli.py')?.toString('utf8')??''
  return !!(release?.bytes.has(worker)||/WorkerClient|provider\.control\(command\)/u.test(cli))&&!supportsWorker(release)
}

export function supportsRouter(release){
  return supportsWorker(release)&&routerSkills.every(id=>release?.sources[id])&&
    ['agy','orchestrator','router_server','secondary','secondary_server','context','dispatch','develop']
      .every(name=>release.bytes.has(modules+'/'+name+'.py'))
}

// Development may have a virtual environment, caches and project material.
// A release may have *only* the reviewed files, including in import paths.
function load(root,strict){
  const pkg=folder(root,modules)
  const hasWorker=!!present(path.join(root,worker))
  const names=fs.readdirSync(pkg).filter(n=>/\.(py|js)$/iu.test(n))
  const agents=folder(root,'.agents'),guides=folder(agents,'skills')
  // Older signed releases contain just the original pair. Never synthesize
  // either optional guide when checking an existing snapshot.
  const extra=routerSkills.filter(id=>present(path.join(guides,id)))
  check(!extra.length||extra.length===routerSkills.length)
  const registered=extra.length?allSkills:skills
  const dirs=new Map([['.',root],[modules,pkg]])
  for(const id of registered)dirs.set(path.posix.dirname(guide(id)),folder(guides,id))
  if(strict){
    const exact=(dir,expected)=>check(JSON.stringify(fs.readdirSync(dir).sort())===JSON.stringify([...expected].sort()))
    exact(root,[entry,modules,'.agents',...hasWorker?[worker]:[]])
    exact(pkg,names)
    exact(agents,['skills'])
    exact(guides,registered)
    for(const id of registered)exact(dirs.get(path.posix.dirname(guide(id))),['SKILL.md'])
  }
  const data=release(names,(file,limit)=>read(dirs.get(path.posix.dirname(file)),path.posix.basename(file),limit),hasWorker,registered)
  check(!extra.length||supportsRouter(data))
  return data
}
export function capture(root){
  return load(local(root),false)
}
const store=(base,create)=>folder(folder(local(base),'.private',create),'skill-releases',create)
export function snapshot(base,id){
  check(typeof id==='string'&&/^[a-f0-9]{64}$/u.test(id))
  const root=folder(store(base,false),id)
  const data=load(root,true)
  check(data.id===id)
  return {...data,root}
}

// A complete sibling directory is verified before rename. An existing
// release is never repaired or overwritten, even on a repeated activation.
export function persist(base,captured){
  const {id,bytes}=captured
  check(bytes instanceof Map&&bytes.size<=134)
  const names=[...bytes.keys()].filter(k=>k.startsWith(modules+'/')).map(k=>k.slice(modules.length+1))
  const data=release(names,file=>bytes.get(file),bytes.has(worker),allSkills.filter(id=>bytes.has(guide(id))))
  check(data.id===id&&data.bytes.size===bytes.size)
  const dir=store(base,true)
  const target=path.join(dir,id)
  if(present(target))return snapshot(base,id).root
  const temp=fs.mkdtempSync(path.join(dir,'.stage-'))
  try{
    for(const [file,content] of data.bytes){
      const parts=file.split('/'),name=parts.pop()
      const parent=parts.reduce((p,n)=>folder(p,n,true),temp)
      fs.writeFileSync(path.join(parent,name),content,{mode:0o600,flag:'wx'})
    }
    check(load(temp,true).id===id)
    if(present(target))return snapshot(base,id).root
    fs.renameSync(temp,target)
    return snapshot(base,id).root
  }finally{
    if(present(temp)&&path.dirname(temp)===dir&&local(temp)===temp)fs.rmSync(temp,{recursive:true})
  }
}
