#!/usr/bin/env node
import {createInterface} from 'node:readline'
import {parseArgs} from 'node:util'
import {onboard} from './lib/setup.mjs'
import {projects,errorText,safeText} from './lib/base.mjs'
import {context,render,search} from './lib/search.mjs'
import {status} from './lib/store.mjs'

const line=s=>console.log(s)
async function main() {
  const {values}=parseArgs({options:{root:{type:'string'}}})
  if(values.root){
    const plan=onboard(values)
    line('  项目 '+plan.project+' · 将登记项目并配置 Codex。已有笔记会保留。')
    for(const item of plan.changes)line('  '+(item.action==='create'?'新增':'更新')+' '+item.file)
    line('  项目笔记可能进入 Git。确认接入请输入 Y，其他输入取消。')
    const input=createInterface({input:process.stdin,historySize:0,crlfDelay:Infinity})
    for await(const raw of input){
      if(/^y$/i.test(raw.trim())){
        if(JSON.stringify(onboard(values))!==JSON.stringify(plan))throw Error('预览已变化，请重新检查')
        onboard({...values,apply:true})
        line('  已接入。请在 Codex 用 /hooks 审阅项目钩子，重新开启对话。')
        const {hookHealth}=await import('./lib/hook-health.mjs')
        const p=projects().find(x=>x.id===plan.project)
        if(p)line('  接入检查 · '+(await hookHealth(p)).message)
      }
      break
    }
    return
  }
  const list=projects()
  const input=createInterface({input:process.stdin,output:process.stdout,terminal:!!process.stdin.isTTY,historySize:0,crlfDelay:Infinity})
  let p,session
  function menu(){
    line('\n  AgentMemory  /  本地项目记忆\n')
    for(const [i,entry] of list.entries())line('  '+(i+1)+'   '+entry.label)
    line('\n  输入 /hub 打开记忆中心，或输入序号选择项目。输入 /q 退出。')
  }
  function help(){
    line('\n  输入问题直接检索，或使用以下命令')
    line('  /start  目标与进度     /check  查看索引     /archive 关键词  仅查旧版')
    line('  /switch 切换项目       /manage 管理台       /hub 记忆中心      /q 退出')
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
      if(s==='/hub'){
        const {hub}=await import('./lib/manager.mjs')
        session=await hub()
        line('  记忆中心可管理所有已登记项目。请勿转发链接，按回车关闭。\n  '+session.url)
        continue
      }
      if(!p) {
        p=list.find(x=>x.id===s.toLowerCase())??list[Number(s)-1]
        if(!p)menu()
        else {line('\n  已选 '+p.label+'。检索不会写入对话。');help()}
      } else if(s==='/switch'){p=undefined;menu()}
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
