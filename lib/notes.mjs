import fs from 'node:fs'
import {exactText} from './claims.mjs'
import path from 'node:path'
import {hash,labels,types,trustedPath,readSource,requireThat,validDate} from './base.mjs'
import {recordReference} from './evidence.mjs'

export const localMark='仅限本项目，禁止共享。'
export const restrictedNote=row=>row.body?.includes(localMark)

export const stripLinks = s => s.replace(/\[([^\]]*)\]\([^)]+\)/g,'$1')
const bare = s => stripLinks(s).replace(/【(?:失效|已验证|用户要求|推测|局限性|未解决)】/g,' ').replace(/\s+/gu,' ').trim()
// Keep a line selector attached to its evidence through handoffs and
// rechecks. Existing Markdown section anchors still refer to the full file.
const lineSelector=/#L(?=[^a-z]|$)/iu
export function* projectReferences(row){
  const prefix=row.archived?'../../':'../'
  for(const [,target] of row.body.matchAll(/\]\(([^)\r\n]+)\)/gu)){
    if(!target.startsWith(prefix))continue
    const ref=target.slice(prefix.length)
    yield lineSelector.test(ref)?ref:ref.split('#')[0]
  }
}
export function parseFile(project,file,text,checkLinks=false) {
  const kind=path.basename(file,'.md')
  const archived=file.startsWith('memory/archive/')
  const rows=[]
  if(!archived&&/^# [^\r\n]+\r?\n\s*<!-- agent-memory:empty -->\s*(?:最近整理 \d{4}-\d\d-\d\d。\s*)?$/u.test(text))return rows
  const marker=/^## +(\d{4}-\d{2}-\d{2}) +· +([^\n\r]+?)\s*$/gm
  const headers=[...text.matchAll(marker)]
  requireThat(headers.length===(text.match(/^##\s+/gm)??[]).length && headers.length>0,'记忆小节标题应为日期、间隔号与主题')
  const link=/\[[^\r\n\]]*\]\(([^)\n]+)\)/g
  for(let i=0;i<headers.length;i++){
    const m=headers[i],date=m[1],title=m[2].trim()
    requireThat(validDate(date)&&title.length>0 && title.length<=180,'记忆日期或标题无效')
    const body=text.slice(m.index+m[0].length,headers[i+1]?.index??text.length).trim().replace(/\r\n/g,'\n')
    const flags=Object.keys(labels).filter(k=>body.includes('【'+labels[k]+'】'))
    const obsolete=body.includes('【失效】')||title.includes('【失效】')
    requireThat(flags.length && (/来源/.test(body)||/\]\([^)]+\)/.test(body)),'记忆小节缺少分类或来源')
    const links=[...body.matchAll(link)].map(v=>v[1])
    if(checkLinks) for(const ref of links) {
      if(/^(?:https?:|#)/i.test(ref)) continue
      if(lineSelector.test(ref)){
        const prefix=archived?'../../':'../'
        requireThat(ref.startsWith(prefix),'行范围须引用本项目内的相对文件')
        recordReference(project,ref.slice(prefix.length),{nonempty:true})
        continue
      }
      const target=decodeURIComponent(ref.split('#')[0])
      requireThat(!path.isAbsolute(target)&&!target.includes(':'),'引用须为项目内相对路径')
      const rel=path.join(path.dirname(file),target)
      trustedPath(project.root,rel,ref.endsWith('/')?'directory':'file')
    }
    const sourceText=body.split(/\n+来源/)[0].split(/\n+最近整理/)[0]
    const searchable=bare(title)+'。'+bare(sourceText)
    const fingerprint=hash(project.id+'\0'+file+'\0'+date+'\0'+title+'\0'+body)
    rows.push({id:fingerprint.slice(0,20),fingerprint,project:project.id,kind:archived?'archive':kind,
      date,title,body,file,archived,obsolete,flags,links:links.length,searchable,
      canonical:hash(exactText(stripLinks(sourceText))),line:text.slice(0,m.index).split('\n').length})
  }
  return rows
}
export function readNotes(project,{archive=false,only=null,checkLinks=false,includeObsolete=false}={}) {
  trustedPath(project.root,'memory','directory')
  let files
  if(archive) {
    const dir=trustedPath(project.root,'memory/archive','directory')
    files=fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.md')).sort().map(n=>'memory/archive/'+n)
  } else {
    const kinds=only??types
    requireThat(kinds.every(k=>types.includes(k)),'未知的记忆类别')
    files=kinds.map(k=>'memory/'+k+'.md')
  }
  const rows=files.flatMap(file=>parseFile(project,file,readSource(trustedPath(project.root,file)),checkLinks))
  return rows.filter(r=>archive||includeObsolete||!r.obsolete)
}
export function sourceSummary(project) {
  const active=readNotes(project,{checkLinks:true,includeObsolete:true})
  const archived=readNotes(project,{archive:true,checkLinks:true})
  const all=active.concat(archived)
  return {project:project.id,active:active.filter(n=>!n.obsolete).length,obsolete:active.filter(n=>n.obsolete).length,archived:archived.length,links:all.reduce((s,r)=>s+r.links,0)}
}
