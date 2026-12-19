#!/usr/bin/env node
import {parseArgs} from 'node:util'
import {home,projects,selectProject,errorText,requireThat} from './lib/base.mjs'
import {render,search} from './lib/search.mjs'
import {connect,initialize,discoveryHook,onboard,projectCategory,organizerDefaults,cacheDefaults} from './lib/setup.mjs'
import {diagnostics,receipt} from './lib/turns.mjs'
import {status} from './lib/store.mjs'
import {cacheAction} from './lib/recent.mjs'
import {check,save,start,startText,stdinText} from './lib/service.mjs'

const help='AgentMemory · Node.js 24+ · 本地项目记忆\n'+
  '  node browse.mjs  粘贴项目目录，预览后选择基础接入或现有客户端自动整理\n'+
  '  node cli.mjs onboard --starter [--root ABSOLUTE_FOLDER] [--apply [--confirm DIGEST]]\n'+
  '  --starter 仅新项目在未指定安装默认时启用现有客户端整理及共享评估，可能消耗额度，高分摘要可按设置跨项目使用。\n'+
  '  node cli.mjs init --project ID --root ABSOLUTE_FOLDER\n'+
  '  node cli.mjs skills register --root BRIDGE_FOLDER [--runtime PYTHON_FOLDER] [--confirm DIGEST]\n'+
  '  node cli.mjs discover install [--auto] [--root CODEX_HOME] [--apply]\n'+
  '  node cli.mjs discover status|remove [--root CODEX_HOME] [--apply]\n'+
  '  node cli.mjs onboard [--root ABSOLUTE_FOLDER] [--project ID] [--apply]\n'+
  '  node cli.mjs connect antigravity|codex --project ID [--apply]\n'+
  '  node cli.mjs category status|general|research|software|learning|writing --project ID [--apply]\n'+
  '  node cli.mjs events | receipt [--project ID]\n'+
  '  node cli.mjs manage --all | manage --project ID | manage --demo | manage review -p ID [--demo] | manage diagnostics -p ID | manage preferences -p ID\n'+
  '  node cli.mjs cache status|list|search QUERY [--project ID]\n'+
  '  node cli.mjs cache defaults status|standard|strict [--confirm DIGEST]\n'+
  '  node cli.mjs cache mode strict|standard|encrypted [--apply] [--project ID]\n'+
  '  node cli.mjs cache retention [--short-days DAYS] [--stage-days DAYS] [--short-limit N] [--stage-limit N] [--apply] [--project ID]\n'+
  '  node cli.mjs cache compact|clear|forget ID|reveal ID [--apply] [--project ID]\n'+
  '  node cli.mjs list | doctor\n'+
  '  node cli.mjs inference status\n'+
  '  node cli.mjs history list|show ID|undo ID|purge [--confirm DIGEST] [--project ID]\n'+
  '  node cli.mjs writeback status|health|request --project ID [--confirm DIGEST]\n'+
  '  node cli.mjs writeback audit PIN --project ID [--confirm DIGEST] < JSON\n'+
  '  node cli.mjs organize status|inspect|queue|deep|cancel|suggest|graph|handoff|request [--confirm DIGEST] [--project ID]\n'+
  '  node cli.mjs organize defaults status|session|manual [--confirm DIGEST]\n'+
  '  node cli.mjs organize provider --project ID [--confirm DIGEST] < JSON\n'+
  '  node cli.mjs organize run|worker PIN --project ID\n'+
  '  node cli.mjs start [问题] [--project ID]\n'+
  '  node cli.mjs search 问题 [--project ID] [--mode hybrid|keyword|vector] [--kind mistakes|decisions|progress|profile|project]\n'+
  '      [--confidence all|verified|uncertain] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--archive] [--limit 1..10] [--json]\n'+
  '  node cli.mjs check | reindex [--project ID] [--archive]\n'+
  '  node cli.mjs record [--project ID] < 经过脱敏和核实的单行 JSON\n'+
  '  项目目录内自动选择。用 manage --all 打开记忆中心，单项目命令可用 -p 指定注册 ID。查档只查归档。'
const show=value=>console.log(typeof value==='string'?value:JSON.stringify(value,null,2))
async function main() {
  const {values:v,positionals}=parseArgs({allowPositionals:true,strict:true,options:{
    project:{type:'string',short:'p'},confirm:{type:'string'},from:{type:'string'},to:{type:'string'},kind:{type:'string'},confidence:{type:'string'},
    root:{type:'string'},runtime:{type:'string'},apply:{type:'boolean'},starter:{type:'boolean'},auto:{type:'boolean'},demo:{type:'boolean'},all:{type:'boolean'},
    'short-days':{type:'string',multiple:true},'stage-days':{type:'string',multiple:true},
    'short-limit':{type:'string',multiple:true},'stage-limit':{type:'string',multiple:true},
    limit:{type:'string'},mode:{type:'string'},archive:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean',short:'h'}
  }})
  const [action,...words]=positionals
  if(!action||action==='help'||v.help)return show(help)
  if(v.starter)requireThat(action==='onboard'&&!words.length,'--starter 只能用于 onboard')
  requireThat(!v.runtime||action==='skills','运行环境选项只用于登记技能')
  if(action==='skills'){
    requireThat(words.length===1&&words[0]==='register'&&Object.keys(v).every(k=>['root','runtime','confirm'].includes(k)),'请使用 skills register --root 指定受信任的本机桥接目录')
    const {registerSkills}=await import('./lib/skills.mjs')
    return show(registerSkills(home,v.root,v.confirm,v.runtime))
  }
  if(action==='inference'){
    requireThat(words.length===1&&words[0]==='status'&&!Object.keys(v).length,'请单独使用 inference status')
    const {channel,request,idleMs}=await import('./lib/pool.mjs')
    const endpoint=channel(home)
    const shared=process.env.AGENT_MEMORY_SHARED_MODEL!=='0'
    if(endpoint){
      try {return show({shared,running:true,...await request(endpoint)})}
      catch(e){if(!['ENOENT','ECONNREFUSED'].includes(e.code))throw e}
    }
    return show({shared,running:false,loaded:false,idleMs:idleMs()})
  }
  if(v.auto)requireThat(action==='discover'&&words[0]==='install','--auto 只能用于 discover install')
  if(action==='discover'){
    requireThat(words.length===1&&Object.keys(v).every(k=>['root','apply','auto'].includes(k)),'请检查发现钩子参数')
    return show(discoveryHook(words[0],v))
  }
  if(v.all){
    requireThat(action==='manage'&&!words.length&&Object.keys(v).length===1,'记忆中心请单独运行 manage --all')
    const {hub}=await import('./lib/manager.mjs')
    const {url}=await hub()
    return show('本机记忆中心可管理所有已登记项目。请勿转发链接。按 Ctrl+C 关闭，空闲 30 分钟后自动退出。\n'+url)
  }
  const retention=action==='cache'&&words[0]==='retention'
  const retentionKeys=['short-days','stage-days','short-limit','stage-limit']
  for(const name of retentionKeys){
    if(v[name])requireThat(retention&&v[name].length===1,'天数和条数参数仅限 cache retention，每项只能指定一次')
  }
  if(retention)requireThat(Object.keys(v).every(k=>[...retentionKeys,'project','apply','json'].includes(k)),
    '请检查保留天数和条数参数，模式需单独设置')
  if(v.demo&&!(action==='manage'&&words[0]==='review'&&words.length===1&&v.project)){
    requireThat(action==='manage'&&!words.length&&!v.project,'演示请单独运行 manage --demo')
    const {demo}=await import('./lib/demo-manager.mjs')
    const session=await demo()
    process.once('SIGINT',session.close)
    process.once('SIGTERM',session.close)
    show('临时演示项目 atlas，按 Ctrl+C 关闭并清理。\n'+session.url)
    return session.closed
  }
  if(action==='onboard'&&!words.length){
    requireThat(Object.keys(v).every(k=>['apply','root','project','starter','confirm','json'].includes(k)),
      '请检查接入选项。用 node browse.mjs 交互接入。')
    const result=onboard(v)
    delete result.basicConfirm // The alternative belongs to the interactive menu.
    if(result.guide)result.guide=result.guide.steps.join('')+(result.guide.organizer??'')
    if(result.applied){
      const {hookHealth}=await import('./lib/hook-health.mjs')
      result.health=await hookHealth(selectProject(projects(),result.project))
    }
    return show(result)
  }
  if(action==='init'){
    const result=initialize(v.project,v.root)
    if(!result.organizer)result.next='登记和笔记初始化完成。接入或检查 Codex 请运行 node browse.mjs，选择该项目后输入 /repair。'
    return show(result)
  }
  if(action==='cache'&&words[0]==='defaults'){
    requireThat(words.length===2&&Object.keys(v).every(k=>k==='confirm'),'请单独设置新项目缓存方式')
    return show(cacheDefaults(words[1],v.confirm))
  }
  if(action==='organize'&&words[0]==='defaults'){
    requireThat(words.length===2&&Object.keys(v).every(k=>k==='confirm'),'请单独设置新项目整理方式')
    return show(organizerDefaults(words[1],v.confirm))
  }
  const list=projects(home,{allowEmpty:action==='list'||action==='doctor'})
  if(action==='list')return show(list.map(({id,label})=>({id,label})))
  if(action==='doctor') {
    if(!list.length)return show({status:'empty',projects:0,next:'还没有登记项目。运行 node browse.mjs，粘贴项目文件夹的绝对路径。'})
    const {hookHealth}=await import('./lib/hook-health.mjs')
    const output=[]
    for (const p of list) {
      try {
        // Checking all indexes must not launch a client for every project.
        const codex=await hookHealth(p,()=>null)
        const next=codex.state==='missing'?'如需接入 Codex，运行 node browse.mjs，选择项目并输入 /repair。':
          codex.state==='changed'?'运行 node browse.mjs，选择项目并输入 /repair 核对受管模板。保留自定义配置。':
          codex.state==='unknown'?'本机仅检查配置。用 node cli.mjs writeback health -p '+p.id+' 核对加载和信任。':codex.message
        output.push({...await check(p),codex,next})
      }catch(e){output.push({project:p.id,error:errorText(e)});process.exitCode=1}
    }
    return show(output)
  }
  const p=selectProject(list,v.project)
  if(action==='writeback'){
    if(words[0]==='health'){
      requireThat(words.length===1&&Object.keys(v).every(k=>['project','json'].includes(k)),'请单独运行 writeback health')
      const {hookHealth}=await import('./lib/hook-health.mjs')
      return show(await hookHealth(p))
    }
    if(words[0]==='audit'){
      requireThat(v.project&&!v.apply&&words.length===2,'独立复核需要明确指定项目与模型指纹')
      const {audit}=await import('./lib/outcome-audit.mjs')
      return show(await audit(p,words[1],JSON.parse(await stdinText(12288)),v.confirm))
    }
    requireThat(!v.apply&&words.length===1&&['status','request'].includes(words[0]),'请使用 writeback status 或 request')
    const {writeback}=await import('./lib/writeback-admin.mjs')
    return show(writeback(p,words[0]==='status'?{action:'status'}:JSON.parse(await stdinText(16384)),v.confirm))
  }
  if(action==='organize'){
    const [op,pin]=words
    if(op==='run'||op==='worker'){
      requireThat(words.length===2&&v.project&&Object.keys(v).length===1,'请明确指定项目和已审核的模型指纹')
      const {runOnce,worker}=await import('./lib/provider.mjs')
      if(op==='worker')return worker(p,pin,show)
      return show(await runOnce(p,pin))
    }
    requireThat(words.length===1&&Object.keys(v).every(k=>['project','confirm'].includes(k)),'请检查整理参数')
    if(op==='provider'){
      const {provider}=await import('./lib/provider.mjs')
      return show(provider(p,JSON.parse(await stdinText(2048)),v.confirm))
    }
    const {admin}=await import('./lib/organizer-admin.mjs')
    const request=op==='request'?JSON.parse(await stdinText(65536)):{action:op}
    return show(admin(p,request,v.confirm))
  }
  if(action==='history'){
    const [op,id]=words
    requireThat(['list','show','undo','purge'].includes(op)&&words.length===(['show','undo'].includes(op)?2:1)&&
      Object.keys(v).every(k=>k==='project'||k==='confirm'&&['undo','purge'].includes(op)),'请检查版本操作参数')
    const {versions,versionDetail,purgeHistory}=await import('./lib/ledger.mjs')
    if(op==='list')return show(versions(p))
    if(op==='show')return show(versionDetail(p,id))
    if(op==='purge')return show(purgeHistory(p,v.confirm))
    const {undo}=await import('./lib/record.mjs')
    return show(undo(p,id,v.confirm))
  }
  if(action==='category'){
    requireThat(words.length===1&&Object.keys(v).every(k=>['project','apply'].includes(k)),'请检查项目类别参数')
    if(words[0]==='status'){
      requireThat(!v.apply,'查看项目类别时无需 --apply')
      return show({project:p.id,category:p.category})
    }
    return show(projectCategory(p,words[0],v))
  }
  if(action==='manage'&&words.length===1&&['review','diagnostics','preferences'].includes(words[0])){
    requireThat(Object.keys(v).every(k=>['project','demo'].includes(k)),'复核入口只接受项目和可选的体验模式')
    const {reviewLauncher}=await import('./lib/manager.mjs')
    const {reviewTrial}=await import('./lib/recent.mjs')
    const id=v.demo?reviewTrial(p,'start'):''
    const launcher=await reviewLauncher(p)
    return show(launcher.link(id,words[0]))
  }
  if(action==='manage'&&!words.length){
    const {manage}=await import('./lib/manager.mjs')
    const {url}=await manage(p)
    return show('本机管理地址仅供本人打开，请勿转发。按 Ctrl+C 关闭，空闲 30 分钟后自动退出。\n'+url)
  }
  if(action==='cache'){
    const [op='status',...rest]=words
    requireThat(op==='search'||rest.length===(['mode','forget','reveal'].includes(op)?1:0),'请检查缓存命令参数')
    if(retention)return show(cacheAction(p,op,{shortDays:v['short-days']?.[0],stageDays:v['stage-days']?.[0],
      shortLimit:v['short-limit']?.[0],stageLimit:v['stage-limit']?.[0],apply:v.apply}))
    return show(cacheAction(p,op,{mode:rest[0],id:rest[0],query:rest.join(' '),apply:v.apply}))
  }
  if(action==='connect'&&words.length===1){
    const result=connect(p,words[0],v)
    if(result.applied&&words[0]==='codex'){
      const {hookHealth}=await import('./lib/hook-health.mjs')
      result.health=await hookHealth(p)
    }
    return show(result)
  }
  if(action==='events')return show(diagnostics(p))
  if(action==='receipt')return show(receipt(p))
  const opts={query:words.join(' '),mode:v.mode,kind:v.kind,confidence:v.confidence,limit:v.limit===undefined?5:Number(v.limit),archive:v.archive,from:v.from,to:v.to}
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
