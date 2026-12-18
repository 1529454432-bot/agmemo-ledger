import {day,requireThat} from './base.mjs'
import {ledger,get} from './ledger.mjs'

// A queue is a view of the current evidence, not a second copy of a note.
// Its bookkeeping is scoped to a source registration, in the same transaction
// as its lease. Neither a local organizer job nor a failed claim is charged.
const defaults={dailyCalls:3,dailyTokens:48000}
const read=(db,binding)=>{
  const row=db?.prepare("SELECT v FROM preferences WHERE k=?").get('queue:'+binding)
  return row?JSON.parse(row.v):{}
}
const write=(db,binding,state)=>db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)')
  .run('queue:'+binding,JSON.stringify(state))
const limits=({dailyCalls,dailyTokens})=>{
  requireThat(Number.isSafeInteger(dailyCalls)&&dailyCalls>=1&&dailyCalls<=100&&
    Number.isSafeInteger(dailyTokens)&&dailyTokens>=4096&&dailyTokens<=1000000,'请核对全局评估的每日调用次数和估算用量。')
  return {dailyCalls,dailyTokens}
}
function budget(state){
  const {calls,tokens}=state.day===day()?state:{}
  return {...limits(state.limits??defaults),calls:calls??0,tokens:tokens??0}
}
export function sessionEnabled(p){
  return ledger(p,db=>get(db,'settings',null)?.mode==='session',false,{readOnly:true})
}
const reasons={
  unavailable:['无法读取项目或评估状态','请检查项目绑定和整理设置。'],
  idle:['暂无待评估的来源','新记忆写入后将重新初筛。'],
  disabled:['已关闭共享记忆的客户端评估','可在评估设置中开启。'],
  paused:['来源项目未选择现有客户端','请在来源项目的整理设置中确认执行方式。'],
  budget:['本项目的共享评估额度不足','次日恢复额度。若单条内容连同评分说明仍超限，请提高本项目的每日估算用量。'],
  running:['客户端已领取，正在等待提交','提交、释放或凭证到期后，剩余条目可继续评估。'],
  priority:['已请求优先补评','来源项目下一轮符合条件的对话会优先收到提醒。'],
  ready:['等待来源项目的客户端','在已启用客户端的来源项目正常发起任务即可。']
}
export function describeQueue(db,p,binding,waiting,blocked,enabled,{now=Date.now(),runner=false}={}){
  const out={project:p.id,waiting:waiting.length,blocked,oldest:null,expires:null,requested:false,
    budget:{...defaults,calls:0,tokens:0},runner}
  let state='unavailable'
  try{
    if(binding){
      const data=read(db,binding)
      out.budget=budget(data)
      const {calls,dailyCalls,tokens,dailyTokens}=out.budget
      const lease=db?.prepare('SELECT expires FROM leases WHERE binding=? AND expires>?').get(binding,now)
      out.requested=!!data.priority?.some(id=>waiting.some(x=>x.id===id))
      out.expires=lease?.expires??null
      const times=waiting.map(s=>data.arrivals?.[s.id]??Date.parse(s.row.date+'T00:00:00')).filter(Number.isFinite)
      if(times.length)out.oldest=Math.min(...times,now)
      state=!enabled?'disabled':!sessionEnabled(p)?'paused':lease?'running':!waiting.length?'idle':
        calls>=dailyCalls||tokens+4096>=dailyTokens||data.short===day()?'budget':out.requested?'priority':'ready'
    }
  }catch{state='unavailable'}
  const [reason,next]=reasons[state]
  return {...out,state,reason,next}
}
export function configureQueue(db,binding,input,waiting,queue){
  requireThat(binding&&queue&&queue.state!=='unavailable','无法读取项目绑定。')
  const state=read(db,binding)
  if(input.action==='requestAssessment'){
    requireThat(queue.state==='ready'&&waiting.length>0,'请先核对本项目的评估队列和额度。')
    state.priority=waiting.map(s=>s.id)
  }else{
    state.limits=limits(input)
    delete state.short
  }
  write(db,binding,state)
}
export function arrival(db,binding,id,waiting){
  const state=read(db,binding)
  delete state.short
  const ids=new Set(waiting.map(x=>x.id))
  state.arrivals=Object.fromEntries(Object.entries(state.arrivals??{}).filter(([key])=>ids.has(key)))
  state.arrivals[id]??=Date.now()
  write(db,binding,state)
}
export function plannedBatch(db,q,ids,make,cost,{preview=false}={}){
  const {binding,waiting}=q
  const state=read(db,binding)
  const priority=new Set(state.priority)
  const {dailyCalls,dailyTokens,calls,tokens}=budget(state)
  const ranked=ids?ids.map(id=>waiting.find(s=>s.id===id)).filter(Boolean):
    [...waiting].sort((a,b)=>Number(priority.has(b.id))-Number(priority.has(a.id))||
      a.row.date.localeCompare(b.row.date)||a.id.localeCompare(b.id))
  if(!ranked.length)return {status:'empty'}
  const items=[]
  // An unusually long item must not starve later independent entries.
  for(const source of ranked){
    const next=make(source)
    if(tokens+cost([...items,next])<=dailyTokens)items.push(next)
    if(items.length===8)break
  }
  const amount=cost(items)
  if(calls>=dailyCalls||!items.length){
    if(!preview){
      if(!ids||ranked.length===waiting.length)state.short=day()
      write(db,binding,state)
    }
    return {status:'budget',message:reasons.budget.join('。')}
  }
  if(preview)return {items,amount}
  Object.assign(state,{day:day(),calls:calls+1,tokens:tokens+amount})
  delete state.short
  write(db,binding,state)
  return {items}
}
export function settled(db,binding,ids){
  const state=read(db,binding)
  if(state.priority)state.priority=state.priority.filter(id=>!ids.includes(id))
  for(const id of ids)if(state.arrivals)delete state.arrivals[id]
  write(db,binding,state)
}
