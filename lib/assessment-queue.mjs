import {day,requireThat} from './base.mjs'
import {ledger,get} from './ledger.mjs'

// A queue is a view of the current evidence, not a second copy of a note.
// Its bookkeeping is scoped to a source registration, in the same transaction
// as its lease. Count successful claims for display, never for admission.
const read=(db,binding)=>{
  const row=db?.prepare("SELECT v FROM preferences WHERE k=?").get('queue:'+binding)
  if(!row)return {}
  // Discard obsolete caps and the old "no room today" flag on the next
  // normal write. Opening the queue never migrates or modifies the ledger.
  const state=JSON.parse(row.v)
  delete state.limits
  delete state.short
  return state
}
const write=(db,binding,state)=>db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)')
  .run('queue:'+binding,JSON.stringify(state))
function usage(state,today=day()){
  const {calls,tokens}=state.day===today?state:{}
  return {calls:calls??0,tokens:tokens??0}
}
export function sessionEnabled(p){
  return ledger(p,db=>get(db,'settings',null)?.mode==='session',false,{readOnly:true})
}
const reasons={
  unavailable:['无法读取项目或评估状态','请检查项目绑定和整理设置。'],
  idle:['暂无待评估的来源','新记忆写入后将重新初筛。'],
  disabled:['已关闭共享记忆的客户端评估','可在评估设置中开启。'],
  paused:['来源项目未选择现有客户端','请在来源项目的整理设置中确认执行方式。'],
  running:['客户端已领取，正在等待提交','提交、释放或凭证到期后，剩余条目可继续评估。'],
  priority:['已请求优先补评','来源项目下一轮符合条件的对话会优先收到提醒。'],
  ready:['等待来源项目的客户端','在已启用客户端的来源项目正常发起任务即可。']
}
export function describeQueue(db,p,binding,waiting,blocked,enabled,{now=Date.now(),runner=false}={}){
  const out={project:p.id,waiting:waiting.length,blocked,oldest:null,expires:null,requested:false,
    usage:{calls:0,tokens:0},runner}
  let state='unavailable'
  try{
    if(binding){
      const data=read(db,binding)
      out.usage=usage(data)
      const lease=db?.prepare('SELECT expires FROM leases WHERE binding=? AND expires>?').get(binding,now)
      out.requested=!!data.priority?.some(id=>waiting.some(x=>x.id===id))
      out.expires=lease?.expires??null
      const times=waiting.map(s=>data.arrivals?.[s.id]??Date.parse(s.row.date+'T00:00:00')).filter(Number.isFinite)
      if(times.length)out.oldest=Math.min(...times,now)
      state=!enabled?'disabled':!sessionEnabled(p)?'paused':lease?'running':!waiting.length?'idle':
        out.requested?'priority':'ready'
    }
  }catch{state='unavailable'}
  const [reason,next]=reasons[state]
  return {...out,state,reason,next}
}
export function requestPriority(db,binding,waiting,queue){
  requireThat(binding&&queue?.state==='ready'&&waiting.length>0,'请先核对本项目的评估队列。')
  const state=read(db,binding)
  state.priority=waiting.map(s=>s.id)
  write(db,binding,state)
}
export function arrival(db,binding,id,waiting){
  const state=read(db,binding)
  const ids=new Set(waiting.map(x=>x.id))
  state.arrivals=Object.fromEntries(Object.entries(state.arrivals??{}).filter(([key])=>ids.has(key)))
  state.arrivals[id]??=Date.now()
  write(db,binding,state)
}
export function plannedBatch(db,q,ids,make,cost,{preview=false,fresh}={}){
  const {binding,waiting}=q
  const state=read(db,binding)
  const priority=new Set(state.priority)
  let ranked=ids?ids.map(id=>waiting.find(s=>s.id===id)).filter(Boolean):
    [...waiting].sort((a,b)=>Number(priority.has(b.id))-Number(priority.has(a.id))||
      a.row.date.localeCompare(b.row.date)||a.id.localeCompare(b.id))
  if(!ids&&fresh?.length){
    // A normal invitation can spend a single batch on the current turn
    // and the backlog. Honor explicit priorities first and reserve room
    // for older arrivals, even on a day with many new results.
    const recent=new Set(fresh)
    const pending=ranked.filter(x=>!priority.has(x.id))
    const arrivals=pending.filter(x=>recent.has(x.id))
    const older=pending.filter(x=>!recent.has(x.id))
    ranked=ranked.filter(x=>priority.has(x.id))
    for(let i=0;i<Math.max(arrivals.length,older.length);i++){
      if(arrivals[i])ranked.push(arrivals[i])
      if(older[i])ranked.push(older[i])
    }
  }
  if(!ranked.length)return {status:'empty'}
  const items=ranked.slice(0,8).map(source=>make(source))
  const amount=cost(items)
  if(preview)return {items,amount}
  const today=day()
  const {calls,tokens}=usage(state,today)
  Object.assign(state,{day:today,calls:calls+1,tokens:tokens+amount})
  write(db,binding,state)
  return {items}
}
export function settled(db,binding,ids){
  const state=read(db,binding)
  if(state.priority)state.priority=state.priority.filter(id=>!ids.includes(id))
  for(const id of ids)if(state.arrivals)delete state.arrivals[id]
  write(db,binding,state)
}
