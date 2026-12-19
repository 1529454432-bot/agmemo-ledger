'use strict'
const $=s=>document.querySelector(s)
const filters=Array.from(document.querySelectorAll('[data-view]'))
const cards=$('#cards'),empty=$('#empty'),search=$('#search'),sort=$('#sort'),refresh=$('#refresh')
const hubRoute=/^#([a-f0-9]{64})(?::(?:(global)(?::([a-f0-9]{32}|auto|diagnosis(?:-[a-f0-9]{32})?|migration|queue))?|skills:([a-f0-9]{64}|access|add|codex-secondary|gemini-web-delegate|agy-delegate|multi-agent-orchestrator|guide_[a-z][a-z0-9-]{1,62})))?$/
const [,credential,globalView,globalId,skillVersion]=hubRoute.exec(location.hash)??[]
const token=credential||sessionStorage.getItem('am')
if(token)sessionStorage.setItem('am',token)
history.replaceState(null,'','/')
// A second manager launch in the same tab can be a fragment-only navigation.
// Keep the current session and process only a matching authenticated route.
window.addEventListener('hashchange',()=>{
  const [,key,,item]=hubRoute.exec(location.hash)??[]
  if(key===token&&item?.startsWith('diagnosis-'))location.reload()
})
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const states={ready:'可打开',offline:'目录离线',incomplete:'文件待检查'}
let rows=[],view='all',failed='',busy=false,masked=false,revision=''
const match=(p,v)=>v==='all'||(v==='ready'?p.status==='ready':p.status!=='ready')
function changeView(v){
  view=v
  draw()
}
function reset(){
  search.value=''
  changeView('all')
  search.focus()
}
function message(title,explanation,label,run){
  empty.hidden=false
  empty.querySelector('h2').textContent=title
  empty.querySelector('p').textContent=explanation
  const button=empty.querySelector('button')
  button.textContent=label
  button.onclick=run
}
function updated(ms){
  const time=new Date(ms)
  const format={month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}
  if(time.getFullYear()!==new Date().getFullYear())format.year='numeric'
  return '笔记更新于 '+time.toLocaleString('zh-CN',format)
}
function card(p){
  const item=$('#entry').content.firstElementChild.cloneNode(true)
  item.dataset.tone=p.tone
  item.querySelector('strong').textContent=p.label
  item.querySelector('.code').textContent=p.label===p.id?'':p.id
  item.querySelector('.badge').textContent=states[p.status]
  item.setAttribute('aria-label',p.label+' · '+(p.label===p.id?'':p.id+' · ')+states[p.status])
  if(p.status==='ready'){
    item.querySelector('.date').textContent=updated(p.updatedAt)
    item.onclick=()=>location.assign(p.route)
  }else{
    item.disabled=true
    item.querySelector('.action').remove()
    item.querySelector('.date').textContent=p.status==='offline'?'请连接项目目录后刷新。':'请检查项目的记忆文件后刷新。'
  }
  return item
}
function draw(){
  const q=search.value.trim().toLocaleLowerCase()
  for(const filter of filters){
    filter.setAttribute('aria-pressed',filter.dataset.view===view)
    filter.querySelector('span').textContent=rows.filter(p=>match(p,filter.dataset.view)).length
  }
  const list=rows.filter(p=>match(p,view)&&[p.id,p.label].some(s=>s.toLocaleLowerCase().includes(q)))
  list.sort((a,b)=>(sort.value==='time'?b.updatedAt-a.updatedAt:0)||collator.compare(a.label,b.label)||a.id.localeCompare(b.id))
  cards.replaceChildren(...list.map(card))
  empty.hidden=true
  if(failed)message('暂时无法加载项目',failed,'重新加载',load)
  else if(!rows.length)message('还没有登记项目','新项目接入后会自动显示。也可以将项目文件夹拖到 Open-AgentMemory.cmd 手动接入。','刷新列表',load)
  else if(!list.length){
    const noneOffline=!q&&view==='unavailable'
    message(noneOffline?'所有项目都可以打开':'没有匹配的项目',noneOffline?'没有待检查的项目。':'试试其他名称、项目 ID 或状态。','查看全部项目',reset)
  }
  $('#notice').textContent=failed?'项目列表加载失败':'显示 '+list.length+' 个项目'
}
async function load(background=false){
  if(busy)return
  busy=true
  const poll=background===true&&revision
  if(!poll){
    refresh.disabled=true
    cards.setAttribute('aria-busy','true')
  }
  let changed=true
  try{
    const headers={Authorization:'Bearer '+token}
    if(poll)headers['X-Registry-Revision']=revision
    const r=await fetch('/api/projects',{headers,cache:'no-store'})
    if(r.status===204){changed=false;return}
    if(!r.ok)throw Error(r.status===403?'请从桌面或终端重新打开记忆中心。':'请检查本机项目注册表后重试。')
    const data=await r.json()
    revision=r.headers.get('X-Registry-Revision')||''
    rows=data.projects.map((p,i)=>({...p,tone:i%4}))
    failed=''
  }catch(e){
    rows=[]
    failed=e instanceof TypeError?'连接已关闭，请重新打开记忆中心。':e.message
  }finally{
    busy=false
    refresh.disabled=skillPanel.busy||globalPanel.busy
    cards.removeAttribute('aria-busy')
    if(changed){
      const active=cards.contains(document.activeElement)?document.activeElement.getAttribute('aria-label'):null
      draw()
      if(active)Array.from(cards.children).find(b=>b.getAttribute('aria-label')===active)?.focus({preventScroll:true})
    }
  }
}
filters.forEach(b=>b.onclick=()=>changeView(b.dataset.view))
search.oninput=sort.onchange=draw
const skillPanel=createSkillPanel()
const globalPanel=createGlobalPanel()
function reload(){
  if(globalPanel.active)return globalPanel.load()
  if(skillPanel.active)return skillPanel.load()
  globalPanel.count()
  load()
}
refresh.onclick=reload
$('#mask').onclick=()=>{
  masked=!masked
  const b=$('#mask')
  b.setAttribute('aria-pressed',masked)
  b.title=masked?'显示项目名称和记忆':'隐藏项目名称和记忆'
  b.setAttribute('aria-label',b.title)
  document.body.classList.toggle('masked',masked)
  search.disabled=masked
  cards.inert=masked
  skillPanel.setMask()
  globalPanel.setMask()
  if(!masked)checkProjects()
}
document.addEventListener('keydown',e=>{
  const target=globalPanel.active?$('#global-search'):skillPanel.active?$('#skill-query'):search
  if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!masked&&!document.querySelector('dialog[open]')&&!e.target.matches('input,textarea,select')){
    e.preventDefault()
    target.focus()
  }
})
window.addEventListener('pageshow',e=>{if(e.persisted)reload()})
function checkProjects(){
  if(!globalPanel.active&&!skillPanel.active&&revision&&!failed&&!document.hidden&&!masked)load(true)
}
function checkVisible(){
  if(globalPanel.active)return
  if(!skillPanel.active)checkProjects()
  else if(!document.hidden&&!masked)skillPanel.checkUpdates()
}
document.addEventListener('visibilitychange',checkVisible)
window.addEventListener('focus',checkVisible)
setInterval(checkProjects,5000)
if(skillVersion)skillPanel.open(skillVersion)
else if(globalView)globalPanel.open(globalId)
else reload()
