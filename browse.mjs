#!/usr/bin/env node
import {createInterface} from 'node:readline'
import {parseArgs} from 'node:util'
import path from 'node:path'
import {onboard} from './lib/setup.mjs'
import {projects,errorText,safeText,requireThat} from './lib/base.mjs'
import {context,render,search} from './lib/search.mjs'
import {status} from './lib/store.mjs'

const line=s=>console.log(s)

function folder(text){
  const s=text.trim()
  return s.length>1&&['"',"'"].includes(s[0])&&s.endsWith(s[0])?s.slice(1,-1):s
}
function preview(root,project){
  const target={root,project}
  const plan=onboard({...target,starter:true})
  requireThat(!project||plan.registration==='existing','登记信息已变化，请重新选择项目')
  const existing=plan.registration==='existing'
  line('  项目 '+plan.project+' · '+(existing?'检查 Codex 接入。':'将登记项目并配置 Codex。')+'已有笔记会保留。')
  if(existing&&!plan.changes.length){
    line('  受管文件无需更改。')
    return {plan}
  }
  for(const item of plan.changes)line('  '+(item.action==='create'?'新增':'更新')+' '+item.file)
  for(const warning of plan.warnings??[])line('  '+warning)
  for(const detail of plan.guide.steps)line('  '+detail)
  if(plan.choice){
    // Both choices bind to one preview. Existing drag-and-drop scripts
    // that pipe Y retain the basic flow.
    line('  A  推荐自动整理 · '+plan.guide.organizer)
    line('  Y  基础接入 · 整理保持手动。')
    line('  输入 A 或 Y 确认，其他输入取消。')
    return {plan,target}
  }
  if(plan.guide.organizer)line('  '+plan.guide.organizer)
  line('  输入 Y 确认文件变更，其他输入取消。')
  return {plan,target}
}
async function complete({plan,target},answer){
  if(target){
    const key=answer.trim().toUpperCase()
    if(key!=='Y'&&!(key==='A'&&plan.choice)){line('  已取消，未写入。');return}
    const starter=!(key==='Y'&&plan.choice)
    const confirm=starter?plan.confirm:plan.basicConfirm
    requireThat(!!confirm,'请重新预览接入设置')
    const result=onboard({...target,starter,apply:true,confirm})
    line('  '+(result.registration==='new'?'已接入。':'已更新。')+
      (result.organizer==='session'?'现有客户端整理已开启。':'')+'请在 Codex 用 /hooks 审阅项目钩子，重新开启对话。')
    if(result.cache==='preserved')line('  已保留本项目原有的缓存设置。')
  }
  const p=projects().find(x=>x.id===plan.project)
  requireThat(p,'请重新核对项目登记信息')
  const {hookHealth}=await import('./lib/hook-health.mjs')
  const h=await hookHealth(p)
  line('  接入检查 · '+(h.expected?'配置匹配 '+h.configured+'/'+h.expected+'。':'')+h.message)
  line('  启用后正常交代项目任务即可。第一条有依据的进展保存后，可用 /check 查看数量。')
  return p
}
async function main() {
  const {values}=parseArgs({options:{root:{type:'string'}}})
  if(values.root!==undefined){
    const pending=preview(folder(values.root))
    if(!pending.target){await complete(pending);return}
    const input=createInterface({input:process.stdin,historySize:0,crlfDelay:Infinity})
    for await(const raw of input){await complete(pending,raw);break}
    return
  }
  let list=projects(undefined,{allowEmpty:true})
  const input=createInterface({input:process.stdin,output:process.stdout,terminal:!!process.stdin.isTTY,historySize:0,crlfDelay:Infinity})
  let p,session,pending
  function menu(){
    line('\n  AgentMemory  /  本地项目记忆\n')
    line('  '+(list.length?'接入新项目':'首次使用')+' · 拖入项目文件夹或粘贴绝对路径，回车查看改动。')
    for(const [i,entry] of list.entries())line('  '+(i+1)+'   '+entry.label)
    line('\n  '+(list.length?'输入序号选择项目，':'')+'/hub 打开记忆中心，/q 退出。')
  }
  function help(){
    line('\n  输入问题直接检索，或使用以下命令')
    line('  /start  目标与进度     /check  查看索引     /archive 关键词  仅查旧版')
    line('  /repair 检查或修复 Codex 接入    /switch 切换或接入项目')
    line('  /manage 管理台        /hub 记忆中心        /q 退出')
  }
  menu()
  const prompt=()=>{input.setPrompt(p?'\n  '+p.id+' > ':'\n  > ');if(process.stdin.isTTY)input.prompt()}
  prompt()
  for await(const raw of input){
    const s=raw.trim()
    if(session){
      session.close()
      session=undefined
      if(!s){prompt();continue}
    }
    if(['/q','/exit','退出'].includes(s))break
    try {
      if(pending){
        const choice=pending
        pending=undefined
        p=await complete(choice,s)??p
        list=projects(undefined,{allowEmpty:true})
        if(p)help()
        else menu()
      }else if(s==='/hub'){
        const {hub}=await import('./lib/manager.mjs')
        session=await hub()
        line('  记忆中心可管理所有已登记项目。请勿转发链接，按回车关闭。\n  '+session.url)
        continue
      }else if(!p&&['/help','/switch'].includes(s)){
        list=projects(undefined,{allowEmpty:true})
        menu()
      }else if((p&&s==='/repair')||(!p&&path.isAbsolute(folder(s)))){
        pending=preview(p?.root??folder(s),p?.id)
        if(!pending.target){
          const choice=pending
          pending=undefined
          p=await complete(choice)
          help()
        }
      }else if(!p) {
        p=list.find(x=>x.id===s.toLowerCase())??list[Number(s)-1]
        if(!p)menu()
        else {line('\n  已选 '+p.label+'。检索不会写入对话。');help()}
      } else if(s==='/switch'){p=undefined;list=projects();menu()}
      else if(s==='/help'||!s)help()
      else if(s==='/manage'){
        const {manage}=await import('./lib/manager.mjs')
        session=await manage(p)
        line('  本机管理地址仅供本人打开，请勿转发。按回车关闭管理台。\n  '+session.url)
        continue
      }
      else if(s==='/start')line(render(context(p)))
      else if(s==='/check'){
        const r=await status(p,{verifyModel:true})
        line('  '+r.notes+' 条记录 · '+r.vectors+' 个向量 · '+Math.round(r.bytes/1024)+' KiB · '+(r.embedded?'本地语义可用':'关键词模式'))
        if(r.reason)line(r.reason)
      } else {
        safeText(s)
        const archive=s.startsWith('/archive ')
        if(s.startsWith('/')&&!archive)help()
        else line('\n'+render(await search(p,{query:archive?s.slice(9):s,archive,limit:3}),2400))
      }
    } catch(e){line(errorText(e))}
    prompt()
  }
  session?.close()
  input.close()
}
main().catch(e=>{console.error(errorText(e));process.exitCode=1})
