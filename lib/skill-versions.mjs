import {sensitive,requireThat} from './base.mjs'
import {allSkills,capture,snapshot} from './skill-release.mjs'
import {plainGuide,releaseSummary} from './skill-lifecycle.mjs'
import {runtimeStamp} from './skill-bridge.mjs'

const guide=id=>'.agents/skills/'+id+'/SKILL.md'
const absent=()=>({available:false,id:null,changed:false,changes:[],impacted:[],reauthorize:false,reauthorizeSkills:[]})
const read=fn=>{try{return fn()}catch{return null}}
export const development=lib=>lib&&read(()=>capture(lib.root))
export function stable(base,lib){
  if(!lib?.current||!lib.history?.some(row=>row.id===lib.current))return null
  const checked=read(()=>snapshot(base,lib.current))
  return checked&&lib.engine===checked.engine&&allSkills.every(id=>lib.sources?.[id]===checked.sources[id])?checked:null
}

// A declaration can invalidate consent, but cannot add an adapter or tool.
export function compare(lib,old,next,relocated=false){
  const names=new Set([...Object.keys(old?.files??{}),...Object.keys(next.files)])
  const changes=[]
  for(const name of names){
    const before=old?.files[name],after=next.files[name]
    if(before!==after)changes.push({name,status:!after?'removed':before?'modified':'added'})
  }
  const unverified=!!lib?.current&&!old
  const engine=relocated||unverified||lib?.engine!==next.engine
  const impacted=allSkills.filter(id=>(next.sources[id]||lib?.sources?.[id])&&(engine||lib?.sources?.[id]!==next.sources[id]))
  const reauthorizeSkills=impacted.filter(id=>engine||!old?.sources[id]||!next.sources[id]||
    !plainGuide(old.bytes.get(guide(id)),next.bytes.get(guide(id))))
  const removedSkills=impacted.filter(id=>!next.sources[id])
  return {changes,impacted,removedSkills,reauthorize:reauthorizeSkills.length>0,reauthorizeSkills}
}

export function checkedRuntime(lib,root){
  const stamp=runtimeStamp(root,lib.runtime??lib.root)
  return !!stamp&&(!lib.current||stamp===lib.stamp)
}
export function planRelease(lib,old,next,runtimeReady=checkedRuntime(lib,next.root??lib.root)){
  const plan=compare(lib,old,next)
  return {...plan,...releaseSummary(lib,old,next,plan,runtimeReady)}
}

// Read snapshots independently. A lost development checkout or a damaged
// historical version must never cause a fallback to unreviewed code.
export function versions(base,lib,old,runtimeReady){
  const current=lib?.current??null
  const dev=development(lib)
  const plan=target=>planRelease(lib,old,target,runtimeReady??=checkedRuntime(lib,target.root??lib.root))
  const history=(lib?.history??[]).map(({id,created})=>{
    const target=id===current?old:read(()=>snapshot(base,id))
    return {id,created,valid:!!target,...target?plan(target):{changes:[],impacted:[],reauthorize:false,reauthorizeSkills:[]}}
  })
  const next=dev?{available:true,id:dev.id,changed:dev.id!==current,...plan(dev)}
    :{...absent(),reason:lib?'开发目录暂不可读或校验失败，未切换版本。':'请先在安装目录登记技能来源。'}
  return {current,legacy:!!lib&&!current,history,development:next}
}

export function targetRelease(base,lib,state,{action,version}){
  requireThat(lib&&typeof version==='string'&&/^[a-f0-9]{64}$/u.test(version)&&version!==lib.current,'请选择其他可核验版本')
  if(action!=='rollback'&&version===state.development.id){
    const next=development(lib)
    requireThat(next?.id===version,'开发版已变化，请刷新后重新核对')
    return next
  }
  requireThat(action!=='update'&&state.history.some(row=>row.id===version&&row.valid),'版本未登记或校验失败')
  return snapshot(base,version)
}

// Only a deliberate request from the authenticated local administrator can
// display patch excerpts. Never include a full path, secrets or raw files in
// discovery, per-project responses, registry history or diagnostics.
export function releaseDiff(previous,next){
  const {changes}=compare(previous,previous,next)
  let remaining=24000
  const files=[]
  for(const {name} of changes){
    if(remaining<=0||files.length>=32)break
    const source=version=>version?.bytes.get(name)?.toString('utf8')
    const before=source(previous),after=source(next)
    if([before,after].some(text=>text&&(sensitive(text)||sensitive(text.replace(/\\?\r?\n[ \t]*/gu,''))))){
      files.push({name,text:'〔含敏感格式，已隐藏此文件的变更内容〕',truncated:true})
      continue
    }
    const a=before?.split(/\r?\n/u)??[],b=after?.split(/\r?\n/u)??[]
    let start=0,end=0
    const count=Math.min(a.length,b.length)
    while(start<count&&a[start]===b[start])start++
    while(end<count-start&&a[a.length-1-end]===b[b.length-1-end])end++
    const excerpt=[]
    let truncated=false
    for(const [source,mark] of [[a,'−'],[b,'+']]){
      const stop=source.length-end
      for(let i=start;i<stop;i++){
        const text=source[i]
        if(i-start>=40||remaining<=0){truncated=true;break}
        const line=text.length>300||sensitive(text)||/[\p{Cf}\x00-\x08\x0b-\x1f]/u.test(text)?'〔已隐藏〕':text
        const row=mark+' '+(i+1)+'  '+line
        if(remaining<row.length){remaining=0;truncated=true;break}
        remaining-=row.length+1
        excerpt.push(row)
      }
    }
    files.push({name,text:excerpt.join('\n'),truncated})
  }
  return {files,truncated:files.length!==changes.length||files.some(f=>f.truncated)}
}
