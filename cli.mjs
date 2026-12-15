#!/usr/bin/env node
import {parseArgs} from 'node:util'
import {projects,selectProject,errorText,requireThat} from './lib/base.mjs'
import {render,search} from './lib/search.mjs'
import {connect,initialize} from './lib/setup.mjs'
import {diagnostics,receipt} from './lib/turns.mjs'
import {status} from './lib/store.mjs'
import {check,save,start,startText,stdinText} from './lib/service.mjs'

const help='AgentMemory · Node.js 24+ · 本地项目记忆\n'+
  '  node cli.mjs init --project ID --root ABSOLUTE_FOLDER\n'+
  '  node cli.mjs connect antigravity|codex --project ID [--apply]\n'+
  '  node cli.mjs events | receipt [--project ID]\n'+
  '  node cli.mjs list | doctor\n'+
  '  node cli.mjs start [问题] [--project ID]\n'+
  '  node cli.mjs search 问题 [--project ID] [--mode hybrid|keyword|vector] [--kind mistakes|decisions|progress|profile|project]\n'+
  '      [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--archive] [--limit 1..10] [--json]\n'+
  '  node cli.mjs check | reindex [--project ID] [--archive]\n'+
  '  node cli.mjs record [--project ID] < 经过脱敏和核实的单行 JSON\n'+
  '  项目目录内自动选择。跨项目调用必须显式指定注册 ID。查档只查归档。'
const show=value=>console.log(typeof value==='string'?value:JSON.stringify(value,null,2))
async function main() {
  const {values:v,positionals}=parseArgs({allowPositionals:true,strict:true,options:{
    project:{type:'string',short:'p'},from:{type:'string'},to:{type:'string'},kind:{type:'string'},
    root:{type:'string'},apply:{type:'boolean'},
    limit:{type:'string'},mode:{type:'string'},archive:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean',short:'h'}
  }})
  const [action,...words]=positionals
  if(!action||action==='help'||v.help)return show(help)
  if(action==='init')return show(initialize(v.project,v.root))
  const list=projects()
  if(action==='list')return show(list.map(({id,label})=>({id,label})))
  if(action==='doctor') {
    const output=[]
    for (const p of list) {
      try {output.push(await check(p))} catch(e){output.push({project:p.id,error:errorText(e)});process.exitCode=1}
    }
    return show(output)
  }
  const p=selectProject(list,v.project)
  if(action==='connect'&&words.length===1)return show(connect(p,words[0],v))
  if(action==='events')return show(diagnostics(p))
  if(action==='receipt')return show(receipt(p))
  const opts={query:words.join(' '),mode:v.mode,kind:v.kind,limit:v.limit===undefined?5:Number(v.limit),archive:v.archive,from:v.from,to:v.to}
  if(action==='start') {
    requireThat(!v.archive,'启动只读当前记录，请用 search --archive 查旧版')
    const result=await start(p,opts)
    return show(v.json?result:startText(result))
  }
  if(action==='search'||action==='find') {
    const result=await search(p,opts)
    return show(v.json?result:render(result))
  }
  requireThat(!words.length,'多余的命令参数')
  if(action==='check')return show(await check(p))
  if(action==='reindex')return show(await status(p,{archive:!!v.archive,refresh:true}))
  if(action==='record') {
    requireThat(!v.archive,'不允许写归档')
    return show(await save(p,JSON.parse(await stdinText())))
  }
  throw Error('未知子命令。请运行 node cli.mjs help')
}
main().catch(e=>{console.error(errorText(e));process.exitCode=1})
