#!/usr/bin/env node
import {parseArgs} from 'node:util'
import {errorText,projects,selectProject,validateCwd} from './lib/base.mjs'
import {protocol} from './lib/protocol.mjs'
const send=r=>{if(r)process.stdout.write(JSON.stringify(r)+'\n')}
const parseError=()=>send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON line'}})
async function serve(){
  const {values}=parseArgs({options:{project:{type:'string'},client:{type:'string'}}})
  const p=selectProject(projects(),values.project)
  validateCwd(p,process.cwd())
  const dispatch=protocol(p,values.client,process.cwd())
  let buffer='',skip=false
  process.stdin.setEncoding('utf8')
  for await(const chunk of process.stdin) {
    const lines=chunk.split('\n')
    for(let i=0;i<lines.length;i++){
      if(!skip){
        buffer+=lines[i]
        if(buffer.length>131072){skip=true;buffer=''}
      }
      if(i===lines.length-1)break
      if(skip)parseError()
      else if(buffer.trim()){
        let req
        try{req=JSON.parse(buffer)}catch{parseError()}
        if(req!==undefined)send(await dispatch(req))
      }
      buffer='';skip=false
    }
  }
}
serve().catch(e=>{console.error(errorText(e));process.exitCode=1})
