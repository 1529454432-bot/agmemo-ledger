'use strict'
const $=id=>document.getElementById(id)
const key=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
const statusLine=$('status'),expired='确认已过期或已经处理，请返回对话查看操作状态。'
let timer,control=false

async function request(path,data){
  return fetch(path,{method:data?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:data?JSON.stringify(data):undefined})
}

async function openReview(){
  $('reopen').disabled=true
  statusLine.textContent='正在用本机默认浏览器打开确认页…'
  try{
    if(!/^[a-f0-9]{48}$/.test(key))throw Error()
    const res=await request('/api/open',{})
    if(res.status===410){statusLine.textContent=expired;return}
    if(!res.ok)throw Error()
    statusLine.textContent='请在默认浏览器中核对并确认。打开页面不会执行操作。'
  }catch{statusLine.textContent='无法打开确认页。请检查本机客户端是否仍在运行，或返回对话查看状态。'}
  $('reopen').hidden=false
  setTimeout(()=>{$('reopen').disabled=false},2600)
}

function finish(message){
  clearInterval(timer)
  $('review').hidden=true
  for(const name of ['question','project','skill'])$(name).textContent=''
  statusLine.textContent=message
}

async function decide(decision){
  if($('approve').disabled)return
  $('approve').disabled=$('decline').disabled=true
  clearInterval(timer)
  $('remaining').textContent='正在处理…'
  try{
    const res=await request('/api/decision',{decision})
    if(res.status===410||res.status===409)return finish(expired)
    if(!res.ok)throw Error()
    if(control)finish(decision==='approve'?'已确认本次操作。请返回对话查看结果。':'已取消，未执行操作。你可以关闭此页。')
    else finish(decision==='approve'?'已确认本次委派。请返回对话查看结果。':'已取消委派，未发送文字。你可以关闭此页。')
  }catch{finish('暂时无法确认处理结果。请返回对话查看状态，避免重复操作。')}
}

function describe(data){
  for(const name of ['project','skill'])$(name).textContent=data[name]
  control=data.action!==undefined
  if(!control){
    $('title').textContent='确认文字委派'
    $('question').textContent=data.question
    if(data.worker)$('warning').textContent+=' 本次将启动或复用专用浏览器。问题会使用独立对话，工作进程空闲一段时间后退出。'
    return
  }
  if(!['warmup','shutdown'].includes(data.action)||'question' in data)throw Error()
  const stop=data.action==='shutdown'
  $('title').textContent=stop?'关闭 Gemini 工作进程？':'预热 Gemini 网页？'
  $('recipient').textContent='操作对象'
  $('subject').textContent='本次操作的影响'
  $('question').textContent=stop?
    '请求关闭当前稳定版的共享工作进程，释放专用浏览器。其他获授权项目下次委派时也需要重新启动。':
    '启动或复用当前稳定版的共享工作进程，使用专用浏览器访问 Gemini 并预加载空白对话页。'
  $('warning').textContent=stop?
    '有委派会话仍在使用时会拒绝关闭。不会强制停止、发送问题或删除登录资料。':
    '预热会联网，可能使用已登录的账号。不会发送问题、文件、对话或项目记忆。预热完成前，浏览器可能仍在加载。'
  $('decline').textContent='取消'
  $('approve').textContent=stop?'确认关闭':'确认预热'
  $('approve').classList.toggle('stop',stop)
}

async function review(){
  try{
    if(!/^[a-f0-9]{64}$/.test(key))throw Error()
    const res=await request('/api/state')
    if(!res.ok)throw Error()
    const data=await res.json()
    describe(data)
    $('approve').onclick=()=>decide('approve')
    $('decline').onclick=()=>decide('decline')
    statusLine.textContent=''
    $('review').hidden=false
    const tick=()=>{
      const left=Math.ceil((data.expiresAt-Date.now())/1000)
      if(left<=0)return finish(expired)
      $('remaining').textContent='剩余 '+Math.floor(left/60)+' 分 '+String(left%60).padStart(2,'0')+' 秒'
    }
    timer=setInterval(tick,1000)
    tick()
  }catch{finish('无法读取待确认内容。请从对话中的入口重新打开，或查看操作状态。')}
}

if(location.pathname==='/skill-review'){
  $('reopen').onclick=openReview
  openReview()
}else{
  window.addEventListener('pagehide',()=>finish('请从对话中的入口重新打开。'))
  review()
}
