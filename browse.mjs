#!/usr/bin/env node
import {createInterface} from 'node:readline'
import {projects,errorText,safeText} from './lib/base.mjs'
import {context,render,search} from './lib/search.mjs'
import {status} from './lib/store.mjs'

const line=s=>console.log(s)
async function main() {
  const list=projects()
  const input=createInterface({input:process.stdin,output:process.stdout,terminal:!!process.stdin.isTTY,historySize:0,crlfDelay:Infinity})
  let p
  function menu(){
    line('\n  AgentMemory  /  本地项目记忆\n')
    for(const [i,entry] of list.entries())line('  '+(i+1)+'   '+entry.label)
    line('\n  输入序号选择项目。输入 /q 退出。')
  }
  function help(){
    line('\n  输入问题直接检索，或使用以下命令')
    line('  /start  目标与进度     /check  查看索引     /archive 关键词  仅查旧版')
    line('  /switch 切换项目       /help   帮助         /q              退出')
  }
  menu()
  const prompt=()=>{input.setPrompt(p?'\n  '+p.id+' > ':'\n  > ');if(process.stdin.isTTY)input.prompt()}
  prompt()
  for await(const raw of input){
    const s=raw.trim()
    if(['/q','/exit','退出'].includes(s))break
    try {
      if(!p) {
        p=list.find(x=>x.id===s.toLowerCase())??list[Number(s)-1]
        if(!p)menu()
        else {line('\n  已选 '+p.label+'。检索不会写入对话。');help()}
      } else if(s==='/switch'){p=undefined;menu()}
      else if(s==='/help'||!s)help()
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
  input.close()
}
main().catch(e=>{console.error(errorText(e));process.exitCode=1})
