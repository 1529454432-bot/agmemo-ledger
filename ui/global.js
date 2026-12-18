'use strict'
function createGlobalPanel(){
  const panel=$('#global'),work=$('#global-work'),status=$('#global-notice'),countLabel=$('#global-count')
  const enter=$('#open-global'),back=$('#close-global'),home=$('#project-home')
  const tabs=Array.from(panel.querySelectorAll('[data-global-view]'))
  const query=$('#global-search'),filter=$('#global-filter'),list=$('#global-list'),choose=$('#global-choose')
  const title=$('#global-title'),summary=$('#global-summary'),kind=$('#global-kind'),projects=$('#global-projects')
  const toggle=$('#global-toggle'),ignore=$('#global-ignore'),save=$('#global-save'),versions=$('#global-history')
  const dialog=$('#global-confirm'),apply=$('#global-apply'),preview=$('#global-preview')
  const outcome=$('#global-outcome'),source=$('#global-source'),code=$('#global-code'),report=$('#global-report')
  const autoView=$('#global-auto-view'),auto=$('#global-auto'),client=$('#global-client'),merge=$('#global-merge')
  const diagnose=$('#global-diagnose'),settings=$('#global-settings')
  const mode=$('#global-mode'),projectClass=$('#global-category'),classFilter=$('#global-class-filter')
  const policyButtons=Array.from(panel.querySelectorAll('[data-policy-filter]'))
  const undoPanel=$('#global-undo-panel'),undoButton=$('#global-undo')
  const migration=typeof createMigration==='function'&&createMigration({
    root:$('#global-migration-panel'),button:$('#global-migration'),request,render,guard
  })
  const results={waiting:'等待 AI',blocked:'未通过检查',auto:'自动收录',review:'待审核',reserve:'备选',low:'不推荐',skill:'建议更新技能',
    duplicate:'疑似重复',approved:'已审核收录',ignored:'已忽略',excluded:'已排除'}
  const kinds={experience:'经验',standard:'规范',preference:'个人偏好',skill:'技能用法'}
  const policies={all:'全局记忆',category:'同类共享',selected:'指定项目',none:'暂停共享'}
  const categories={
    pending:['暂无待审核记忆','展开「逐条诊断」可查看各条记忆的评估结果和原因。'],
    reserve:['暂无备选记忆','50–69 分的记忆可在这里核对后单独收录。'],
    entries:['还没有收录记忆','在「待审核」中核对内容，选择可以使用它的项目后确认收录。'],
    ignored:['没有忽略的候选','忽略后，候选可以在这里恢复，项目原文不会改变。']
  }
  for(const [id,text] of Object.entries(kinds)){
    filter.add(new Option(text,id))
    kind.add(new Option(text,id))
  }
  let data,selected,tab='pending',pending=false,serial=0,onlyAuto=false,policyFilter='',undo,readAt
  let exclusions=new Set(),manual=new Set(),via
  const element=(tag,text)=>{
    const node=document.createElement(tag)
    node.textContent=text
    return node
  }
  const queue=element('button','评估队列'),queuePanel=element('section',''),skillHint=element('div','')
  queue.id='global-queue'
  queuePanel.id='global-queue-panel'
  queuePanel.setAttribute('aria-labelledby','global-queue-heading')
  queue.setAttribute('aria-controls',queuePanel.id)
  diagnose.before(queue)
  $('#global-diagnostics').before(queuePanel)
  expand(queue,false)
  $('#global-scope').after(skillHint)
  function announce(text='',warn=false){
    status.textContent=text
    status.classList.toggle('warning',warn)
  }
  function setMask(){
    $('#global-mask').hidden=!masked
    if(masked&&dialog.open)dialog.close()
    if(masked&&migration)migration.close()
    work.inert=pending||masked
    enter.disabled=masked
  }
  function updateCount(result){
    const n=result.candidates.filter(c=>category(c)==='pending').length
    const count=result.entries.filter(c=>c.auto).length
    const waiting=result.queues?.reduce((total,q)=>total+q.waiting,0)
    countLabel.hidden=false
    countLabel.textContent=n+' 待审'+(waiting?' · '+waiting+' 待评估':'')+(count?' · '+count+' 已自动收录':'')
  }
  async function request(change){
    const headers={Authorization:'Bearer '+token}
    if(change)headers['Content-Type']='application/json'
    const res=await fetch('/api/global',{method:change?'POST':'GET',cache:'no-store',headers,body:change?JSON.stringify(change):undefined})
    if(res.status===403)throw Error('授权已失效，请重新打开记忆中心。')
    if(!res.ok){
      if(change){
        const {error}=await res.json().catch(()=>({}))
        const reason=typeof error==='string'&&error.length<=120?error:'请核对依据、正文和项目权限。'
        return {rejected:true,reason}
      }
      throw Error('暂时无法评估共享记忆，请检查本机配置后刷新。')
    }
    const state=await res.json()
    if(change?.action==='previewAssessment'){
      if(state.revision!==change.revision||!/^[a-f0-9]{64}$/.test(state.proof)||
        !Array.isArray(state.items)||!state.items.length||state.items.length>8)throw Error('无法核对待发送内容，请刷新后重试。')
      return state
    }
    if(!Array.isArray(state.candidates)||!Array.isArray(state.entries)||!Array.isArray(state.projects)||!state.revision)
      throw Error('无法核对记忆库，请刷新后重试。')
    return state
  }
  // Only the count survives on the hub home page. Directory polling must
  // never fetch or retain a second copy of a review in progress.
  async function count(){
    if(!panel.hidden||masked||pending)return
    const check=++serial
    try{
      const state=await request()
      if(check===serial)updateCount(state)
    }catch{if(check===serial)countLabel.hidden=true}
  }
  function show(active){
    home.hidden=active
    panel.hidden=!active
    refresh.title=active?'增量评估共享记忆':'刷新项目'
    refresh.setAttribute('aria-label',refresh.title)
    document.title=(active?'共享记忆中心':'记忆中心')+' · AgentMemory'
    const target=active?back:enter
    target.focus({preventScroll:true})
    window.scrollTo(0,0)
  }
  function open(id){
    if(masked||pending)return
    show(true)
    tab='pending'
    clearFilters()
    load(undefined,id)
  }
  enter.onclick=()=>open()
  function leave(){
    show(false)
    via=undefined
    work.hidden=true
    data=selected=null
    if(migration)migration.close(true)
    clearUndo()
    exclusions.clear()
    manual.clear()
    list.replaceChildren()
    report.replaceChildren()
    queuePanel.replaceChildren()
    skillHint.replaceChildren()
    $('#global-reevaluate').onclick=null
    for(const node of [source,outcome,code,$('#global-dimensions'),...panel.querySelectorAll('#global-comparison p,#global-similar p,#global-similar strong,#global-rating>*')])node.replaceChildren()
    for(const button of [diagnose,settings,queue])expand(button,false)
    projects.replaceChildren()
    versions.querySelector('ol').replaceChildren()
    title.value=summary.value=query.value=''
    $('#global-origin').textContent=$('#global-reason').textContent=$('#global-scope').textContent=''
  }
  back.onclick=()=>guard(()=>{leave();reload()})
  function category(item){
    return item.ignored||item.status==='ignored'?'ignored':item.status==='reserve'?'reserve':'pending'
  }
  function items(view){
    return view==='entries'?data.entries:data.candidates.filter(item=>category(item)===view)
  }
  function groupOf(id){
    return Object.keys(categories).find(key=>items(key).some(item=>item.id===id))
  }
  function expand(button,open){
    button.setAttribute('aria-expanded',open)
    $('#'+button.getAttribute('aria-controls')).hidden=!open
  }
  for(const button of [diagnose,settings,queue])button.onclick=()=>{
    const opening=button.getAttribute('aria-expanded')!=='true'
    expand(button,opening)
    if(opening&&button===diagnose){expand(queue,false);drawReport()}
    if(opening&&button===queue){expand(diagnose,false);drawQueue()}
  }
  function options(select,label,counts,names){
    const before=select.value
    select.replaceChildren(new Option(label,''))
    for(const [value,count] of counts)select.add(new Option((names[value]||value)+' · '+count,value))
    select.value=counts.has(before)?before:''
  }
  function drawAssessment(){
    const assessment=data.assessment
    $('#global-assessment').hidden=!assessment
    if(!assessment)return
    const {rows,settings,feedback}=assessment,totals=new Map(),sources=new Map(),names=Object.create(null)
    const add=(map,key)=>map.set(key,(map.get(key)||0)+1)
    for(const row of rows){
      add(totals,row.status)
      add(sources,row.source.id)
      names[row.source.id]=titled(row.source)
    }
    options(outcome,'全部结果',totals,results)
    options(source,'全部项目',sources,names)
    $('#global-stats').textContent='已评估 '+assessment.evaluated+'  ·  等待 AI '+(totals.get('waiting')||0)+
      '  ·  未通过检查 '+(totals.get('blocked')||0)+'  ·  不推荐 '+(totals.get('low')||0)+
      (totals.has('skill')?'  ·  建议更新技能 '+totals.get('skill'):'')
    client.checked=settings.client
    auto.checked=settings.auto
    queue.hidden=!Array.isArray(data.queues)
    if(queue.hidden)expand(queue,false)
    if(!queuePanel.hidden)drawQueue()
    $('#global-rescan').disabled=!client.checked
    $('#global-rescan').title=client.checked?'将符合条件的来源记忆排入客户端评估队列':'请先在评估设置中启用客户端 AI'
    $('#global-feedback').textContent='审核反馈 · 通过 '+feedback.accepted+' · 忽略 '+feedback.ignored+' · 取消 '+feedback.cancelled+' · 合并 '+feedback.merged
    const count=data.entries.filter(item=>item.auto).length
    $('#global-auto-notice').hidden=!count
    $('#global-auto-notice span').textContent='已自动收录 '+count+' 条记忆。你可以逐条核对使用范围或取消收录。'
    report.replaceChildren()
    if(diagnose.getAttribute('aria-expanded')==='true')drawReport()
  }
  const queueStates={idle:'暂无待评估',running:'正在评估',ready:'等待领取',priority:'已请求优先补评',
    paused:'已暂停',budget:'今日额度不足',disabled:'评估已关闭',unavailable:'暂不可用'}
  const format=n=>n.toLocaleString('zh-CN')
  const queueTime=ms=>new Date(ms).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'})
  function waitTime(ms){
    if(!Number.isFinite(ms))return '等待时间未知'
    const minutes=Math.max(0,Math.floor((Date.now()-ms)/60000))
    const age=minutes>=1440?Math.floor(minutes/1440)+' 天':minutes>=60?Math.floor(minutes/60)+' 小时':minutes+' 分钟'
    return '最长等待'+(minutes?'约 '+age:'不足 1 分钟')+' · 从 '+queueTime(ms)+' 估算'
  }
  function queueCount(q,name,key,label){
    const n=q[key]
    if(!n)return element('span',label+' 0')
    const button=element('button',label+' '+n)
    button.setAttribute('aria-label','查看「'+name+'」的'+label+'记忆，共 '+n+' 条')
    button.onclick=()=>{
      expand(queue,false)
      expand(diagnose,true)
      source.value=q.project
      outcome.value=key
      code.value=''
      drawReport()
      outcome.focus()
    }
    return button
  }
  function usage(label,used,limit){
    const line=element('span',label+' '+format(used)+' / '+format(limit))
    const meter=element('meter','')
    meter.max=limit
    meter.value=used
    meter.setAttribute('aria-label',label)
    meter.setAttribute('aria-valuetext',format(used)+' / '+format(limit))
    line.append(meter)
    return line
  }
  function queueRow(q,index){
    const name=titled(data.projects.find(p=>p.id===q.project)??{id:q.project})
    const row=element('li',''),info=element('div',''),status=element('div',''),actions=element('div','')
    row.dataset.queueProject=q.project
    row.dataset.state=q.state
    const heading=element('h3',name),counts=element('div','')
    if(via===q.project){
      row.setAttribute('aria-current','true')
      heading.append(element('span','来自此对话'))
    }
    heading.tabIndex=-1
    counts.className='queue-counts'
    counts.append(queueCount(q,name,'waiting','待评估'),queueCount(q,name,'blocked','未通过检查'))
    info.append(heading,counts)
    if(q.waiting)info.append(element('small',waitTime(q.oldest)))
    status.id='queue-status-'+index
    status.className='queue-status'
    heading.setAttribute('aria-describedby',status.id)
    status.append(element('strong',queueStates[q.state]||'状态待核对'))
    if(q.reason&&q.reason!==queueStates[q.state])status.append(element('p',q.reason))
    if(q.next)status.append(element('p',q.next))
    if(q.state==='running'&&q.expires)status.append(element('small','本批领取有效至 '+queueTime(q.expires)))
    const {budget}=q
    if(budget&&q.state!=='unavailable'){
      const limits=element('div','')
      limits.className='queue-usage'
      limits.append(usage('今日批次',budget.calls,budget.dailyCalls),usage('估算 Token',budget.tokens,budget.dailyTokens))
      actions.append(limits)
    }
    const tools=element('div',''),request=element('button',q.requested?'已请求优先补评':'优先补评')
    tools.className='global-tools'
    if(q.runner===true&&q.waiting&&client.checked&&['ready','priority'].includes(q.state)){
      const run=element('button','立即评估')
      run.className='queue-now'
      run.setAttribute('aria-label','立即评估 · '+name)
      run.setAttribute('aria-haspopup','dialog')
      run.onclick=()=>guard(()=>previewBatch(q.project,name))
      tools.append(run)
    }
    request.className='queue-request'
    request.setAttribute('aria-label',request.textContent+' · '+name)
    request.setAttribute('aria-describedby',status.id+' global-queue-help')
    request.disabled=q.state!=='ready'||!q.waiting||q.requested||!client.checked
    request.onclick=()=>guard(()=>load({action:'requestAssessment',project:q.project,revision:data.revision},selected?.id))
    tools.append(request)
    if(budget&&q.state!=='unavailable'){
      const adjust=element('button','调整每日上限')
      adjust.setAttribute('aria-label','调整每日上限 · '+name)
      adjust.setAttribute('aria-haspopup','dialog')
      adjust.onclick=()=>guard(()=>editBudget(q,name))
      tools.append(adjust)
    }
    actions.append(tools)
    row.append(info,status,actions)
    return row
  }
  function drawQueue(){
    const rows=data.queues.slice().sort((a,b)=>Number(b.project===via)-Number(a.project===via)||Number(!!b.waiting)-Number(!!a.waiting))
    const active=rows.filter(q=>q.waiting)
    const total=active.reduce((sum,q)=>sum+q.waiting,0)
    const heading=element('h2','共享记忆评估队列')
    heading.id='global-queue-heading'
    const summary=element('strong',total?active.length+' 个来源项目 · '+total+' 条待评估':
      !rows.length?'暂无来源项目':rows.every(q=>q.state==='unavailable')?'来源项目暂不可用':'可用项目暂无待评估记忆')
    const head=element('div',''),help=element('p',''),tools=element('div',''),reload=element('button','刷新队列')
    head.className='global-head'
    tools.className='global-tools'
    reload.id='global-queue-refresh'
    reload.onclick=()=>guard(async()=>{
      await load(undefined,selected?.id)
      if(!masked&&!work.hidden)$('#global-queue-refresh')?.focus({preventScroll:true})
    })
    tools.append(summary,element('small','读取于 '+readAt.toLocaleTimeString('zh-CN',{hour12:false})),reload)
    head.append(heading,tools)
    help.id='global-queue-help'
    help.textContent=!rows.length?'接入项目后，可在这里查看正式记忆的评估进度。':
      '各项目的评估额度独立计算，与项目整理分开。点数量可查看逐条诊断。'
    if(total)help.append('刚保存的记忆可在当轮评估。「优先补评」会在来源项目的下一轮合格任务中提醒客户端。'+
      (active.some(q=>q.runner&&['ready','priority'].includes(q.state))?'「立即评估」会先请你确认，再交给本机 Codex。':''))
    const list=element('ul','')
    list.append(...rows.map(queueRow))
    queuePanel.replaceChildren(head,help)
    if(data.runResult)queuePanel.append(runReport(data.runResult))
    queuePanel.append(list)
  }
  function runReport(result){
    const box=element('section',''),list=element('ol','')
    box.id='global-run-result'
    const complete=result.status==='completed',items=result.items??[]
    const heading=element('h3',complete?'本次评估完成 · '+items.length+' 项结果':'本次评估未完成')
    heading.tabIndex=-1
    box.classList.toggle('warning',!complete)
    box.append(heading,element('p',result.message))
    for(const item of items){
      const row=element('li',''),text=element('div','')
      text.append(element('strong',[results[item.status]||item.status,scoreText(item),item.title].filter(Boolean).join(' · ')),
        element('p',[item.reason,item.code].filter(Boolean).join(' · ')))
      const hint=skillAdvice(item,data.assessment.rows.find(row=>row.id===item.id))
      if(hint)text.append(hint)
      row.append(text)
      const group=groupOf(item.id)
      if(group){
        const jump=element('button',group==='entries'?'查看收录':group==='pending'?'去审核':'查看记忆')
        jump.onclick=()=>guard(()=>focusItem(item.id))
        row.append(jump)
      }
      list.append(row)
    }
    if(items.length)box.append(list)
    return box
  }
  async function previewBatch(project,name){
    const revision=data.revision,id=selected?.id
    pending=back.disabled=refresh.disabled=work.inert=true
    work.setAttribute('aria-busy','true')
    announce('正在本机准备发送预览…')
    try{
      const plan=await request({action:'previewAssessment',revision,project})
      if(masked||panel.hidden)return
      if(plan.rejected)return announce('未发送。'+plan.reason,true)
      const box=$('#global-before'),list=element('ol','')
      list.id='global-send-list'
      for(const item of plan.items){
        const row=element('li','')
        row.append(element('strong',item.title))
        for(const fact of item.facts)row.append(element('p',fact.text))
        for(const limit of item.limits)row.append(element('p','适用限制 · '+limit))
        if(item.skillAdvice)row.append(element('p','相关技能 · '+item.skillAdvice.name+' · '+item.skillAdvice.reason))
        list.append(row)
      }
      const details=element('details','')
      details.append(element('summary','查看完整评分说明和发送字段'),element('pre',plan.instructions+'\n'+JSON.stringify({items:plan.items},null,2)))
      box.replaceChildren(element('strong',name+' · '+categoryName(plan.category)+' · 预计占用 '+format(plan.amount)+' Token'),list,details)
      preview.hidden=true
      box.hidden=false
      announce('')
      ask('发送这 '+plan.items.length+' 条记忆给 Codex 评估？',
        '本机已登录的 Codex 会向其模型服务发送以下标题、分类、结论、适用限制、相关技能提示和匿名编号，另附评分说明。'+
        (auto.checked?'通过检查的 85–100 分记忆可按范围自动共享。':'高分记忆也需人工审核。'),
        '确认发送并评估',()=>load({action:'assessNow',project,revision,proof:plan.proof},id))
    }catch(e){announce('未发送。'+(e instanceof TypeError?'请检查本机连接。':e.message),true)}
    finally{
      pending=back.disabled=false
      refresh.disabled=busy
      work.inert=masked
      work.removeAttribute('aria-busy')
    }
  }
  function editBudget(q,name){
    const {budget}=q,form=element('form','')
    form.id='global-queue-budget'
    function field(key,label,min,max){
      const wrap=element('label',label)
      const input=document.createElement('input')
      Object.assign(input,{name:key,type:'number',min,max,required:true,inputMode:'numeric',value:budget[key]})
      wrap.append(input,element('small',format(min)+' 至 '+format(max)))
      form.append(wrap)
      return input
    }
    const calls=field('dailyCalls','每日批次',1,100),tokens=field('dailyTokens','每日估算 Token',4096,1000000)
    const submit=element('button','确认保存')
    submit.hidden=true
    form.append(submit)
    form.onsubmit=event=>{event.preventDefault();apply.click()}
    preview.hidden=true
    $('#global-before').hidden=false
    $('#global-before').replaceChildren(form)
    ask('调整共享记忆评估的每日上限','仅对来源项目「'+name+'」生效。今天已用 '+budget.calls+' 批，估算 '+format(budget.tokens)+
      ' Token。每批需预留 4,096 Token 和材料用量。更改上限不会清空今日用量，也不影响项目整理。','确认保存',()=>load({action:'assessmentBudget',project:q.project,
      dailyCalls:calls.valueAsNumber,dailyTokens:tokens.valueAsNumber,revision:data.revision},selected?.id),()=>form.reportValidity())
    calls.focus()
  }
  function skillAdvice(item,diagnosis){
    const tip=diagnosis?.skillAdvice??item.skillAdvice
    if(!tip?.name||!tip.reason)return
    for(const entry of [item,diagnosis])if(entry&&(entry.stale||entry.status==='blocked'||
      ['PRIVATE','SENSITIVE','UNSAFE','STALE'].includes(entry.code)))return
    const version=/^[a-f0-9]{64}$/.test(tip.version)?tip.version:undefined
    const box=element('aside',''),open=element('button',version?'核对技能更新':'查看全局技能库')
    box.className='global-skill-advice'
    box.append(element('strong','技能用法建议 · '+tip.name+(version?' · 待核对版本 '+version.slice(0,10):'')))
    if(tip.reason!==item.reason)box.append(element('p',tip.reason))
    box.append(element('p','操作步骤可在全局技能库核对，通用结论可保留为普通记忆。「技能用法」只共享文字，不启用工具，也不改变授权。'),open)
    open.onclick=()=>guard(()=>{leave();skillPanel.open(version)})
    return box
  }
  function drawReport(focusId){
    const rows=data.assessment.rows.filter(row=>(!outcome.value||row.status===outcome.value)&&(!source.value||row.source.id===source.value))
    const reasons=new Map(),names=Object.create(null)
    for(const row of rows)if(row.code){
      reasons.set(row.code,(reasons.get(row.code)||0)+1)
      if(row.reason)names[row.code]=row.reason.length>24?row.reason.slice(0,24)+'…':row.reason
    }
    options(code,'全部原因',reasons,names)
    const matching=rows.filter(row=>!code.value||row.code===code.value)
    $('#global-coverage').textContent='符合筛选 '+matching.length+' / '+data.assessment.rows.length+' 项结果，来自 '+(data.assessment.total??data.assessment.rows.length)+' 条来源记忆。拆分出的建议可分别审核。'
    const ids=new Set([...data.entries,...data.candidates].map(item=>item.id))
    report.replaceChildren(...matching.map(row=>{
      const li=document.createElement('li'),info=document.createElement('div'),tools=document.createElement('div')
      if(focusId===row.id)li.setAttribute('aria-current','true')
      const label=row.status==='blocked'?({
        INVALID:'评估格式有误',MISSING:'缺少评估结果',UNSAFE:'内容未通过安全检查',SENSITIVE:'敏感信息拦截',PRIVATE:'范围受限',
        SCOPE:'适用范围不符',FACTS:'引用序号有误',UNGROUNDED:'证据不足',SOURCE_CHANGED:'来源已变化',STALE:'需要复核来源'
      })[row.code]||results.blocked:results[row.status]||row.status
      const heading=[label,scoreText(row),row.title].filter(Boolean).join(' · ')
      info.append(element('strong',heading),element('small',origin(row.source)),element('p',[row.reason,row.code].filter(Boolean).join(' · ')))
      const hint=skillAdvice(row)
      if(hint)info.append(hint)
      if(ids.has(row.id)){
        const view=element('button','查看记忆')
        view.onclick=()=>guard(()=>focusItem(row.id))
        tools.append(view)
      }
      if(row.canReevaluate){
        const retry=element('button','重新评估')
        retry.disabled=!client.checked
        retry.onclick=()=>reevaluate(row)
        tools.append(retry)
      }
      li.append(info,tools)
      return li
    }))
    report.scrollTop=0
    if(focusId)report.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
  }
  outcome.onchange=source.onchange=()=>{code.value='';drawReport()}
  code.onchange=()=>drawReport()
  function focusItem(id,automatic=false){
    clearUndo()
    clearFilters()
    tab=groupOf(id)||'entries'
    onlyAuto=automatic
    expand(diagnose,false)
    expand(queue,false)
    announce()
    draw(id)
    $('#global-layout').scrollIntoView({block:'start'})
    $('#global-detail-title').focus({preventScroll:true})
  }
  autoView.onclick=()=>guard(()=>focusItem(data.entries.find(item=>item.auto)?.id,!onlyAuto))
  function origin(src){
    return ['来源 '+titled(src),src.date,src.ref&&src.ref+'#L'+src.line].filter(Boolean).join(' · ')
  }
  const scoreText=item=>Number.isFinite(item.score)?item.score+' 分':''
  function categoryName(id){return data.categories?.[id]||'未分类'}
  function policyOf(item){
    return item.policy??{mode:'selected',category:'general',excluded:[]}
  }
  function ruleName(policy){
    return policy.mode==='category'?'同类共享 · '+categoryName(policy.category):policies[policy.mode]
  }
  function classOptions(select,placeholder,value){
    const types=Object.entries(data.categories??{}).filter(([id])=>id!=='general')
    select.replaceChildren(new Option(placeholder,''),...types.map(([id,name])=>new Option(name,id)))
    select.value=types.some(([id])=>id===value)?value:''
  }
  function drawFilters(){
    const active=tab==='entries'&&!!data.categories
    $('#global-policy-filter').hidden=!active
    if(!active)return
    const entries=items(tab).filter(i=>!onlyAuto||i.auto)
    for(const button of policyButtons){
      const type=button.dataset.policyFilter
      button.setAttribute('aria-pressed',type===policyFilter)
      button.querySelector('span').textContent=entries.filter(i=>!type||policyOf(i).mode===type).length
    }
    classFilter.hidden=policyFilter!=='category'
    classOptions(classFilter,'全部类别',classFilter.value)
  }
  function visibleItems(){
    const text=query.value.trim().toLocaleLowerCase()
    return items(tab).filter(i=>{
      const policy=policyOf(i)
      if(onlyAuto&&!i.auto||filter.value&&i.kind!==filter.value)return false
      if(tab==='entries'&&policyFilter&&(policy.mode!==policyFilter||
        policyFilter==='category'&&classFilter.value&&policy.category!==classFilter.value))return false
      return [i.title,i.summary,i.source.label,i.source.id].some(s=>s?.toLocaleLowerCase().includes(text))
    })
  }
  for(const button of policyButtons)button.onclick=()=>guard(()=>{
    policyFilter=button.dataset.policyFilter
    classFilter.value=''
    announce()
    draw()
  })
  classFilter.onchange=()=>draw()
  function enabled(item){
    return item.enabled&&!item.stale
  }
  function activeGrants(item,grants){
    return grants.filter(id=>!item.suspended?.includes(id)&&data.projects.some(p=>p.id===id&&p.status==='ready'))
  }
  function stateText(item){
    if(tab!=='entries')return tab==='ignored'?'已忽略':results[item.status]||'待审核'
    if(item.stale)return '依据待核验'
    if(!item.enabled)return '已停用'
    const count=activeGrants(item,item.grants).length
    return count?count+' 个项目可用':'未共享'
  }
  function row(item){
    const button=document.createElement('button')
    button.dataset.globalId=item.id
    button.setAttribute('aria-pressed',item===selected)
    const head=element('span','')
    head.append(element('b',[scoreText(item),kinds[item.kind]].filter(Boolean).join(' · ')),
      element('span',tab==='entries'?item.auto?'自动收录':stateText(item):item.similar?'疑似重复':item.source.date))
    const labels=[item.source.label||item.source.id]
    if(item.policy)labels.unshift(ruleName(item.policy))
    button.append(head,element('strong',item.title),element('small',labels.join(' · ')))
    button.onclick=()=>guard(()=>{
      choose.setAttribute('aria-expanded','false')
      draw(item.id,list.scrollTop)
      if(choose.offsetWidth)choose.focus({preventScroll:true})
    })
    return button
  }
  function draw(id,scroll){
    autoView.setAttribute('aria-pressed',onlyAuto)
    autoView.textContent=onlyAuto?'显示全部已收录':'查看或取消收录'
    for(const b of tabs){
      b.setAttribute('aria-pressed',b.dataset.globalView===tab)
      b.querySelector('span').textContent=items(b.dataset.globalView).length
    }
    drawFilters()
    const visible=visibleItems()
    const empty=$('#global-empty')
    $('#global-layout').hidden=!visible.length
    empty.hidden=!!visible.length
    if(!visible.length){
      const found=query.value.trim()||filter.value||policyFilter||onlyAuto
      const complete=tab==='pending'&&!items(tab).length&&undo
      const [heading,detail]=complete?['已完成本轮审核','新的候选记忆会出现在这里。']:
        found?['没有匹配的记忆','试试其他关键词、分类或使用范围。']:categories[tab]
      empty.querySelector('h2').textContent=heading
      empty.querySelector('p').textContent=detail
      $('#global-reset').hidden=!found
      list.replaceChildren()
      skillHint.replaceChildren()
      selected=null
      return
    }
    selected=visible.find(item=>item.id===id)||visible[0]
    choose.textContent='选择记忆 · '+(visible.indexOf(selected)+1)+' / '+visible.length
    list.replaceChildren(...visible.map(row))
    const current=list.querySelector('[aria-pressed=true]')
    if(list.offsetHeight){
      list.scrollTop=scroll??0
      const top=current.getBoundingClientRect().top-list.getBoundingClientRect().top
      if(top<0)list.scrollTop+=top-3
      else if(top+current.offsetHeight>list.clientHeight)list.scrollTop+=top+current.offsetHeight-list.clientHeight+3
    }
    drawDetail()
  }
  choose.onclick=()=>choose.setAttribute('aria-expanded',choose.getAttribute('aria-expanded')!=='true')
  function clearFilters(){
    filter.value=query.value=classFilter.value=policyFilter=''
    onlyAuto=false
    choose.setAttribute('aria-expanded','false')
  }
  for(const b of tabs)b.onclick=()=>guard(()=>{
    tab=b.dataset.globalView
    clearUndo()
    clearFilters()
    announce()
    draw()
  })
  $('#global-reset').onclick=()=>{clearFilters();draw()}
  function refine(){
    announce()
    choose.setAttribute('aria-expanded','true')
    draw(selected?.id)
  }
  query.oninput=filter.onchange=refine
  const dynamic=policy=>policy.mode==='all'||policy.mode==='category'
  const matches=(p,policy)=>policy.mode==='all'||policy.mode==='category'&&
    policy.category&&policy.category!=='general'&&p.category===policy.category
  function currentPolicy(){
    return {mode:mode.value,category:mode.value==='category'?projectClass.value:'general',
      excluded:dynamic({mode:mode.value})?[...exclusions]:[]}
  }
  function audience(){
    const policy=currentPolicy()
    if(policy.mode==='selected')return [...manual]
    return data.projects.filter(p=>matches(p,policy)&&!exclusions.has(p.id)).map(p=>p.id)
  }
  function titled(p){return p.label&&p.label!==p.id?p.label+' · '+p.id:p.id}
  function project(p,policy){
    const label=document.createElement('label'),box=document.createElement('input')
    box.type='checkbox'
    box.value=p.id
    const byRule=dynamic(policy)
    box.checked=byRule?!exclusions.has(p.id):manual.has(p.id)
    const suspended=selected.suspended?.includes(p.id)
    box.disabled=byRule&&!!selected.stale||!box.checked&&(selected.stale||!byRule&&p.status!=='ready')
    box.onchange=()=>{
      const ids=byRule?exclusions:manual
      if(box.checked!==byRule)ids.add(p.id)
      else ids.delete(p.id)
      if(selected.stale||!byRule&&p.status!=='ready')box.disabled=!box.checked
      update()
    }
    const caption=element('bdi',titled(p))
    label.append(box,caption)
    if(suspended||p.status!=='ready')caption.append(element('small',suspended?'授权已暂停':states[p.status]||'暂不可用'))
    return label
  }
  function drawAudience(){
    const policy=currentPolicy()
    const fixed=policy.mode==='selected'
    projectClass.parentElement.hidden=policy.mode!=='category'
    const all=data.projects.filter(p=>fixed||matches(p,policy))
    if(fixed)for(const id of manual)if(!all.some(p=>p.id===id))all.push({id,status:'offline'})
    projects.replaceChildren(...all.map(p=>project(p,policy)))
    projects.hidden=!all.length
    const help={
      all:'所有项目和将来接入的项目都可使用。取消勾选可单独排除。',
      category:!policy.category?'请选择一个项目类别。未分类项目不会加入同类共享。':
        (all.length?'':'当前还没有匹配项目。')+'本类别和将来加入该类别的项目都可使用。移出类别后停止使用。取消勾选可单独排除。',
      selected:'仅勾选的项目可以使用。留空时只保存在共享记忆中心。',
      none:'保留记忆，所有项目均停止召回。'
    }
    $('#global-help').textContent=selected.stale?'依据待核验，仅可撤销已有授权或暂停共享。':help[policy.mode]+
      (selected.suspended?.length?' 已暂停的授权不会生效。请先核对项目身份。':'')
    $('#global-clear').textContent=dynamic(policy)?'暂停共享':'清空选择'
    $('#global-clear').hidden=policy.mode==='none'
    update()
  }
  function initAudience(item){
    const policy=policyOf(item)
    exclusions=new Set(policy.excluded)
    manual=new Set(policy.mode==='selected'?item.grants:[])
    $('#global-sharing').hidden=!data.categories
    mode.value=policy.mode
    const initial=policy.mode==='category'?policy.category:item.rating?.category??data.projects.find(p=>p.id===item.source.id)?.category
    classOptions(projectClass,'请选择类别',initial)
    for(const option of mode.options)option.disabled=!!item.stale&&option.value!==policy.mode&&option.value!=='none'
    projectClass.disabled=!!item.stale
    drawAudience()
  }
  mode.onchange=projectClass.onchange=drawAudience
  $('#global-clear').onclick=()=>{
    if(mode.value==='selected')manual.clear()
    else mode.value='none'
    drawAudience()
  }
  function versionRow(v){
    const li=document.createElement('li')
    const current=selected.version===v.version
    const label='版本 '+v.version+' · '+new Date(v.at).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'})
    li.append(element('time',label),element('strong',kinds[v.kind]+' · '+v.title),element('p',v.summary))
    if(current)li.append(element('small','当前版本'))
    else if(!selected.stale){
      const rollback=element('button','回滚到此版本')
      rollback.dataset.rollback=v.version
      rollback.onclick=()=>confirmAction('rollback',v)
      li.append(rollback)
    }
    return li
  }
  function meters(values,limits,first='跨项目复用'){
    const names=[first,'可操作','证据可靠','独立使用','长期价值']
    return values.map((value,i)=>{
      const label=names[i],max=limits[i]
      const field=element('span',label+' '+value+'/'+max),meter=document.createElement('meter')
      meter.max=max
      meter.value=value
      meter.setAttribute('aria-label',label)
      field.append(meter)
      return field
    })
  }
  function drawRating(rating){
    const scores=$('#global-scores')
    $('#global-rating').hidden=!rating
    scores.replaceChildren()
    if(!rating)return
    const {level,category,globalScores,categoryScores,boundary,scenarios=[]}=rating
    const name=categoryName(category)
    const advice={global:'建议全局使用',category:'建议在「'+name+'」项目中共享',local:'建议保留在来源项目'}
    $('#global-recommendation').textContent=advice[level]||'适用范围评估'
    function line(label,values,maxima,first){
      const group=element('div','')
      const scored=values?.length===5
      const score=scored?values.reduce((total,n)=>total+n,0)+' 分':'未评估'
      const heading=element('strong',label+' · '+score)
      const fields=element('div','')
      if(scored)fields.append(...meters(values,maxima,first))
      group.append(heading,fields)
      scores.append(group)
    }
    line('全局',globalScores,[50,15,15,10,10],'跨任务复用')
    line('同类 · '+name,categoryScores,[35,20,20,15,10],'同类复用')
    $('#global-scenarios').textContent=scenarios.length?'适用示例 · '+scenarios.map(s=>categoryName(s.category)+'（'+s.task+'）').join('、'):''
    $('#global-boundary').textContent=boundary?'适用限制 · '+boundary:''
  }
  function drawAnalysis(item){
    const analysis=$('#global-analysis'),score=$('#global-score'),scores=$('#global-dimensions'),retry=$('#global-reevaluate')
    drawRating(item.rating)
    score.textContent=item.rating?'':scoreText(item)
    scores.replaceChildren(...meters(item.rating?[]:item.scores??[],[30,20,20,15,15]))
    scores.hidden=!scores.childElementCount
    score.hidden=!score.textContent
    const current=data.assessment?.rows.find(row=>row.id===item.id)
    const hint=skillAdvice(item,current)
    skillHint.replaceChildren()
    if(hint)skillHint.append(hint)
    retry.hidden=!(current?.canReevaluate||item.canReevaluate)
    retry.disabled=!client.checked
    retry.onclick=()=>reevaluate(current||item)
    analysis.hidden=retry.hidden&&!score.textContent&&!scores.childElementCount
    const scope=$('#global-scope')
    scope.textContent=item.scope?'适用条件与建议范围 · '+item.scope:''
    scope.hidden=!item.scope
    const comparison=$('#global-comparison')
    comparison.hidden=!item.original
    comparison.open=!!item.original&&item.original!==item.summary
    comparison.querySelector('summary').textContent=tab==='entries'?'对照来源摘要和已收录内容':'对照来源摘要和 AI 建议'
    const [original,suggested]=comparison.querySelectorAll('p')
    original.replaceChildren(element('b','来源摘要'),item.original||'')
    suggested.replaceChildren(element('b',tab==='entries'?'已收录内容':'AI 建议'),item.summary)
    const similar=$('#global-similar')
    similar.hidden=!item.similar||tab==='entries'||tab==='ignored'
    similar.querySelector('strong').textContent=item.similar?'疑似重复 · '+item.similar.title:''
    similar.querySelector('p').textContent=item.similar?.summary||''
  }
  function drawDetail(){
    const item=selected,src=item.source
    const entry=tab==='entries',ignored=tab==='ignored'
    $('#global-detail-title').textContent=entry?(item.auto?'已自动收录':'管理共享记忆'):ignored?'已忽略的候选':tab==='reserve'?'核对备选记忆':'审核候选记忆'
    $('#global-badge').textContent=stateText(item)
    $('#global-origin').textContent=origin(src)
    drawAnalysis(item)
    const reason=$('#global-reason')
    reason.classList.toggle('warning',!!item.stale)
    reason.textContent=item.stale?'依据已变化或暂时无法核验，已停止召回。可撤销授权或停用。':
      entry&&!item.enabled?'此记忆已停用，重新启用后才会参与召回。':item.reason?'评估理由 · '+item.reason:''
    reason.hidden=!reason.textContent
    title.value=item.title
    summary.value=item.summary
    kind.value=item.kind
    title.readOnly=summary.readOnly=kind.disabled=ignored||!!item.stale
    $('#global-grants').hidden=ignored
    ignore.hidden=entry
    ignore.textContent=ignored?'恢复候选':'忽略'
    ignore.onclick=()=>confirmAction(ignored?'restore':'ignore')
    $('#global-revoke').hidden=!entry||!item.auto
    $('#global-exclude').hidden=entry||!data.assessment
    toggle.hidden=!entry
    toggle.disabled=item.stale&&!item.enabled
    toggle.textContent=item.enabled?'停用':'重新启用'
    toggle.onclick=()=>confirmAction(item.enabled?'disable':'enable')
    save.hidden=ignored
    versions.hidden=!entry
    versions.open=false
    versions.querySelector('ol').replaceChildren(...(item.history??[]).map(versionRow))
    initAudience(item)
  }
  function edited(){
    return selected&&(title.value!==selected.title||summary.value!==selected.summary||kind.value!==selected.kind)
  }
  function changed(){
    const next=currentPolicy(),saved=policyOf(selected)
    if(saved.mode!==next.mode||next.mode==='category'&&next.category!==saved.category)return true
    const checked=dynamic(next)?next.excluded:audience()
    const before=(dynamic(next)?saved.excluded:selected.grants)??[]
    return checked.length!==before.length||checked.some(id=>!before.includes(id))
  }
  function dirty(){return !!selected&&(edited()||changed())}
  function update(){
    for(const input of [title,summary])input.setCustomValidity('')
    $('#global-length').textContent=summary.value.length+' / 420'
    $('#global-limit').textContent=kind.value==='skill'?'仅共享文字用法，工具使用权需在全局技能库中单独授权。':
      '保留可独立使用的结论，去掉项目名称、路径和私密信息。'
    const policy=currentPolicy()
    $('#global-selected').textContent='已选 '+audience().length+(dynamic(policy)&&exclusions.size?' · 已排除 '+exclusions.size:'')
    $('#global-clear').disabled=!dynamic(policy)&&!audience().length
    save.textContent=tab!=='entries'?'审核并收录':edited()?'保存更改':'保存授权'
    save.disabled=tab==='entries'&&!dirty()||mode.value==='category'&&!projectClass.value
    merge.disabled=!data.entries.some(entry=>entry.id===selected.similar?.id&&enabled(entry))
    query.disabled=filter.disabled=classFilter.disabled=dirty()
    $('#global-reset-edit').hidden=!dirty()
  }
  $('#global-reset-edit').onclick=drawDetail
  title.oninput=summary.oninput=kind.onchange=update
  function submit(action){
    for(const field of [title,summary]){
      const value=field.value.trim()
      if(value.length<field.minLength||value.length>field.maxLength||/[\r\n]/u.test(value))
        field.setCustomValidity('请填写 '+field.minLength+' 至 '+field.maxLength+' 个字符的单行文字。')
      if(!field.reportValidity())return
    }
    confirmAction(action)
  }
  save.onclick=()=>submit(tab!=='entries'?'approve':edited()?'edit':'grant')
  merge.onclick=()=>submit('merge')
  $('#global-revoke').onclick=()=>confirmAction('cancel')
  $('#global-exclude').onclick=()=>confirmAction('exclude')
  function ask(prompt,effect,label,yes,validate){
    $('#global-prompt').textContent=prompt
    $('#global-effect').textContent=effect
    apply.textContent=label
    apply.onclick=()=>{
      if(!dialog.open||pending||masked||validate&&!validate())return
      dialog.close()
      yes()
    }
    dialog.showModal()
    dialog.querySelector('.global-confirm-body').scrollTop=0
  }
  $('#global-cancel').onclick=()=>dialog.close()
  dialog.onclose=()=>{
    if(dialog.open)return
    apply.onclick=null
    for(const node of preview.querySelectorAll('h3,p,div'))node.textContent=''
    $('#global-before').hidden=true
    $('#global-before').replaceChildren()
  }
  function guard(fn){
    if(pending||dialog.open)return
    if(!dirty())return fn()
    preview.hidden=true
    ask('放弃尚未保存的更改？','当前记忆的文字和项目选择将还原。','放弃更改',fn)
  }
  const verbs={approve:'收录',edit:'保存更改',grant:'保存授权',ignore:'忽略',restore:'恢复候选',enable:'重新启用',disable:'停用',rollback:'回滚',
    merge:'合并',cancel:'取消收录',exclude:'永久排除',rescan:'提交重新评估',reevaluate:'提交单条评估',settings:'保存评估设置',undo:'撤销上一步',
    assessNow:'发送并评估'}
  function confirmAssessment(change,prompt,effect,id){
    guard(()=>{
      preview.hidden=true
      ask(prompt,effect,'确认'+verbs[change.action],()=>load({...change,revision:data.revision},id))
    })
  }
  function reevaluate(row){
    confirmAssessment({action:'reevaluate',id:row.id},'重新评估这条来源记忆？',
      [row.title,origin(row.source),'将交由来源项目的客户端 AI 重新评估。已有收录和项目授权保持不变。'].filter(Boolean).join(' · '))
  }
  $('#global-scan').onclick=()=>guard(()=>load(undefined,selected?.id))
  $('#global-rescan').onclick=()=>confirmAssessment({action:'rescan'},'重新评估全部符合条件的记忆？',
    '符合条件的来源记忆将重新排队，等待各项目的客户端 AI 逐条评估。已收录、已忽略和已排除的记忆保持不变。')
  for(const box of [client,auto])box.onclick=event=>{
    event.preventDefault()
    const change={action:'settings',client:client.checked,auto:auto.checked}
    const label=box===auto?'高分自动收录':'客户端 AI 评估'
    const effect=box===auto?(auto.checked?'通过安全和范围检查且达到 85 分的记忆可以自动收录。启用动态授权后，匹配使用范围的项目可自动使用。':
      '新的高分记忆也需要人工审核。已收录的记忆保持不变。'):(client.checked?'由各来源项目的客户端 AI 评估符合条件的记忆。':
      '暂停客户端 AI 评估，已收录的记忆和授权保持不变。')
    confirmAssessment(change,'确认'+(box.checked?'开启':'关闭')+label+'？',effect,selected?.id)
  }
  function previewPolicy(policy){
    const scope=ruleName(policy)
    if(!dynamic(policy))return scope
    const excluded=(policy.excluded??[]).map(id=>data.projects.find(p=>p.id===id)?.label||id)
    return scope+'，未来符合范围的项目也会自动获得使用权。'+
      (excluded.length?'单独排除 '+excluded.join('、')+'。':'')
  }
  function confirmAction(action,version){
    if(!selected||masked||pending||dialog.open)return
    const change={action,id:selected.id,revision:data.revision}
    const merging=action==='merge'
    const target=merging?data.entries.find(entry=>entry.id===selected.similar?.id&&!entry.stale):selected
    if(!target)return
    if(action==='approve'||action==='edit'||merging)Object.assign(change,{title:title.value.trim(),summary:summary.value.trim(),kind:kind.value})
    if(merging){
      change.target=target.id
      $('#global-before').hidden=false
      $('#global-before').replaceChildren(element('b','合并前 · '+target.title),element('p',target.summary),
        element('p','保留的项目授权（含暂停） · '+(target.grants.map(id=>data.projects.find(p=>p.id===id)?.label||id).join('、')||'无')))
    }else if(change.title||action==='grant'){
      change.grants=audience()
      if(data.categories)change.policy=currentPolicy()
    }
    if(version)change.version=version.version
    const item=version||(change.title?change:selected)
    const active=action==='approve'||action==='enable'||enabled(target)&&action!=='disable'&&action!=='cancel'
    const recipients=active?activeGrants(target,change.grants??target.grants??[]):[]
    const effect={
      approve:'仅共享你确认的标题、分类和内容。来源笔记与项目其他记忆保持隔离。',
      edit:'新内容会替换当前版本。请确认符合共享范围的项目都适合使用它。',
      grant:'请核对共享范围。撤销授权不会清除已经取得的内容。',
      ignore:'此候选会移至「已忽略」，不改变来源笔记，可随时恢复。',
      restore:'将恢复这条候选，供你继续审核。',
      cancel:'撤回这条自动收录的记忆，所有项目都将停止召回。可在「已忽略」中恢复候选或永久排除。来源笔记不变。',
      exclude:'永久排除此候选，不再推荐，无法在此页面恢复。来源笔记保持不变。',
      merge:'下方新文字将替换已有记忆的当前版本，沿用它的项目授权。请逐项核对内容及所有接收项目。',
      disable:'所有项目都将停止召回这条记忆。重新启用时会沿用仍有效的项目授权。',
      enable:'重新启用后，将按已有的共享范围提供召回。',
      rollback:'将恢复版本 '+version?.version+' 的文字和分类。当前授权保持不变，不会恢复旧授权。'
    }
    preview.hidden=false
    preview.querySelector('h3').textContent=(merging?'合并后 · ':'')+kinds[item.kind]+' · '+item.title
    preview.querySelector('p').textContent=item.summary
    $('#global-policy-preview').textContent=['cancel','exclude','ignore','restore'].includes(action)?
      '不共享':(active?'':'当前暂停使用。')+previewPolicy(change.policy??policyOf(target))
    const visible=data.projects.filter(p=>recipients.includes(p.id))
    $('#global-recipients').textContent=visible.length?visible.map(titled).join('、'):'无'
    const warning=!merging&&!change.grants&&dirty()?' 尚未保存的更改将被丢弃。':''
    ask('确认'+verbs[action]+'？',effect[action]+warning,'确认'+verbs[action],()=>load(change,selected.id))
  }
  function clearUndo(){
    undo=null
    undoPanel.hidden=true
    undoPanel.querySelector('span').textContent=''
  }
  function showUndo(change,result){
    clearUndo()
    const step=result.undo
    if(!step||!['approve','ignore','merge'].includes(change?.action)||step.id!==change.id||step.action!==change.action)return
    undo={...step,title:selected.title,revision:result.revision}
    undoPanel.querySelector('span').textContent='已'+verbs[step.action]+'「'+undo.title+'」'
    undoPanel.hidden=false
  }
  undoButton.onclick=()=>guard(()=>{
    if(!undo||undo.revision!==data.revision)return
    const {action,id,title,revision}=undo
    const effect={approve:'撤销这次收录及其授权，恢复为候选。已进入对话的内容无法撤回。',
      ignore:'恢复这条候选，供你继续审核。',merge:'恢复合并前的记忆和原候选。已进入对话的内容无法撤回。'}
    preview.hidden=true
    ask('撤销上一步'+verbs[action]+'？','「'+title+'」'+effect[action],'确认撤销',()=>load({action:'undo',id,revision},id))
  })
  // Save a cursor in the filtered queue, independent of the server's new
  // classification. A deep link is the only load allowed to switch tabs.
  function cursor(){
    const visible=visibleItems()
    const index=visible.findIndex(item=>item.id===selected?.id)
    return {
      nearby:index<0?[]:visible.slice(index+1).concat(visible.slice(0,index).reverse()).map(x=>x.id),
      list:list.scrollTop,report:report.scrollTop,top:window.scrollY
    }
  }
  function render(result,id,position){
    const jump=!data
    if(!jump&&!position){
      position=cursor()
      id=selected?.id
      clearUndo()
    }
    data=result
    if(jump)via=['queue','diagnosis'].includes(id)?data.focusProject:undefined
    readAt=new Date()
    updateCount(data)
    drawAssessment()
    work.hidden=false
    if(migration)migration.update(data,{open:jump&&id==='migration'})
    let found=true
    if(!jump){
      const visible=new Set(visibleItems().map(i=>i.id))
      if(!visible.has(id))id=position.nearby.find(key=>visible.has(key))
    }else if(id==='migration'){
      found=!!migration
      id=undefined
    }else if(id==='auto'){
      tab='entries'
      onlyAuto=true
      id=data.entries.find(item=>item.auto)?.id
    }else if(id==='queue'){
      found=!!data.assessment&&Array.isArray(data.queues)
      if(found){expand(queue,true);drawQueue()}
      id=undefined
    }else if(id==='diagnosis'){
      expand(diagnose,true)
      outcome.value='blocked'
      source.value=via||''
      code.value=''
      drawReport()
      id=undefined
    }
    if(jump&&id){
      const group=groupOf(id)
      if(group)tab=group
      else if(data.assessment?.rows.some(row=>row.id===id)){
        expand(diagnose,true)
        outcome.value=source.value=code.value=''
        drawReport(id)
      }
      else found=false
    }
    const missing=$('#global-unavailable')
    missing.hidden=!data.unavailable
    missing.textContent='有 '+data.unavailable+' 个项目暂时无法评估，连接后请刷新。'
    query.disabled=filter.disabled=classFilter.disabled=false
    draw(id,position?.list)
    if(position)report.scrollTop=position.report
    return found
  }
  function queueFeedback(change,result){
    const q=result.queues?.find(q=>q.project===change.project)
    if(change.action==='assessNow'){
      if(!result.runResult)return announce('本次评估结果尚未确认，请先刷新核对，避免重复发送。',true)
      return announce(result.runResult.status==='completed'?'本次评估完成，请核对下方结果。':'本次评估未完成，请查看下方原因。',result.runResult.status!=='completed')
    }
    if(change.action==='assessmentBudget'&&q?.budget?.dailyCalls===change.dailyCalls&&q.budget.dailyTokens===change.dailyTokens)
      return announce('已保存该来源项目的每日评估上限。')
    if(change.action==='requestAssessment'){
      if(q?.state==='running')return announce('来源项目已开始评估。')
      if(q?.requested||q?.state==='priority')return announce('已请求优先补评，等待来源项目的下一轮符合条件的任务。')
    }
    announce('暂未确认更改，请刷新后核对该项目的队列状态。',true)
  }
  async function load(change,id){
    if(pending||dialog.open||masked)return
    const position=data&&cursor()
    const queueChange=['requestAssessment','assessmentBudget','assessNow'].includes(change?.action)
    const running=change?.action==='assessNow'
    let restoreFocus=false
    ++serial
    pending=back.disabled=refresh.disabled=work.inert=true
    work.setAttribute('aria-busy','true')
    announce(running?'正在通过 Codex 评估一批记忆，可能需要几分钟。请勿重复发送。':change?'正在保存…':'正在本机评估可复用的记忆…')
    if(running)status.scrollIntoView({block:'nearest'})
    try{
      const result=await request(change)
      if(result.rejected){
        const latest=await request()
        const stale=latest.revision!==data.revision
        if(stale||change.action==='undo')clearUndo()
        if(stale||queueChange)render(latest,selected?.id,position)
        announce('更改未获确认。'+result.reason+(stale?' 已重新读取最新内容。':''),true)
      }else{
        showUndo(change,result)
        if(!render(result,id,position))announce(id==='queue'?'当前无法读取评估队列，请刷新重试。':'该记忆已变化或不可用。请重新选择要核对的内容。',true)
        else if(queueChange)queueFeedback(change,result)
        else announce(change&&!undo?'已'+verbs[change.action]+'。':'')
        restoreFocus=!!change
      }
    }catch(error){
      work.hidden=true
      clearUndo()
      data=selected=null
      const text=error instanceof TypeError?'连接已关闭，请重新打开记忆中心。':error.message
      announce((change?'操作结果尚未确认，请先核对当前状态，避免重复操作。':'')+text,true)
    }finally{
      pending=back.disabled=false
      refresh.disabled=busy
      work.inert=masked
      work.removeAttribute('aria-busy')
      if(status.classList.contains('warning'))status.scrollIntoView({block:'nearest'})
      else if(position)window.scrollTo(0,position.top)
      if(restoreFocus&&!masked){
        const row=queueChange&&Array.from(queuePanel.querySelectorAll('[data-queue-project]')).find(r=>r.dataset.queueProject===change.project)
        const focus=running?$('#global-run-result h3'):queueChange?row?.querySelector('h3')||queue:
          selected?$('#global-detail-title'):undo?undoButton:tabs.find(b=>b.dataset.globalView===tab)
        focus?.focus({preventScroll:true})
        if(running)focus?.scrollIntoView({block:'nearest'})
      }
    }
  }
  return {open,setMask,count,load:()=>guard(()=>load(undefined,selected?.id)),get active(){return !panel.hidden},get busy(){return pending}}
}
