// The chat opener, OS pairing window and inline review each have different
// random capabilities. None can call the manager's administrative APIs.
import {randomBytes,randomInt,createHash} from 'node:crypto'

const key=()=>randomBytes(32).toString('hex')
const lifetime=30*60*1000
const valid=(obj,names)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===names
const codeWindow=3*60*1000
const isPending=x=>!x.ignored&&x.status!=='reserve'&&x.status!=='ignored'
const auto=x=>x.auto===true

// Never send original notes, recipient IDs, project paths, histories, private
// settings or the administrator's undo stack to this restricted view.
function projection(item,state,automatic){
  const {id,title,summary,score,kind,reason,scope}=item
  const {mode='none',category='general'}=item.policy??{}
  const audience={mode,category:state.categories?.[category]??category,count:item.grants?.length??0}
  return {id,title,summary,score,kind,reason,scope,audience,automatic,
    needsAdmin:!automatic&&(!!item.similar||item.status==='duplicate')}
}
function visible(state,s){
  if(s.view==='diagnosis'){
    if(s.entry.diagnosis){
      // Recheck the exact source after pairing and on every refresh. The
      // restricted browser gets only the same safe fields as the grouped view.
      const matches=state.assessment?.rows.filter(row=>row.status==='blocked'&&
        row.source.id===s.entry.project&&row.id===s.entry.diagnosis)
      if(matches?.length!==1)return
      const {code,reason}=matches[0]
      return {view:s.view,focused:true,issues:[{code,reason,count:1}]}
    }
    const groups=new Map()
    for(const row of state.assessment?.rows??[]){
      if(row.status!=='blocked')continue
      const name=row.code+'\n'+row.reason
      const entry=groups.get(name)??{code:row.code,reason:row.reason,count:0}
      entry.count++
      groups.set(name,entry)
    }
    return {view:s.view,issues:[...groups.values()]}
  }
  const automatic=s.view==='auto'
  const pool=automatic?state.entries.filter(auto):state.candidates.filter(isPending)
  // A focused link never opens the full queue or a different item. A list link
  // is a snapshot of the IDs present when the operator first opened that list.
  if(!s.ids)s.ids=new Set(pool.filter(x=>!s.focus||x.id===s.focus).map(x=>x.id))
  const items=pool.filter(x=>s.ids.has(x.id)).map(x=>projection(x,state,automatic))
  const undo=s.last?.id===state.undo?.id&&s.last?.revision===state.revision?s.last?.id:undefined
  return {view:s.view,revision:state.revision,items,undo}
}
function decision(state,s,input){
  if(input.revision!==state.revision||!s.ids?.has(input.id))return
  const {revision,id,action}=input
  if(action==='undo'){
    if(s.last?.revision!==revision||s.last.id!==id||state.undo?.id!==id)return
    return {revision,id,action}
  }
  if(s.view==='auto'){
    if(action==='cancel'&&state.entries.some(x=>x.id===id&&auto(x)))return {revision,id,action}
    return
  }
  const item=state.candidates.find(x=>x.id===id&&isPending(x))
  if(!item)return
  if(action==='ignore')return {revision,id,action}
  if(action!=='approve'||item.similar||item.status==='duplicate')return
  // The paired user may accept the exact recommendation or decline it.
  // Edits, scope changes, merges and all new grants need the full hub.
  const {kind,title,summary,grants=[],policy}=item
  return {revision,id,action,kind,title,summary,grants,...policy?{policy}:{}}
}

// Bind each migration URL to one staged batch. Never forward a hub
// confirmation digest or whole project state to the paired page.
export function migrationStamp(state){
  return state.migration?.phase==='pending'&&state.migration.rows.length?
    createHash('sha256').update(JSON.stringify([state.revision,state.migration])).digest('hex'):null
}
function limitedPlan({revision,projects,categories,migration},confirm){
  const {phase,projects:suggestions,rows,accessChanges}=migration
  const links=({grants,targets})=>({grants,targets})
  return {revision,categories,projects:projects.map(({id,label,status,category})=>({id,label,status,category})),
    migration:{phase,confirm,
      projects:suggestions.map(({id,suggested,reason})=>({id,suggested,reason})),
      accessChanges:confirm?accessChanges.map(x=>({title:x.title,...links(x)})):[],
      rows:confirm?rows.map(x=>{
        const {oldStatus,status,level,category,score,oldScore,globalScores,categoryScores,reason,boundary}=x
        // A missing projection falls back to a note title inside the hub.
        // Do not use that fallback in a restricted review.
        const text=x.summary&&status!=='blocked'?{title:x.title,summary:x.summary}:{}
        return {...text,oldStatus,status,level,category,score,oldScore,globalScores,categoryScores,reason,boundary,
          ...links(x),source:{label:x.source?.label},scenarios:x.scenarios?.map(({category,task})=>({category,task}))}
      }):[]}}
}
function migrationStep(manage,s,input,send){
  const {action,categories,revision,confirm}=input??{}
  const preview=action==='previewMigration'
  if(!['previewMigration','categories','migrate'].includes(action)||
     !valid(input,preview?'action,categories,revision':'action,categories,confirm,revision'))return send(400,{})
  const state=manage()
  if(!s.stamp||s.stamp!==migrationStamp(state)||revision!==state.revision)return send(409,{})
  if(!categories||typeof categories!=='object'||Array.isArray(categories)||
    state.projects.length!==Object.keys(categories).length||!state.projects.every(({id})=>
      Object.hasOwn(categories,id)&&typeof categories[id]==='string'&&Object.hasOwn(state.categories,categories[id])))return send(400,{})
  const chosen=JSON.stringify(categories)
  if(preview){
    s.preview=null
    const next=manage({action,revision,categories})
    if(next.migration.phase!=='pending'||next.revision!==revision||!next.migration.confirm)return send(409,{})
    s.preview={chosen,key:key(),confirm:next.migration.confirm}
    return send(200,limitedPlan(next,s.preview.key))
  }
  if(!s.preview||s.preview.chosen!==chosen||s.preview.key!==confirm)return send(409,{})
  const checked=s.preview
  s.preview=null
  const next=manage({action,categories,revision,confirm:checked.confirm})
  // Saving only the categories keeps the same batch pending and permits a
  // fresh preview. A completed migration permanently consumes this session.
  s.stamp=action==='categories'?migrationStamp(next):null
  return send(200,limitedPlan(next))
}

export function browserReview({manage,registered,launch,external}){
  const requests=new Map(),sessions=new Map(),paired=new Map()
  function clean(){
    for(const group of [requests,sessions,paired])
      for(const [k,v] of group)if(v.expires<=Date.now())group.delete(k)
  }
  function start(entry,send,remember){
    const state=manage()
    if(entry.id==='migration'){
      if(!entry.stamp||entry.stamp!==migrationStamp(state))return send(409,{})
      const session=key()
      sessions.set(session,{view:'migration',entry,stamp:entry.stamp,expires:entry.expires})
      return send(200,{session,data:limitedPlan(state)})
    }
    const id=entry.diagnosis?'diagnosis':entry.id
    const focus=id&&!['auto','diagnosis'].includes(id)?id:''
    const view=focus?(state.entries.some(item=>item.id===focus&&auto(item))?'auto':'review'):id||'review'
    const s={focus,view,entry,expires:Math.min(entry.expires,Date.now()+lifetime)}
    const data=visible(state,s)
    if(!data||focus&&!data.items.length)return send(410,{})
    const session=key()
    sessions.set(session,s)
    const pair=remember?key():undefined
    if(pair)paired.set(pair,{expires:Date.now()+lifetime})
    return send(200,{session,pair,data})
  }
  async function begin(entry,pair,origin,send){
    clean()
    if(entry.id==='migration'){
      if(pair||!entry.stamp||entry.stamp!==migrationStamp(manage()))return send(409,{})
    }else if(paired.has(pair))return start(entry,send,false)
    if(requests.size>=8)return send(429,{})
    const challenge=key(),display=key(),tag=randomBytes(3).toString('hex').toUpperCase()
    const request={entry,display,tag,code:String(randomInt(100000,1000000)),attempts:0,expires:Math.min(entry.expires,Date.now()+codeWindow)}
    requests.set(challenge,request)
    try{
      await launch(origin+'/pair#'+display)
      return send(200,{challenge,tag})
    }catch{
      requests.delete(challenge)
      return send(503,{})
    }
  }
  async function handle(route,token,input,send){
    clean()
    if(!registered())return send(410,{})
    if(route==='code'){
      const q=[...requests.values()].find(x=>x.display&&x.display===token)
      if(!q||!valid(input,''))return send(403,{})
      q.display=null
      return send(200,{tag:q.tag,code:q.code,expires:q.expires,migration:q.entry.id==='migration'})
    }
    const q=requests.get(token),s=sessions.get(token)
    if(route==='external'&&(s||q)&&valid(input,'')){
      requests.delete(token)
      sessions.delete(token)
      return external((q??s).entry,send)
    }
    if(route==='pair'&&q){
      if(!valid(input,'code')||typeof input.code!=='string'||input.code!==q.code){
        if(++q.attempts>=3){
          requests.delete(token)
          return send(410,{})
        }
        return send(400,{remaining:3-q.attempts})
      }
      requests.delete(token)
      return start(q.entry,send,true)
    }
    if(!s)return send(403,{})
    if(s.view==='migration'){
      if(route==='close'&&valid(input,'')){sessions.delete(token);return send(200,{closed:true})}
      if(route!=='migration')return send(403,{})
      try{return migrationStep(manage,s,input,send)}catch{return send(409,{})}
    }
    if(route==='migration')return send(403,{})
    if(route==='close'&&valid(input,'pair')){
      sessions.delete(token)
      if(typeof input.pair==='string')paired.delete(input.pair)
      return send(200,{closed:true})
    }
    if(route==='read'&&valid(input,'')){
      const data=visible(manage(),s)
      if(!data){sessions.delete(token);return send(410,{})}
      return send(200,{data})
    }
    if(s.view==='diagnosis')return send(403,{})
    if(route!=='decide'||!valid(input,'action,id,revision'))return send(400,{})
    const change=decision(manage(),s,input)
    if(!change)return send(409,{})
    try{
      const state=manage(change)
      s.last=['ignore','approve'].includes(change.action)?{revision:state.revision,id:change.id}:null
      return send(200,{data:visible(state,s)})
    }catch{return send(409,{})}
  }
  return {begin,handle,clear(){requests.clear();sessions.clear();paired.clear()}}
}
