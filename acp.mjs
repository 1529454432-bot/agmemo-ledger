#!/usr/bin/env node
// Optional project-specific ACP agent launcher. It is never activated globally.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {parseArgs} from 'node:util'
import {createInterface} from 'node:readline'
import {errorText,projects,selectProject,requireThat} from './lib/base.mjs'
import {bindSession,configuration} from './lib/acp.mjs'

async function main(){
  const {values}=parseArgs({options:{project:{type:'string'},print:{type:'boolean'}}})
  requireThat(values.project,'请明确提供 --project ID')
  const p=selectProject(projects(),values.project)
  if(values.print)return console.log(JSON.stringify(configuration(p),null,2))
  const child=spawn(process.platform==='win32'?'agy.exe':'agy',['acp','--stdio','--disable-telemetry'],
    {cwd:p.root,windowsHide:true,stdio:['pipe','pipe','inherit']})
  const closed=once(child,'close').catch(()=>[1])
  const reader=createInterface({input:process.stdin,crlfDelay:Infinity})
  child.stdout.pipe(process.stdout,{end:false})
  child.stdin.on('error',()=>reader.close())
  child.on('error',()=>{reader.close();process.stdin.pause()})
  child.on('close',()=>{reader.close();process.stdin.pause()})
  try{
    for await(const raw of reader){
      if(!raw.trim())continue
      let next
      try{next=bindSession(p,raw)}
      catch(err){
        const {id}=JSON.parse(raw)
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32602,message:errorText(err)}})+'\n')
        continue
      }
      if(!child.stdin.write(next+'\n'))await once(child.stdin,'drain')
    }
  }finally{
    child.stdin.end()
    const timer=setTimeout(()=>child.kill(),3500)
    try{const [code]=await closed;process.exitCode=code??1}finally{clearTimeout(timer)}
  }
}
main().catch(e=>{console.error(errorText(e));process.exitCode=1})
