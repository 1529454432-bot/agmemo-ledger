import fs from 'node:fs'
import path from 'node:path'
import {categoryNames,hash,requireThat,norm,trustedPath,types} from './base.mjs'
import {publicSummary,localRationale} from './global-eval.mjs'

export const categories=Object.freeze({...categoryNames,general:'未分类',research:'学术研究'})
export const concrete=x=>typeof x==='string'&&Object.hasOwn(categories,x)&&x!=='general'
const valid=x=>x==='general'||concrete(x)
const generic={mode:'selected',category:'general',excluded:[]}
export const selected=()=>({...generic,excluded:[]})
export const privateOnly=()=>({...selected(),mode:'none'})
export const advice=rating=>rating?.level==='global'?{...selected(),mode:'all'}:
  rating?.level==='category'?{...selected(),mode:'category',category:rating.category}:privateOnly()

const groupRules=[
  ['game',/godot|unity3d|game.?dev|游戏开发|游戏引擎|角色工坊|关卡设计/iu,'游戏引擎、角色或玩法开发'],
  ['hardware',/pcb|硬件|电路|原理图|\beda\b/iu,'电路、硬件设计或工程审查'],
  ['career',/求职|招聘|面试|岗位|职业规划|\bemploy\b|\bcareer\b/iu,'求职准备与岗位分析'],
  ['research',/学术|科研|论文|实验复现|academic|research/iu,'研究论证、推导或实验复现'],
  ['learning',/课程|学习|错题|考试|\bstudy\b/iu,'学习、练习与复盘'],
  ['product',/产品经理|市场调研|运营管理|产品规划/iu,'产品规划、市场调研或运营'],
  ['writing',/文稿|写作|创作|编校|writing/iu,'文稿写作与编辑'],
  ['software',/mcp|自动化|开发工具|软件开发|客户端|后端|插件|软件工程|编程|software|源码/iu,'软件实现、开发工具或自动化集成']
]
// Classification reads local signals only. No paths or file excerpts go to
// the browser or any other project's model. Inference never changes access.
export function suggestCategory(p){
  if(concrete(p.category))return {id:p.id,suggested:p.category,reason:'保留已设置的类别。'}
  const read=ref=>{
    try{
      const file=trustedPath(p.root,ref)
      if(fs.statSync(file).size<=262144)return fs.readFileSync(file,'utf8').slice(0,8192)
    }catch{}
    return ''
  }
  const label=[p.id,p.label].join(' ')
  const about=[read('memory/project.md'),read('README.md')].join(' ')
  const result=groupRules.find(([,re])=>re.test(label))??groupRules.find(([,re])=>re.test(about))
  if(result)return {id:p.id,suggested:result[0],reason:'本机用途线索涉及'+result[2]+'，请核对。'}
  return {id:p.id,suggested:'general',reason:'缺少明确线索，暂不参与同类共享。'}
}
export const scopeInstructions=[
  '逐条给两个分数。rating 字段必须含 category（来源的明确类别或 general）、globalScores、categoryScores、transfer、scenarios、boundary。',
  'globalScores 依次为跨类别跨任务复用50、可操作15、证据15、独立10、长期10。transfer 为跨类别25、跨任务15、工具环境独立10，和等于第一项。',
  'categoryScores 为同类复用35、可操作20、证据20、独立使用15、长期10。必须是真正能迁移的经验。局部进展、测试快照和偏好推断不能共享。',
  '全局要求复用至少40、三个不同领域、至少两类不同任务。scenarios 为 0 至 5 个 {category, family, task}，给出具体应用，不能把同一件事换说法。family 可用 verify、diagnose、plan、write、analyze、coordinate、design、learn。task 用至少六字说明操作。boundary 给出不适用条件，至少六字。场景仅为分析，不能伪装成验证事实。',
  '类别键：'+JSON.stringify(categories)+'。同类共享复用至少22分，类别必须与已确认来源匹配。无类别不自动推广到同类。',
  '仅说明单次进展时仍要按上限给出完整双评分，可以用空场景。限于本次或本项目的理由只用于本地，不应附带可共享正文。理由和适用边界都不能包含私密信息。',
  '不用旧 scores。85 分且安全通过可以自动共享，70 到 84 分供本人决定，50 到 69 分作为备选。给出准确的评分理由和适用条件，保留否定对象和限制。'
].join('\n')
const scaled=(a,bounds)=>Array.isArray(a)&&a.length===bounds.length&&bounds.every((max,i)=>Number.isInteger(a[i])&&a[i]>=0&&a[i]<=max)
const sum=a=>a.reduce((a,b)=>a+b,0)
const families=new Set(['verify','diagnose','plan','write','analyze','coordinate','design','learn'])
export function safeDetail(p,v,min=6,local=false){
  if(typeof v!=='string'||v.trim().length<min||v.length>150||
    !(local?localRationale(v):publicSummary('复用边界','此项用于核对适用性。'+v)))return false
  return ![p.id,p.label,path.basename(p.root),'来源项目'].some(x=>x&&norm(x).length>=3&&norm(v).includes(norm(x)))
}
function distinctTasks(scenarios){
  const tasks=[]
  for(const s of scenarios){
    const task=norm(s.task).replace(/[\p{P}\p{S}]/gu,'')
      .replace(/^(?:在|对|为|针对)?(?:软件开发|游戏开发|硬件开发|学术研究|研究|文档创作|写作|学习|职业求职|产品与运营)(?:项目|领域|时|中)?/u,'')
    if(task.length<5)continue
    const grams=new Set(Array.from(task.slice(1),(_,i)=>task.slice(i,i+2)))
    if(tasks.some(set=>[...set].filter(x=>grams.has(x)).length/Math.min(grams.size,set.size)>=0.78))continue
    tasks.push(grams)
  }
  return tasks.length
}
export function classifyScope(p,input){
  const result=inspectScope(p,input)
  return result.rating?result:undefined
}
// Interpret the complete, negative applicability condition only here.
// Refusals, free prose, source text and public summaries keep their guards.
function applicability(value){
  const match=/^(?:未明确要求协作或)?未获授权(?:时|的情况下)(?:不适用|不得委派)[。.]?$/u.exec(value.trim())
  if(!match)return value
  return value.trim().startsWith('未明确')?'适用前提为明确要求协作且已获授权。':'适用前提为已获授权。'
}
export function inspectScope(p,input){
  const issue=(field,reason,code='INVALID')=>({code,reason:field+' · '+reason})
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['category','globalScores','categoryScores','transfer','scenarios','boundary'].includes(k)))
    return issue('rating','应包含类别、双评分、复用分项、场景和适用边界。')
  const {category,globalScores,categoryScores,transfer,scenarios}=input
  if(category!==p.category||!valid(category))return issue('rating.category','请使用已确认的来源类别。')
  if(!scaled(globalScores,[50,15,15,10,10]))return issue('rating.globalScores','五个非负整数上限依次为 50、15、15、10、10。')
  if(!scaled(categoryScores,[35,20,20,15,10]))return issue('rating.categoryScores','五个非负整数上限依次为 35、20、20、15、10。')
  if(!scaled(transfer,[25,15,10])||sum(transfer)!==globalScores[0])
    return issue('rating.transfer','三项上限为 25、15、10，合计必须等于全局复用分。')
  if(!Array.isArray(scenarios)||scenarios.length>5)return issue('rating.scenarios','应提供零至五项应用场景。')
  const text=v=>typeof v==='string'&&v.trim().length>=6&&v.length<=150
  if(!text(input.boundary))return issue('rating.boundary','请用 6 至 150 字说明不适用条件。')
  const boundary=applicability(input.boundary)
  for(const [i,s] of scenarios.entries()){
    const field='rating.scenarios['+i+']'
    if(!s||Object.keys(s).sort().join(',')!=='category,family,task'||!concrete(s.category)||!families.has(s.family)||!text(s.task))
      return issue(field,'核对具体类别、任务类型和 6 至 150 字的操作说明。')
    if(!safeDetail(p,s.task))return issue(field+'.task','应用场景未通过隐私检查。','UNSAFE')
  }
  const different=k=>new Set(scenarios.map(s=>norm(s[k]))).size
  const global=globalScores[0]>=40&&different('category')>=3&&different('family')>=2&&distinctTasks(scenarios)>=3&&sum(globalScores)>=70
  const related=concrete(category)&&categoryScores[0]>=22&&sum(categoryScores)>=50
  const level=global?'global':related?'category':'local'
  if(!safeDetail(p,boundary,6,true))return issue('rating.boundary','不适用条件未通过隐私检查。','UNSAFE')
  if(level!=='local'&&!safeDetail(p,boundary))return issue('rating.boundary','适用范围受限，与共享评分不一致。','SCOPE')
  const scores=global?globalScores:categoryScores
  const rating={level,category,globalScores,categoryScores,transfer,scenarios,boundary}
  return {rating,scores,score:sum(scores)}
}
export function checkPolicy(policy,ids){
  requireThat(policy&&Object.keys(policy).sort().join(',')==='category,excluded,mode'&&
    ['none','selected','all','category'].includes(policy.mode)&&
    (policy.mode==='category'?concrete(policy.category):policy.category==='general')&&
    Array.isArray(policy.excluded)&&new Set(policy.excluded).size===policy.excluded.length&&
    (!policy.excluded.length||dynamic(policy))&&policy.excluded.every(x=>ids.has(x)),'请核对共享类别、范围和排除项目。')
  return policy
}
export const dynamic=policy=>policy?.mode==='all'||policy?.mode==='category'
export const permits=(policy,p)=>!policy.excluded.includes(p.id)&&(policy.mode==='all'||
  policy.mode==='category'&&concrete(p.category)&&policy.category===p.category)
export const destinations=(policy,rows)=>rows.filter(p=>p.status==='ready'&&permits(policy,p)).map(p=>p.id)

export function identity(p){
  try{
    const stat=fs.statSync(p.root,{bigint:true})
    if(!stat.isDirectory()||p.root!==fs.realpathSync.native(p.root))return null
    trustedPath(p.root,'memory','directory')
    for(const kind of types)trustedPath(p.root,'memory/'+kind+'.md')
    return hash(JSON.stringify(['shared-v1',p.id,p.root,String(stat.dev),String(stat.ino),String(stat.birthtimeNs)]))
  }catch{return null}
}
// Bind current recipients even when the grant is category-based. Future
// registrations can join a scope, replaced directories cannot inherit it.
export const matchesPin=(origin,p,binding)=>binding&&(!Object.hasOwn(origin.pins??{},p.id)?
  (!p.shareIdentity||p.shareIdentity===binding):origin.pins[p.id]===binding)
export function pinsFor(list,prior){
  const pins=new Map(Object.entries(prior??{}))
  for(const p of list)if(!pins.has(p.id))pins.set(p.id,identity(p))
  return Object.fromEntries(pins)
}
