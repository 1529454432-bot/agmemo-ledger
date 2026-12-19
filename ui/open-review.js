'use strict'
const message=document.querySelector('[role=status]'),retry=document.querySelector('button')
const [key,id]=location.hash.slice(1).split(':')
const migration=location.pathname==='/migration'
const access=location.pathname==='/skill-access'
const skills=access||location.pathname==='/skill-update',queue=location.pathname==='/queue'
const globalView=location.pathname==='/global'||migration||skills||queue
const view=skills?'skills':queue?'queue':globalView?'global':location.pathname==='/diagnostics'?'diagnostics':location.pathname==='/preferences'?'preferences':'review'
history.replaceState(null,'',location.pathname)
const target=access?'技能开放范围与项目排除':skills?'全局技能更新':queue?'共享记忆评估队列':migration?'项目分类和历史记忆迁移':globalView?'共享记忆中心':view==='diagnostics'?'写回诊断':view==='preferences'?'个人偏好':'待复核记忆'
document.title='打开'+target+' · AgentMemory'
document.querySelector('h1').textContent=target
document.querySelector('p:last-child').textContent=skills?'此入口仅可用一次，30 分钟内有效。过期后请前往记忆中心的全局技能库。':globalView?
  '入口仅可使用一次，30 分钟内有效。失效后请从记忆中心首页进入「共享记忆中心」。':
  '入口失效时，请在记忆中心选择项目，进入「写回诊断 → '+(view==='diagnostics'?'近期回执':view==='preferences'?'个人偏好':'待复核')+'」。'
async function openReview(){
  if(retry.disabled)return
  retry.disabled=true
  message.textContent='正在用本机默认浏览器打开'+target+'…'
  try{
    if(!/^[a-f0-9]{48}$/.test(key)||(globalView?id!==undefined:id===undefined))throw Error()
    const res=await fetch('/api/open',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(globalView?{view}:{id,view})})
    if(globalView&&res.status===429){
      message.textContent='刚刚打开过页面，请稍候再试。'
      setTimeout(()=>{retry.disabled=false},2600)
      return
    }
    if(globalView&&[403,404,410].includes(res.status)){
      message.textContent=skills?'入口已失效或版本有变化，请从全局技能库重新核对。':'入口已失效，或来源与处理状态已变化。请重新获取入口。'
      retry.hidden=true
      return
    }
    if(!res.ok)throw Error()
    message.textContent='已通知默认浏览器打开'+target+'。你可以关闭此标签页。'
  }catch{message.textContent='暂时无法打开。请检查本机客户端是否仍在运行。'}
  if(globalView){retry.hidden=true;return}
  retry.hidden=false
  setTimeout(()=>{retry.disabled=false},2600)
}
retry.onclick=openReview
if(view==='preferences')addEventListener('hashchange',()=>{
  if(/^#[a-f0-9]{48}:/.test(location.hash))location.reload()
})
if(location.pathname==='/pair'){
  pairedPage({key,message})
}else if(skills||queue){
  // Opening a second link in the same browser tab can be a fragment-only
  // navigation. Read its new key in a fresh page, never reuse the prior one.
  addEventListener('hashchange',()=>{if(/^#[a-f0-9]{48}$/.test(location.hash))location.reload()})
  message.textContent='将在系统浏览器中打开'+target+'。仅打开不会修改授权或发送内容。'
  retry.textContent='打开'+target
  retry.hidden=false
}else if(globalView){
  message.textContent='在本机默认浏览器中查看审核内容或拦截原因。打开页面不会收录记忆或授予项目权限。'
  retry.textContent='打开共享记忆中心'
  retry.hidden=false
  if(migration){
    retry.textContent='打开分类和迁移确认页'
    message.textContent='请核对分类、历史记忆和授权范围。打开页面不会应用更改。'
  }
  if(typeof browserQueue==='function'){
    addEventListener('hashchange',()=>{if(/^#[a-f0-9]{48}$/.test(location.hash))location.reload()})
    browserQueue({key,message,retry,openReview,migration})
  }
}else openReview()
