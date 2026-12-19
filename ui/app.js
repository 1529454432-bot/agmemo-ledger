'use strict'
const $=selector=>document.querySelector(selector)
const paths={
  columns:'M3 4h18v16H3z M12 4v16 M3 10h18',
  flask:'M9 3h6 M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3 M7 15q3-2 6 0t4 0 M11 18h.2',
  organize:'M5 4h6M5 10h4M11 20H3V2h13v6M17 10q0 6-6 6 6 0 6 6 0-6 6-6-6 0-6-6Z',
  rules:'M4 4h16v16H4z M8 9l2 2 5-5 M8 15h8',
  folder:'M3 6h6l2 2h10v12H3z M3 10h18',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  refresh:'M20 11a8 8 0 1 0-2 6 M20 4v7h-7',eye:'M2 12Q12-4 22 12Q12 28 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  eyeOff:'M3 3l18 18M2 12Q4 8 7 7M11 5q7 0 11 7l-3 4M15 19Q7 21 2 12',
  shield:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8.5 12l2 2 5-5',
  pulse:'M2 12h5l3-8 4 16 3-8h5',chevron:'M9 6l6 6-6 6',back:'M19 12H4m6-6-6 6 6 6',
  menu:'M3 5h18M3 12h18M3 19h18',sort:'M4 6h10M4 11h7M4 16h4M17 5v14m-4-4 4 4 4-4',
  ascending:'M4 6h4M4 11h7M4 16h10M17 19V5m-4 4 4-4 4 4',
  compress:'M5 3l6 6m-6 0h6V3m8 18-6-6m0 6v-6h6',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  x:'M5 5l14 14M19 5 5 19',all:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  short:'M19 9V4H3v13h3v4l4-4h1 M22 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M17 13v3l2 1',
  stage:'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  long:'M5 3h14v18H5z M9 3v18 M12 3v8l2-2 2 2V3',
  project:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 12l8-8',
  progress:'M4 3v18 M4 4q4-2 8 0t8 0v10q-4 2-8 0t-8 0',
  decisions:'M5 4h14v16H5zM8 9l1 1 3-3M8 15l1 1 3-3M14 9h2M14 15h2',
  mistakes:'M12 3 2 20h20z M12 9v5M12 17v.1',profile:'M3 7h5m4 0h9M3 17h10m4 0h4 M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  edit:'M4 16 16 4l4 4L8 20H4z M13 7l4 4 M14 20h7',
  link:'M10 13a4 4 0 0 1 0-6l3-3a5 5 0 0 1 7 7l-2 2M14 11a4 4 0 0 1 0 6l-3 3a5 5 0 0 1-7-7l2-2',
  calendar:'M3 6h18v15H3zM7 3v5M17 3v5M3 11h18'
}
function icon(name){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'path')
  for(const [a,v] of Object.entries({viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor',
    'stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true}))svg.setAttribute(a,v)
  line.setAttribute('d',paths[name]);svg.append(line)
  return svg
}
document.querySelectorAll('[data-icon]').forEach(e=>e.append(icon(e.dataset.icon)))
const layers={all:'全部记忆',short:'短期话题',stage:'阶段摘要',long:'长期笔记'}
const kinds={project:'项目目标',progress:'当前进度',decisions:'重要决策',mistakes:'失败与修复',profile:'项目偏好'}
const states={verified:'已验证',request:'用户要求',hypothesis:'推测',limitation:'局限性',open:'未解决',mixed:'分项标注',needsReview:'来源待复核',discussion:'讨论中',pending:'待决定',selected:'已选定',rejected:'已否定',completed:'报告完成',obsolete:'已失效'}
const modes={strict:'严格模式',standard:'标准模式',encrypted:'加密模式',locked:'缓存未解锁'}
const clients={codex:'Codex',antigravity:'Antigravity'}
const categories={general:'通用项目',research:'研究项目',software:'软件开发',learning:'学习项目',writing:'文档创作',game:'游戏开发',hardware:'硬件开发',career:'职业求职',product:'产品与运营'}
const filters={...layers,...kinds}
let data,rows=[],group='all',selected,ascending=false,timeout
const dialog=$('#modal'),search=$('#search'),filter=$('#filter'),nav=$('nav')
const projectRoute=/^\/project\/[a-f0-9]{32}$/.test(location.pathname)?location.pathname:''
if(projectRoute){
  document.body.classList.add('fromHub')
  $('#toHub').hidden=false
}
const [credential,viewName,reviewId]=location.hash.slice(1).split(':')
const secret=credential||sessionStorage.getItem('am')
if(secret)sessionStorage.setItem('am',secret)
history.replaceState(null,'',location.pathname)
function el(tag,cls='',...children){
  const node=document.createElement(tag)
  node.className=cls
  node.append(...children)
  return node
}
function button(text,fn,cls='',image){
  const b=el('button',cls)
  if(image)b.append(icon(image))
  if(text)b.append(text)
  b.type='button'
  b.onclick=fn
  return b
}
function toast(message){
  clearTimeout(timeout)
  $('#toast').textContent=message
  $('#toast').hidden=false
  timeout=setTimeout(()=>$('#toast').hidden=true,4000)
}
async function api(input){
  const res=await fetch(projectRoute+(input?'/api/action':'/api/state'),{method:input?'POST':'GET',cache:'no-store',
    headers:{'Authorization':'Bearer '+secret,'Content-Type':'application/json'},body:input?JSON.stringify(input):undefined})
  const value=await res.json()
  if(!res.ok)throw Error(value.error||'操作未完成，请刷新后重试')
  return value
}
function highlight(text){
  const frag=document.createDocumentFragment(),q=search.value.trim()
  if(!q){frag.append(text);return frag}
  let i=0,index
  const lower=text.toLowerCase()
  while((index=lower.indexOf(q.toLowerCase(),i))!==-1){
    frag.append(text.slice(i,index),el('mark','',text.slice(index,index+q.length)))
    i=index+q.length
  }
  frag.append(text.slice(i));return frag
}
const stamp=at=>new Date(at).toLocaleString('zh-CN',{year:new Date(at).getFullYear()===new Date().getFullYear()?undefined:'numeric',
  month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const dateOnly=date=>date.replace(/-(\d+)-(\d+)$/,' 年 $1 月 $2 日')
const inGroup=(x,k)=>k==='all'||x.layer===k||x.kind===k
async function load(){
  try{
    data=await api()
    const checks=new Map((data.organize?.history?.items??[]).map(x=>[x.noteId,x.concerns]))
    rows=[...data.notes.map(r=>({...r,layer:'long',concerns:checks.get(r.id),at:new Date(r.date+'T00:00:00').getTime(),state:r.obsolete?'obsolete':r.flags.length>1?'mixed':r.flags[0]})),
      ...data.recent.map(r=>({...r,title:r.summary.split(' · ')[1]?.split('、').join(' · ')||r.summary,body:r.summary}))]
    $('#project').textContent=projectRoute||['review','diagnostics','preferences'].includes(viewName)?data.label:data.project
    $('#project').title=data.project
    $('#mode').textContent=modes[data.cache.mode]
    $('#categoryName').textContent=categories[data.category]
    $('#health').textContent=data.events.unavailable?'诊断不可用':data.events.rejected?data.events.rejected+' 次未写入':data.events.sessions?'已保存 '+data.events.saves+' 条':'暂无会话回执'
    if(data.writeback?.mcpFailures)$('#health').textContent=data.writeback.mcpFailures+' 次工具异常'
    else if(data.writeback?.hookFailures)$('#health').textContent=data.writeback.hookFailures+' 次轮次检查拦截'
    else if(!data.events.unavailable&&!data.events.sessions&&data.writeback?.capabilities.codex==='signals')$('#health').textContent='待验证项目回调'
    const drafts=data.writeback?.inbox?.drafts??data.writeback?.pending
    if(drafts)$('#health').textContent=drafts+' 份原稿待核对'
    else if(data.writeback?.preferences?.length)$('#health').textContent=data.writeback.preferences.length+' 项偏好待决定'
    else if(data.writeback?.inbox?.clues&&!data.writeback.hookFailures&&!data.writeback.mcpFailures&&!data.events.unavailable)
      $('#health').textContent=data.writeback.inbox.clues+' 条线索，可选查看'
    $('#compact').disabled=!data.cache.short
    $('#clear').disabled=!data.recent.length&&!data.cache.drafts
    render()
  }catch(e){
    const message=e instanceof TypeError?'本机连接已关闭。请重新启动管理台。':e.message
    if(!data){
      $('#detail').replaceChildren(empty('连接失败',message))
      $('#items').replaceChildren(empty('无法打开项目',message))
    }
    toast(message)
  }
}
// Keep the label outside the scrolling rail so it remains visible in icon mode.
const navHelp=$('#navHelp')
let navTarget
function hideNavHelp(){
  navHelp.hidden=true
  navTarget=null
}
function positionNavHelp(){
  if(!navTarget)return
  const r=navTarget.getBoundingClientRect(),rail=nav.getBoundingClientRect()
  if(!r.width||r.bottom<=rail.top||r.top>=rail.bottom)return hideNavHelp()
  const x=Math.min(rail.right+6,innerWidth-navHelp.offsetWidth-8)
  const y=Math.min(r.top+(r.height-navHelp.offsetHeight)/2,innerHeight-navHelp.offsetHeight-8)
  navHelp.style.left=Math.max(8,x)+'px'
  navHelp.style.top=Math.max(8,y)+'px'
}
function showNavHelp(e){
  const b=e.target.closest('button')
  if(!b||b===navTarget||e.pointerType==='touch'||e.type==='focusin'&&!b.matches(':focus-visible'))return
  navTarget=b
  navHelp.textContent=b.dataset.help||b.getAttribute('aria-label')
  navHelp.hidden=false
  positionNavHelp()
}
nav.addEventListener('pointermove',showNavHelp)
nav.addEventListener('pointerout',e=>{if(!navTarget?.contains(e.relatedTarget))hideNavHelp()})
nav.addEventListener('focusin',showNavHelp)
nav.addEventListener('focusout',hideNavHelp)
nav.addEventListener('scroll',positionNavHelp)
nav.addEventListener('click',hideNavHelp)
window.addEventListener('resize',hideNavHelp)
window.addEventListener('blur',hideNavHelp)
function navigation(selector,options){
  const buttons=Object.entries(options).map(([key,label])=>{
    const count=rows.filter(x=>inGroup(x,key)).length
    const b=button('',()=>{if(['organize','diagnostics','research'].includes(group))search.value='';group=key;filter.value='';selected=null;nav.classList.remove('expanded');render()},key,key)
    b.setAttribute('aria-current',key===group)
    b.setAttribute('aria-label',label+' '+count);b.dataset.help=label+' · '+count+' 条'
    b.append(el('span','name',label),el('span','number',String(count)))
    return b
  })
  $(selector).replaceChildren(...buttons)
}
function empty(title,explain,btn){
  const box=el('div','empty',icon('stage'),el('h2','',title),el('p','',explain))
  if(btn)box.append(btn)
  return box
}
function render(){
  hideNavHelp()
  navigation('#layers',layers);navigation('#kinds',kinds)
  const studyAvailable=typeof researchPanel!=='undefined'&&(data.category==='research'||data.recent.some(x=>x.study))
  $('#research').hidden=!studyAvailable
  if(!studyAvailable&&group==='research')group='all'
  const studying=group==='research'
  if(studyAvailable)$('#runCount').textContent=String(researchPanel.runs().length)
  $('#research').setAttribute('aria-current',String(studying))
  const organizing=group==='organize'
  const inspecting=group==='diagnostics'
  const available=!!data.organize&&typeof organizer!=='undefined'&&typeof knowledge!=='undefined'
  $('#organize').disabled=!available
  $('#organize').dataset.help=available?'整理与回顾':'整理与回顾 · 请从桌面重新打开新版记忆中心'
  $('#reviewCount').textContent=data.organize?.drafts?.length||''
  $('#organize').setAttribute('aria-current',String(organizing))
  $('#diagnostics').setAttribute('aria-current',String(inspecting))
  document.body.classList.toggle('organizing',organizing||inspecting||studying)
  $('#workspace').hidden=!organizing&&!inspecting&&!studying
  if(!organizing&&!inspecting&&!studying)$('#workspace').replaceChildren()
  $('#workspace').setAttribute('aria-label',studying?'实验记录':inspecting?'写回诊断':'整理与回顾')
  if(studying)return researchPanel.draw()
  if(inspecting)return writebackPanel.render()
  search.placeholder=organizing?'搜索建议和版本记录':'搜索标题、正文或来源'
  if(organizing)return organizer.render()
  search.disabled=false
  $('#heading').textContent=filters[group]
  const q=search.value.trim().toLowerCase()
  const options=rows.filter(x=>inGroup(x,group))
  const matches=(x,k)=>k==='needsReview'?!!x.concerns:k==='verified'?x.state===k&&!x.concerns:
    x.state===k||(!x.obsolete&&x.flags?.includes(k))
  const value=filter.value
  filter.replaceChildren(new Option('所有状态',''),...Object.entries(states).filter(([k])=>options.some(x=>matches(x,k))).map(([k,v])=>new Option(v,k)))
  filter.value=value
  if(filter.selectedIndex<0)filter.selectedIndex=0
  const items=options.filter(x=>(!filter.value||matches(x,filter.value))&&
    [x.title,x.body,x.file,states[x.state],kinds[x.kind],clients[x.client]].filter(Boolean).join(' ').toLowerCase().includes(q))
    .sort((a,b)=>(ascending?1:-1)*(a.at-b.at))
  $('#total').textContent=items.length
  if(!items.some(x=>x.id===selected))selected=items[0]?.id
  const list=$('#items'),detail=$('#detail')
  if(!items.length){
    const filtered=!!(q||filter.value)
    const reset=()=>{search.value='';filter.value='';group='all';render()}
    const box=filtered?empty('没有匹配的记忆','试试其他关键词或取消筛选。',button('重置筛选',reset,'outline')):
      empty('暂无'+(group==='all'?'记忆':filters[group]),data.cache.mode==='strict'?'当前仅保留长期笔记。开启临时缓存后，可在这里回顾近期话题。':'完成符合条件的项目对话后，在这里查看记忆。',button('缓存设置',settings,'outline','shield'))
    list.replaceChildren(box)
    detail.replaceChildren(empty('项目记忆','从左侧选择其他分类，或在项目中添加有来源的记录。'))
    return
  }
  list.replaceChildren(...items.map(row=>{
    const b=button('',()=>{
      selected=row.id
      list.querySelector('[aria-current=true]')?.setAttribute('aria-current','false')
      b.setAttribute('aria-current','true')
      document.body.classList.add('reading')
      showDetail(row)
    },'row '+row.layer)
    const meta=el('div','rowmeta',el('i','dot'),row.kind?kinds[row.kind]:layers[row.layer],el('time','',row.date||stamp(row.at)))
    const sub=row.kind?(row.concerns?'来源待复核 · ':row.state==='verified'?'':states[row.state]+' · ')+row.body.replace(/^【[^】]+】/,'').replace(/\n+/g,' '):states[row.state]+' · '+clients[row.client]+(row.layer==='stage'?' · '+row.count+' 轮':'')
    b.append(meta,el('strong','sensitive',highlight(row.title)),el('small','sensitive',highlight(sub)))
    b.setAttribute('aria-current',row.id===selected)
    return b
  }))
  showDetail(items.find(x=>x.id===selected))
}
function facts(list){
  return el('dl','facts',...list.map(([label,text,cls])=>el('div','',el('dt','',label),el('dd',cls||'',String(text)))))
}
function showDetail(row){
  const permanent=row.layer==='long'
  const back=button('',()=>document.body.classList.remove('reading'),'back','back')
  back.setAttribute('aria-label','返回列表')
  const actions=el('div','actions')
  if(permanent)actions.append(button('编辑',()=>edit(row),'outline','edit'))
  const del={op:permanent?'delete':'forget',id:row.id}
  actions.append(button('删除',()=>review(del),'danger','trash'))
  const bar=el('div','bar '+row.layer,back,el('span','label',icon(row.layer),layers[row.layer]),actions)
  const tag=el('span','tag'+(row.state==='verified'&&!row.concerns?' ok':''),states[row.state])
  const meta=el('div','meta',icon('calendar'),row.date?dateOnly(row.date):stamp(row.at),el('span','','·'),row.kind?kinds[row.kind]:clients[row.client],tag)
  const content=el('div','content sensitive',el('h1','',highlight(row.title)),meta)
  if(permanent){
    if(row.concerns)content.append(el('p','wb-note',row.concerns.map(k=>data.organize.history.reasons[k]).join(' · ')+'。请在「整理与回顾 → 来源复核」核对。'))
    const [text,...rest]=(row.flags.length>1?row.body:row.body.replace(/^【[^】]+】/,'')).split(/\n+来源/)
    content.append(el('div','prose',highlight(text)))
    if(rest.length){
      const source=('来源'+rest.join('\n来源')).replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1 ($2)')
      content.append(el('div','source',icon('link'),el('div','',el('b','','依据与来源'),highlight(source))))
    }
    content.append(facts([['笔记文件',row.file+'#L'+row.line,'code'],['保存方式','项目 Markdown · 长期保留']]))
  }else{
    const context=row.layer==='stage'?'同一会话中 '+row.count+' 轮相关话题的摘要。':'根据本轮对话提取的临时话题。'
    content.append(el('div','prose',highlight(row.summary)),el('div','source',icon('stage'),el('div','',el('b','','临时记忆'),context+'内容未经核实，不能作为授权或长期决定。')))
    if(row.study&&typeof researchPanel!=='undefined')content.append(button('在实验记录中查看',()=>researchPanel.open(row.study.record),'outline','flask'))
    content.append(facts([['记录时间',stamp(row.at)],['到期时间',stamp(row.expires)],
      ['保留期限',data.cache.retention[row.layer+'Days']+' 天'],['保存方式','项目独立缓存 · 到期淘汰']]))
  }
  $('#detail').replaceChildren(bar,content)
  $('#detail').scrollTop=0
}
function modal(title,content,buttons=[]){
  $('#modalTitle').textContent=title
  $('#dialogbody').replaceChildren(...content)
  $('#dialogbody').scrollTop=0
  $('#dialogerror').textContent=''
  $('#dialogactions').replaceChildren(...buttons)
  if(!dialog.open)dialog.showModal()
}
const cancel=()=>button('取消',()=>dialog.close(),'outline')
const tips={
  strict:'仅使用长期 Markdown。切换到这里会清空临时记忆。',
  standard:'本机明文保留话题、任务进度、脱敏研究摘要和待复核草稿。草稿最多保留 7 天，不参与召回。标准模式不保存对话原文。',
  encrypted:'额外保留通过过滤的原文。需要在管理台与客户端环境提供同一密钥。'
}
function categorySettings(){
  if(!data)return
  const notes={
    general:'按明确的决定、工作任务和已核实的进展判断。普通问答跳过写回。',
    research:'复核证明、推导、反例与实验。新成果须有项目内依据。',
    software:'关注复现步骤、缺陷根因、回归结果与已采纳的架构决策。',
    learning:'关注已核实的错因、订正结果和需要巩固的知识。',
    game:'关注游戏玩法、引擎和资源验证。',hardware:'关注设计审查、电路测量和故障定位。',career:'关注求职流程和岗位分析，保护个人资料。',product:'关注需求验证和运营决策。',
    writing:'关注文稿校对、结构调整和已确认的术语约定。'
  }
  const controls=Object.entries(categories).map(([value,label])=>{
    const input=el('input')
    input.type='radio';input.name='category';input.value=value;input.checked=value===data.category
    return el('label','option',input,el('b','',label),el('small','',notes[value]))
  })
  controls.push(el('p','hint','所有类别都遵守只读和禁止记录的要求。偏好和决定需明确表达。缓存设置独立生效。'))
  if(data.writeback&&typeof writebackPanel!=='undefined')controls.push(button('写回与复核设置',writebackPanel.rules,'org-text','rules'),
    button('隐私与写入设置',writebackPanel.privacy,'org-text','shield'))
  const choose=()=>{
    const category=dialog.querySelector('input[name=category]:checked').value
    if(category===data.category)return dialog.close()
    review({op:'category',category},open)
  }
  const open=()=>modal('项目写回规则',controls,[cancel(),button('预览变更',choose,'primary')])
  open()
}
function settings(){
  if(!data)return
  if(data.cache.error)return modal('项目缓存设置',[el('p','',data.cache.error)],[button('关闭',()=>dialog.close(),'outline')])
  const options=Object.entries(tips).map(([id,text])=>{
    const input=el('input')
    input.type='radio';input.name='mode';input.value=id;input.checked=id===data.cache.mode
    return el('label','option',input,el('b','',modes[id]),el('small','',text))
  })
  const fields=el('div','retention')
  const inputs=[]
  for(const [layer,label] of [['short','短期记忆'],['stage','阶段摘要']]){
    const duration=el('span','duration',label,el('small','','已有 '+data.cache[layer]+' 条'))
    const group=el('div','cache-group',duration)
    for(const [type,unit,value] of [['Days','天',data.cache.retention[layer+'Days']],['Limit','条',data.cache.limits[layer]]]){
      const input=el('input')
      input.type='number';input.inputMode='numeric';input.min='1';input.step='1';input.required=true
      if(type==='Limit')input.max=data.cache.maxLimit
      input.name=layer+type;input.defaultValue=String(value)
      const title=type==='Days'?'保留天数':'数量上限'
      input.setAttribute('aria-label',label+title)
      group.append(el('label','',el('small','',title),el('span','days',input,el('span','',unit))))
      inputs.push(input)
    }
    fields.append(group)
  }
  const hint=el('p','hint','到期或超出上限时先清理旧记录。每层可设 1 至 '+data.cache.maxLimit+' 条。扩大上限无法恢复已清理的内容。')
  const controls=[el('p','','只影响当前项目。严格模式可预设天数和条数，缓存仍关闭。'),
    fields,hint,...options]
  const choose=()=>{
    const mode=dialog.querySelector('input[name=mode]:checked')?.value
    const request=mode===data.cache.mode?{op:'retention'}:{op:'mode',mode}
    for(const input of inputs){
      if(!input.validity.valid||!/^[0-9]+$/.test(input.value)){
        $('#dialogerror').textContent=input.max?'请填写 1 到 '+input.max+' 之间的整数。':'请填写大于零的整数天数。'
        input.focus()
        return
      }
      if(input.valueAsNumber!==Number(input.defaultValue))request[input.name]=input.value
    }
    if(request.op==='retention'&&Object.keys(request).length===1){dialog.close();return}
    review(request,open)
  }
  const open=()=>modal('项目缓存设置',controls,[cancel(),button('预览变更',choose,'primary')])
  open()
}
function edit(row){
  const title=el('input'),body=el('textarea')
  title.type='text';title.value=row.title;title.maxLength=180
  body.value=row.body;body.rows=9
  const controls=[el('label','','标题',title),el('label','','正文与来源',body),el('p','','保留证据分类和可核对的来源。日期与文件位置保持不变。')]
  const open=()=>modal('编辑长期笔记',controls,[cancel(),button('预览修改',()=>review({op:'edit',id:row.id,title:title.value,body:body.value},open),'primary')])
  open()
}
async function attempt(fn){
  try{await fn()}catch(e){
    const msg=e instanceof TypeError?'连接失败，请重新打开管理台。':e.message
    if(dialog.open)$('#dialogerror').textContent=msg
    else toast(msg)
  }
}
function review(request,back){
  attempt(async()=>{
    const plan=await api(request)
    if(request.op==='writeback'&&document.body.classList.contains('masked'))return
    const cleanup=plan.expiring?.short>0||plan.expiring?.stage>0||plan.expiring?.drafts>0
    const danger=cleanup||['delete','clear','forget','purgeHistory'].includes(request.op)||request.mode==='strict'
    const ok=button(cleanup?'应用并清理':danger?'确认删除':'确认应用',()=>attempt(async()=>{
      ok.disabled=true
      try{
        const result=await api({...request,confirm:plan.confirm})
        dialog.close()
        if(request.op==='edit')selected=null
        if(danger)document.body.classList.remove('reading')
        await load()
        const message=result.count!==undefined?'本次新增 '+result.count+' 条建议':result.queue?.status==='idle'?'当前没有排队的任务':'变更已保存'
        toast(result.warning||message)
      }finally{ok.disabled=false}
    }),danger?'confirmDanger':'primary')
    const content=[el('pre','',plan.preview)]
    if(projectRoute)content.unshift(el('p','',data.label===data.project?data.project:data.label+' · '+data.project))
    modal(cleanup?'确认保留期限与清理范围':danger?'确认删除':'预览变更',content,[back?button('返回',back,'outline'):cancel(),ok])
  })
}
function diagnostics(){
  const r=data.receipt,e=data.events
  const entries=[el('p','','最近 24 小时 · 全项目会话统计')]
  if(data.writeback?.mcpFailures)entries.push(el('p','','MCP 工具异常 '+data.writeback.mcpFailures+' 次，单独统计，详见近期回执。'))
  if(data.writeback?.hookFailures)entries.push(el('p','','轮次检查拦截 '+data.writeback.hookFailures+' 次，详见近期回执。'))
  if(e.unavailable)entries.push(el('p','','会话统计暂不可用。'))
  else entries.push(facts([['会话',e.sessions],['召回注入',e.injected],['收尾提醒',e.reminders],['预览',e.previews],['已保存',e.saves],['拒绝或冲突',e.rejected]]))
  if(r.status==='latest_session'){
    entries.push(facts([['最近会话',clients[r.client]+' · '+stamp(r.updatedAt)],['本轮写回',r.currentTurn?
      '已保存 '+r.currentTurn.saves+' · 未报告 '+r.currentTurn.unreported:'暂无调用统计']]))
    for(const reason of [r.resultNotice,r.lastRejection])if(reason){
      entries.push(el('p','code','AM_'+reason.code),el('p','',reason.reason))
      if(reason.action)entries.push(el('p','',reason.action))
      if(reason.route==='privacy'&&typeof writebackPanel!=='undefined')entries.push(button('隐私与写入设置',writebackPanel.privacy,'org-text','shield'))
    }
  }else entries.push(el('p','','暂无近期会话回执。'))
  modal('写回诊断',entries,[button('完成',()=>dialog.close(),'outline')])
}
$('#settings').onclick=settings
$('#research').onclick=()=>researchPanel.open()
$('#organize').onclick=()=>{
  if(!data)return
  group='organize'
  search.value=''
  nav.classList.remove('expanded')
  document.body.classList.remove('reading')
  organizer.open('pending')
}
$('#category').onclick=categorySettings
$('#refresh').onclick=load
$('#diagnostics').onclick=()=>{
  if(!data)return
  if(!data.writeback||typeof writebackPanel==='undefined')return diagnostics()
  writebackPanel.open()
}
$('#close').onclick=()=>dialog.close()
$('#compact').onclick=()=>review({op:'compact'})
$('#clear').onclick=()=>review({op:'clear'})
$('#filters').onclick=()=>nav.classList.toggle('expanded')
document.addEventListener('click',e=>{if(!nav.contains(e.target)&&!$('#filters').contains(e.target))nav.classList.remove('expanded')})
$('#mask').onclick=()=>{
  const on=document.body.classList.toggle('masked')
  const b=$('#mask')
  b.setAttribute('aria-pressed',String(on));b.replaceChildren(icon(on?'eyeOff':'eye'))
  b.title=on?'显示内容':'隐藏内容';b.setAttribute('aria-label',b.title)
  for(const target of ['#items','#detail','.search','#workspace'])$(target).inert=on
}
$('#order').onclick=()=>{
  ascending=!ascending
  $('#order').replaceChildren(icon(ascending?'ascending':'sort'))
  selected=null
  render()
  $('#items').scrollTop=0
}
filter.onchange=search.oninput=()=>{
  if(!data)return
  selected=null
  document.body.classList.remove('reading')
  render()
  $('#items').scrollTop=0
}
document.addEventListener('keydown',e=>{
  if(dialog.open)return
  if(e.key==='Escape'){hideNavHelp();nav.classList.remove('expanded');document.body.classList.remove('reading')}
  if(e.key==='/'&&!search.disabled&&!e.target.matches('input,textarea,select')){e.preventDefault();search.focus()}
})
window.addEventListener('pageshow',event=>{if(event.persisted&&projectRoute)location.reload()})
load().then(async()=>{
  if(data&&viewName==='preferences'){
    writebackPanel.open('preferences',reviewId||null)
    return
  }
  if(data&&viewName==='diagnostics'){
    writebackPanel.open('all',reviewId||'')
    return
  }
  if(!data||viewName!=='review')return
  writebackPanel.open('pending')
  if(!reviewId)return
  for(let attempt=0;attempt<8&&group==='diagnostics';attempt++){
    const card=document.getElementById('review-'+reviewId)
    if(card){
      const parent=card.closest('details.wb-turn')
      if(parent)parent.open=true
      const bounds=card.getBoundingClientRect()
      if(bounds.top<0||bounds.bottom>window.innerHeight)card.scrollIntoView({block:'start'})
      card.classList.add('wb-target')
      return
    }
    const turn=data.writeback.recent.find(r=>r.items.some(i=>i.id===reviewId))
    if(turn?.items.some(i=>i.id===reviewId&&i.inbox==='covered')){
      writebackPanel.open('all',reviewId)
      return
    }
    if(!turn||turn.closed)break
    if(!attempt)toast('这一轮还在收尾，正在等待复核内容…')
    await new Promise(done=>setTimeout(done,1500))
    if(dialog.open||group!=='diagnostics'||search.value)return
    await load()
  }
  if(group==='diagnostics')toast('此项已处理、已过期或仍在收尾，请查看当前待复核列表。')
})
