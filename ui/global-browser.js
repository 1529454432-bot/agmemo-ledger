'use strict'
async function reviewCall(op,token,input={}){
  const res=await fetch('/api/inline/'+op,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(input)})
  const result=await res.json()
  if(res.ok)return result
  const error=Error(result.remaining?'配对码不正确，还可以核对 '+result.remaining+' 次。':
    res.status===429?'刚刚打开过入口，请稍候再试。':
    res.status===409?'该条目或审核范围已经变化，请刷新列表再核对。':
    res.status===410?'入口已失效，或来源与处理状态已变化。请重新获取入口。':
    [403,404].includes(res.status)?'入口或本次配对已失效，请重新获取入口。':'操作未完成，请重新打开。')
  error.status=res.status
  throw error
}
async function pairedPage({key,message}){
  const $=s=>document.querySelector(s),display=$('#display')
  const title='验证当前浏览器'
  $('h1').textContent=document.title=title
  message.textContent='正在核对本机请求…'
  const help=$('main>p:last-child')
  help.textContent='非本人发起请直接关闭。不要把配对码发到对话中。'
  $('form').hidden=true
  try{
    const {tag,code,expires,migration}=await reviewCall('code',key)
    $('h2').textContent='请核对请求编号 '+tag
    if(migration)$('h1').textContent=document.title='验证分类和历史记忆迁移'
    message.textContent=migration?'本次配对允许你在当前页查看项目分类、预览并确认历史记忆迁移。确认后可能改变项目共享范围。请核对请求编号，再将六位码输入发起迁移的页面。':'仅在你发起的审核页输入下方六位码。配对后的浏览器可在本次服务中审核推荐、忽略或撤回自动收录的内容。'
    $('#pair-intro').textContent='配对码有效期 3 分钟，只能使用一次。'
    display.textContent=code
    $('#pairing').hidden=display.hidden=false
    setTimeout(()=>{display.textContent='';$('#pair-intro').textContent='配对码已过期。'},Math.max(0,expires-Date.now()))
  }catch{message.textContent='配对请求已失效，请返回原页面重新操作。'}
}

function browserQueue({key,message,retry,openReview,migration}){
  const $=s=>document.querySelector(s)
  const choices=$('#launch-choices'),here=$('#current'),remember=$('#preference input'),queue=$('#queue')
  const pairing=$('#pairing'),pin=$('#pin'),footer=$('footer'),help=$('main>p:last-child')
  const undo=$('#undo'),dialog=$('dialog'),content=$('#content'),back=$('#back'),next=$('#next')
  const modeNames={all:'所有项目',selected:'指定项目',none:'暂不共享'}
  const kinds={skill:'技能用法',experience:'经验',standard:'规范',preference:'偏好'}
  const preference=migration?'am_migration_mode':'am_review_mode'
  const trust='am_review_pair'
  let session='',challenge='',pass='',data,index=0,busy=false,mode=''
  const tell=(text,error=false)=>{message.dataset.error=String(error);message.textContent=text}
  const heading=text=>{document.title=$('h1').textContent=text}
  // Only a non-sensitive display preference is shared between launcher ports.
  // The pairing handle stays on this exact origin, expires with its launcher
  // and cannot open a queue without another independently issued chat link.
  try{
    mode=document.cookie.split('; ').find(s=>s.startsWith(preference+'='))?.split('=')[1]??''
    if(!migration)pass=localStorage.getItem(trust)??''
    if(!/^[0-9a-f]{64}$/.test(pass))pass=''
  }catch{}
  function savePreference(value){
    try{document.cookie=preference+'='+value+'; Path='+location.pathname+'; Max-Age='+(remember.checked?31536000:0)+'; SameSite=Strict'}catch{}
  }
  async function run(task){
    if(busy)return
    busy=true
    $('main').setAttribute('aria-busy','true')
    $('main').inert=true
    try{await task()}catch(e){
      if(!migration&&[403,404,410].includes(e.status)){
        content.replaceChildren()
        choices.hidden=$('#preference').hidden=queue.hidden=pairing.hidden=footer.hidden=true
        help.textContent='此页已停止显示旧结果。请从共享记忆中心核对最新状态。'
      }
      tell(e instanceof TypeError?'连接失败，请确认本机服务仍在运行。操作结果未知时请先刷新。':e.message,true)
    }finally{
      $('main').inert=false
      $('main').removeAttribute('aria-busy')
      busy=false
      if(!pairing.hidden)pin.focus()
    }
  }
  function node(type,text,style){
    const el=document.createElement(type)
    el.textContent=text
    if(style)el.className=style
    return el
  }
  function audience(x){
    const a=x.audience
    const label=a.mode==='category'?a.category+'类项目':modeNames[a.mode]||'暂不共享'
    return '使用范围 · '+label+'　当前 '+a.count+' 个项目'+(['category','all'].includes(a.mode)?'，含今后符合条件的项目':'')
  }
  function decide(action,item){
    const title={approve:'确认收录',ignore:'确认忽略',cancel:'确认取消收录',undo:'撤销上一步'}[action]
    const text={approve:'收录后启用页面列出的使用范围。',ignore:'移至已忽略，可在记忆中心恢复。',
      cancel:'撤回后所有项目停止召回，已进入对话的内容无法撤回。',undo:'恢复至审核前的状态，已进入对话的内容无法撤回。'}[action]
    $('#decision').textContent=title
    $('#effect').textContent=item?[item.title,item.summary,audience(item),text].join('\n\n'):text
    $('#confirm').textContent=title
    const input={action,id:item?.id??data.undo,revision:data.revision}
    $('#confirm').onclick=()=>{
      dialog.close()
      run(async()=>{
        const updated=await reviewCall('decide',session,input)
        data=updated.data
        if(action==='undo'){
          const restored=data.items.findIndex(x=>x.id===input.id)
          if(restored>=0)index=restored
        }
        render()
        tell({approve:'已收录。',ignore:'已忽略。',cancel:'已取消收录。',undo:'已撤销上一步。'}[action]+(data.items.length?' 请继续核对。':''))
      })
    }
    dialog.showModal()
    $('#cancel').focus()
  }
  function render(){
    const diagnostics=data.view==='diagnosis'
    heading(diagnostics?'全局记忆拦截原因':data.view==='auto'?'查看或取消自动收录':'审核共享记忆')
    content.replaceChildren()
    undo.hidden=!data.undo
    $('nav').hidden=true
    if(diagnostics){
      $('#progress').textContent=data.focused?'来自这次对话 · 未共享':'安全检查 · 共 '+data.issues.reduce((n,i)=>n+i.count,0)+' 项拦截'
      for(const issue of data.issues){
        const card=node('article','')
        if(data.focused)card.setAttribute('aria-current','true')
        card.append(node('h2',data.focused?issue.code:issue.code+' · '+issue.count+' 项'),node('p',issue.reason))
        content.append(card)
      }
      return
    }
    const total=data.items.length
    index=Math.max(0,Math.min(index,total-1))
    $('#progress').textContent=total?'第 '+(index+1)+' / '+total+' 条':'当前列表已处理完毕'
    if(!total)return
    back.disabled=index===0
    next.disabled=index===total-1
    $('nav').hidden=total<2
    const x=data.items[index],card=node('article','')
    card.append(node('p',[kinds[x.kind],Number.isFinite(x.score)?x.score+' 分':'',x.automatic?'已自动收录':'待审核'].filter(Boolean).join(' · '),'muted'),
      node('h2',x.title),node('p',x.summary))
    if(x.reason)card.append(node('p',x.reason,'muted'))
    if(x.scope&&!x.summary.includes(x.scope))card.append(node('p','适用条件 · '+x.scope,'muted'))
    const scope=node('div',audience(x),'scope')
    if(!x.automatic)scope.append(node('small','此页只能按推荐范围收录。编辑或调整授权请进入完整管理页。'))
    card.append(scope)
    const actions=node('div','','actions')
    function button(text,action,primary){
      const button=node('button',text,primary?'primary':'')
      button.onclick=()=>decide(action,x)
      actions.append(button)
    }
    if(x.automatic)button('取消收录','cancel')
    else{
      if(x.needsAdmin)card.append(node('p','存在相近记忆，请在完整管理页核对后处理。'))
      else button('按推荐范围收录','approve',true)
      button('忽略','ignore')
    }
    card.append(actions)
    content.append(card)
  }
  let planner
  function showPlan(state){
    const button=$('#resume-plan')
    heading('项目分类和历史记忆迁移')
    tell('已通过本次独立配对。请核对分类，预览授权变化后再确认。')
    help.textContent='仅此批次有效。修改其他设置或撤回迁移，请在完整管理页操作。'
    planner=createMigration({
      button,root:$('#inline-plan'),guard:fn=>fn(),
      request:change=>reviewCall('migration',session,change),
      render:next=>{
        planner.update(next)
        const pending=next.migration.phase==='pending'
        button.hidden=!pending
        tell(pending?'已保存项目分类，历史记忆尚未迁移。':'已按预览更新项目分类和历史记忆。')
      }
    })
    planner.update(state,{open:true})
  }
  function entered(result){
    choices.hidden=$('#preference').hidden=true
    footer.hidden=false
    if(result.challenge){
      pairing.hidden=false
      challenge=result.challenge
      heading(migration?'验证分类和历史记忆迁移':'配对当前浏览器')
      tell('请打开系统浏览器中的配对窗口。核对两个页面的编号一致后，输入六位配对码。')
      $('h2').textContent='请求编号 '+result.tag
      $('#pair-intro').textContent=migration?'此配对仅用于本批分类和历史迁移，不能使用已配对的普通审核授权。配对码将在 3 分钟后失效。':'仅可由你本人输入，配对码将在 3 分钟后失效。'
      help.textContent='未见配对窗口时，可改用默认浏览器直接管理。'
      return
    }
    if(result.pair){
      pass=result.pair
      try{localStorage.setItem(trust,pass)}catch{}
    }
    pairing.hidden=true
    queue.hidden=migration
    $('#close').hidden=false
    session=result.session
    challenge=''
    data=result.data
    if(migration)return showPlan(data)
    help.textContent=data.focused?'此页只显示拦截原因。可在完整管理页查看来源位置。':'当前页仅用于本次审核列表。项目分类与历史迁移需要单独的审核入口。'
    tell(data.view==='diagnosis'?'本次检查未共享相关内容，无需重复提交。':'当前浏览器已配对。你可以在此逐条核对。')
    render()
  }
  here.hidden=$('#preference').hidden=false
  remember.checked=['current','system'].includes(mode)
  const primary=mode==='system'?retry:here
  primary.className='primary'
  retry.textContent='在默认浏览器打开'
  if(migration)here.textContent='在当前页确认分类与迁移'
  tell(migration?'可在当前页预览项目类别和历史授权变化。该操作需单独核对本机配对码，打开页面不会修改任何内容。':'当前页可查看拦截原因、逐条审核或取消收录。首次使用需从系统浏览器核对本机配对码，配对最长有效 30 分钟。')
  retry.onclick=()=>run(async()=>{
    savePreference('system')
    await openReview()
    if(retry.hidden)choices.hidden=$('#preference').hidden=true
  })
  here.onclick=()=>run(async()=>{
    savePreference('current')
    tell('正在连接本机服务…')
    entered(await reviewCall('start',key,{view:migration?'migration':'global',pair:pass}))
  })
  $('form').onsubmit=event=>{
    event.preventDefault()
    const code=pin.value
    pin.value=''
    run(async()=>entered(await reviewCall('pair',challenge,{code})))
  }
  $('#external').onclick=()=>run(async()=>{
    await reviewCall('external',session||challenge)
    planner?.close(true)
    $('#resume-plan').hidden=queue.hidden=pairing.hidden=footer.hidden=true
    content.replaceChildren()
    heading('完整管理页')
    tell('已在系统浏览器中打开管理页面。')
    help.textContent='可以关闭此标签页。'
  })
  $('#close').onclick=()=>run(async()=>{
    await reviewCall('close',session,migration?{}:{pair:pass})
    if(!migration)try{localStorage.removeItem(trust)}catch{}
    content.replaceChildren()
    planner?.close(true)
    $('#resume-plan').hidden=queue.hidden=footer.hidden=true
    heading('已结束配对')
    tell('下次选择当前浏览器时，需要重新配对。')
    help.textContent='可以关闭此标签页。'
  })
  back.onclick=()=>{index--;render();tell('请核对记忆和使用范围。')}
  next.onclick=()=>{index++;render();tell('请核对记忆和使用范围。')}
  undo.onclick=()=>decide('undo')
  $('#cancel').onclick=()=>dialog.close()
  $('#refresh').onclick=()=>run(async()=>{
    const id=data.items?.[index]?.id
    data=(await reviewCall('read',session)).data
    index=data.items?.findIndex(x=>x.id===id)??0
    render()
    tell(data.view==='diagnosis'?'已刷新拦截原因。':'已刷新本次审核列表。')
  })
}
