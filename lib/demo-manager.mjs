import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {day,projects,requireThat} from './base.mjs'
import {initialize} from './setup.mjs'
import {beginRecent,endRecent,cacheAction} from './recent.mjs'
import {manage} from './manager.mjs'
import {record} from './record.mjs'
import {schedule,claim} from './organize.mjs'
import {submit} from './review.mjs'
import {relation} from './knowledge.mjs'
import {update} from './turns.mjs'
import {beginOutcome,candidate,closeReview,taskContext,cacheResult} from './outcomes.mjs'

export async function demo(){
  const parent=fs.realpathSync.native(os.tmpdir())
  const folder=fs.realpathSync.native(fs.mkdtempSync(path.join(parent,'AgentMemory-atlas-')))
  function clean(){
    requireThat(/^AgentMemory-atlas-[a-zA-Z0-9_-]+$/.test(path.relative(parent,folder))&&fs.realpathSync.native(folder)===folder,'演示目录发生变化')
    fs.rmSync(folder,{recursive:true,maxRetries:3})
  }
  try{
    const base=path.join(folder,'tool'),root=path.join(folder,'atlas')
    fs.mkdirSync(base);fs.mkdirSync(root)
    initialize('atlas',root,base)
    const [p]=projects(base),now=Date.now()
    const examples=[
      ['decisions','离线地图的分区下载','【已验证】用户可以单独下载一座城市的步行地图。首次打开时只载入所在分区，避免一次下载整座城市的全部图层。\n\n更新中断时保留旧版本，待新文件通过完整性校验后再切换。','下载与更新说明'],
      ['progress','河畔步道已完成离线校验','【已验证】断开网络后，河畔路线的里程、桥梁与补水点仍能正常显示。','离线验收清单'],
      ['profile','步行距离的显示单位','【用户要求】一公里内使用米，更远的路线以公里表示，保留一位小数。','排版约定'],
      ['mistakes','修复城南入口的重复标记','【已验证】按地点编号合并入口标记。复验时在城南两个相邻分区间切换，入口应只出现一次。','图层验收清单'],
      ['project','城市漫步地图集','【已验证】为步行者提供离线导航、无障碍路线和沿途地标。','项目简介']
    ]
    fs.writeFileSync(path.join(root,'README.md'),examples.map(x=>x.slice(1).join('\n')).join('\n\n'))
    for(const [i,[kind,title,text,source]] of examples.entries()){
      const date=day(new Date(now-i*86400000))
      fs.writeFileSync(path.join(root,'memory',kind+'.md'),'# '+kind+'\n\n## '+date+' · '+title+'\n\n'+text+'\n\n来源见['+source+'](../README.md)。\n')
    }
    cacheAction(p,'mode',{mode:'standard',apply:true})
    const prompts=['地图配色先考虑蓝色和绿色。','地图配色暂时没决定。','步道坡度如何标注？','如何展示夜间路线和路灯？','如何显示下一座桥梁的距离？']
    for(const [i,q] of prompts.entries()){
      const client=i<3?'codex':'antigravity'
      const time=now-[156,152,62,41,25][i]*3600000
      beginRecent(p,client,'demo',String(i),q,time)
      endRecent(p,client,'demo',String(i),undefined,time)
    }
    const note={target:'decisions',kind:'verified',title:'地图包的断点续传',summary:'更新过程中仍展示已下载的版本，完整性检查通过后再切换。',ref:'README.md',source:'更新说明'}
    const saved=record(p,{...note,confirm:record(p,note).confirm})
    fs.writeFileSync(path.join(root,'routes.md'),'对照离线步道图，复现桥梁入口重复显示，定位到分区边界。')
    update(p,'codex:atlas',s=>{
      beginOutcome(p,s,{explicit:true,durable:true},'codex',now-3600000)
      s.savedVersion=saved.version
      candidate(s,note,'unknown')
      candidate(s,note,'saved')
      s.saves=1
      s.ended=true
      beginOutcome(p,s,{deferred:true,readOnly:true,code:'QUESTION'},'codex',now-1200000)
      beginRecent(p,'codex','atlas','walk','为什么桥梁入口显示两次？',now-1200000,taskContext(s))
      const text='已复现桥梁入口显示错误，已定位到边界分支。'
      closeReview(s,text)
      s.ended=true
      endRecent(p,'codex','atlas','walk',text,now-1200000,cacheResult(s))
    })
    update(p,'antigravity:atlas',s=>{
      beginOutcome(p,s,{readOnly:true,code:'QUESTION'},'antigravity',now-2400000)
      s.ended=true
    })
    schedule(p,'deep')
    const work=claim(p,'codex')
    const pair=work.entries.filter(r=>r.kind==='decisions').map(r=>r.id)
    const key=kind=>work.entries.find(r=>r.kind===kind).id
    for(const [src,dst,type] of [[pair[0],key('project'),'supports'],[key('mistakes'),pair[0],'resolves'],[pair[1],pair[0],'depends']]){
      const req={action:'relate',src,dst,relation:type}
      relation(p,req,relation(p,req).confirm)
    }
    submit(p,'codex',work.token,{items:[
      {type:'merge',sources:pair,title:'离线地图的分区下载与更新',reason:'两条记录都描述了地图包更新中断时的处理方式。'},
      {type:'link',sources:[work.entries.find(r=>r.kind==='progress').id,pair[0]],relation:'supports',reason:'离线步道验收为分区下载提供了实测依据。'}
    ]})
    const session=await manage(p)
    return {...session,folder,closed:session.closed.finally(clean)}
  }catch(e){clean();throw e}
}
