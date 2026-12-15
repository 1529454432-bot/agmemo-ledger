#!/usr/bin/env node
// Optional smoke test for the VS Code UI, independent of the Gemini ACP test.
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {parseArgs} from 'node:util'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {projects,selectProject,home,errorText,requireThat,within} from '../lib/base.mjs'
import view from '../ide/vscode/outline.cjs'

async function main(){
  const {values:v}=parseArgs({options:{editor:{type:'string'},project:{type:'string'}}})
  requireThat(v.editor&&path.isAbsolute(v.editor)&&fs.statSync(v.editor).isFile(),'请用 --editor 提供已安装的 VS Code 程序绝对路径')
  const project=selectProject(projects(),v.project)
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'AM-editor-')))
  const profile=path.join(tmp,'profile'),extensions=path.join(tmp,'extensions')
  const receipt=path.join(tmp,'receipt.json')
  const dev=path.join(home,'ide','vscode')
  const data=view.outline(project.root)
  requireThat(data.length===2,'缺少项目资料')
  fs.mkdirSync(path.join(profile,'User'),{recursive:true})
  fs.mkdirSync(extensions)
  fs.writeFileSync(path.join(profile,'User','settings.json'),JSON.stringify({
    'telemetry.telemetryLevel':'off','update.mode':'none','extensions.autoUpdate':false,'extensions.autoCheckUpdates':false,
    'workbench.startupEditor':'none','git.enabled':false,'task.allowAutomaticTasks':'off','chat.disableAIFeatures':true
  }),{flag:'wx'})
  const env={...process.env,AM_EDITOR_RECEIPT:receipt}
  for(const k of ['ELECTRON_RUN_AS_NODE','VSCODE_IPC_HOOK_CLI','VSCODE_CWD'])delete env[k]
  const args=['--new-window','--skip-welcome','--skip-release-notes','--disable-gpu','--disable-updates',
    '--user-data-dir='+profile,'--extensions-dir='+extensions,'--extensionDevelopmentPath='+dev,
    '--extensionTestsPath='+path.join(dev,'test.cjs'),project.root]
  let complete=false
  try{
    const child=spawn(v.editor,args,{env,stdio:['ignore','pipe','pipe'],windowsHide:true,cwd:home})
    const closed=once(child,'exit')
    let tag=''
    const scan=s=>{
      const m=String(s).match(/extension did not activate automatically|goals or progress missing|Cannot find module|Cannot load extension|uncaught exception|Extension host terminated|workspace trust|requires a newer version/i)
      if(m)tag=m[0]
    }
    child.stdout.on('data',scan)
    child.stderr.on('data',scan)
    const time=setTimeout(()=>child.kill(),55000)
    try{
      const [code]=await closed
      requireThat(code===0&&fs.existsSync(receipt),'编辑器验收失败 '+String(code)+' '+tag)
      const result=JSON.parse(fs.readFileSync(receipt,'utf8'))
      requireThat(result.goals===data[0].entries.length&&result.progress===data[1].entries.length,'编辑器显示的记录数不匹配')
      console.log(JSON.stringify({project:project.id,...result}))
      complete=true
    }finally{clearTimeout(time)}
  }finally{
    const temp=fs.realpathSync.native(os.tmpdir())
    requireThat(within(temp,tmp)&&/^AM-editor-[a-z0-9_-]+$/i.test(path.relative(temp,tmp))&&fs.realpathSync.native(tmp)===tmp,'临时目录异常')
    try {fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:300})}
    catch{console.warn('编辑器临时目录仍被占用 '+path.basename(tmp));if(complete)process.exitCode=1}
  }
}
main().catch(e=>{console.error(errorText(e));process.exitCode=1})
