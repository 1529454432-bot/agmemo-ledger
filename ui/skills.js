'use strict'
// Only propose permissions that can actually follow this version. The
// server rechecks the revision, binding and previous level on confirmation.
function skillRenewals(data,target){
  if(!target.validation.passed||!target.reauthorize)return []
  const skills=data.skills.filter(s=>!s.guideOnly&&s.ready&&target.reauthorizeSkills.includes(s.id)&&
    !target.removedSkills?.includes(s.id))
  const choices=[]
  function add(skill,fields){
    const box=document.createElement('input')
    box.type='checkbox'
    box.autocomplete='off'
    box.checked=true
    choices.push({box,skill,...fields})
  }
  const eligible=(s,level)=>level==='guide'||level==='consult'&&s.delegation
  for(const p of data.projects)for(const s of skills){
    const access=p.access[s.id]
    if(p.status!=='ready'||p.suspended.includes(s.id)||p.excluded.includes(s.id)||!eligible(s,access))continue
    add(s,{project:p,grant:{project:p.id,skill:s.id,access}})
  }
  for(const s of skills)if(s.scope&&eligible(s,s.scope.access))add(s,{inherit:s.id})
  return choices
}

function createSkillPanel(){
  const home=$('#project-home'),panel=$('#skills'),work=$('#skill-work'),notice=$('#skill-notice')
  const open=$('#open-skills'),back=$('#close-skills'),cards=$('#skill-cards'),search=$('#skill-search')
  const table=$('#skill-access'),rows=$('#skill-rows'),empty=$('#skill-empty'),dialog=$('#skill-confirm')
  const releases=$('#skill-releases'),review=$('#release-confirm'),update=$('#release-update')
  const diff=$('#release-diff'),applyRelease=$('#release-apply')
  const levels={off:'未启用',guide:'仅看用法',consult:'允许文字委派'}
  let data,selected,proposal,pending=false,checking=false,choices=[],canSwitch=false
  const element=(tag,id,text='')=>{
    const node=document.createElement(tag)
    if(id)node.id=id
    node.textContent=text
    return node
  }
  const policy=element('div','release-policy'),setting=element('label'),auto=element('input','release-auto')
  const explanation=element('p','release-policy-help')
  auto.type='checkbox'
  auto.autocomplete='off'
  auto.setAttribute('aria-describedby',explanation.id)
  setting.append(auto,'自动更新说明文字')
  policy.append(setting,explanation)
  $('#release-history').before(policy)
  auto.onchange=()=>{
    const value=auto.checked
    auto.checked=data.releases.policy.enabled
    if(!masked&&!pending)load({action:'policy',auto:value,revision:data.revision})
  }
  const overview=element('div','release-overview'),renewals=$('#release-renewals'),options=$('#release-options')
  $('#release-prompt').after(overview)
  const scope=createSkillScope({state:()=>data,save:load,request,levels})
  const query=$('#skill-query'),kind=$('#skill-kind'),previous=$('#skill-prev'),next=$('#skill-next')
  const detail=$('.skill-grants'),guideNote=$('#skill-guide').textContent
  let page=0
  const current=()=>data.skills.find(s=>s.id===selected)
  const access=(p,s)=>p.access[s.id]??'off'
  const suspended=(p,s)=>p.suspended?.includes(s.id)
  const available=(p,s)=>p.status==='ready'&&s.ready&&!suspended(p,s)
  function announce(text,warn=false){
    notice.classList.toggle('warning',warn)
    notice.textContent=text
  }
  function setMask(){
    search.disabled=masked
    table.inert=masked
    $('.skill-layout').inert=masked
    releases.inert=masked
    $('#release-masked').hidden=!masked
    if(masked){
      if(review.open)review.close()
      if(dialog.open)dialog.close()
      scope.close()
    }
  }
  function show(active){
    home.hidden=active
    panel.hidden=!active
    refresh.title=active?'检查技能更新和项目权限':'刷新项目'
    refresh.setAttribute('aria-label',refresh.title)
    document.title=(active?'全局技能库':'记忆中心')+' · AgentMemory'
    const target=active?back:open
    target.focus({preventScroll:true})
    window.scrollTo(0,0)
  }
  async function openPanel(version){
    if(masked||pending)return
    show(true)
    clearDirectory()
    work.hidden=true
    await load()
    if(!version||work.hidden||masked||panel.hidden)return
    if(version.startsWith('guide_')){
      const item=data.skills.find(s=>s.guideOnly&&s.id===version.slice(6))
      if(!item){announce('该文字技能已移除，请核对当前技能库。',true);return}
      selected=item.id
      render(data)
      scope.edit(item)
      return
    }
    if(['access','add','codex-secondary','gemini-web-delegate','agy-delegate','multi-agent-orchestrator'].includes(version)){
      if(data.skills.some(s=>s.id===version)){selected=version;render(data)}
      scope.focus(version)
      return
    }
    const {current,development}=data.releases
    if(current===version)announce('该版本已是当前稳定版。')
    else if(development.changed&&development.id===version)previewRelease('update',development)
    else announce('该版本已变化或暂不可用。请核对当前开发版，再查看更新。',true)
  }
  open.onclick=()=>openPanel()
  back.onclick=()=>{
    show(false)
    reload()
  }
  const short=id=>id.slice(0,10)
  function versionRow(version){
    const row=document.createElement('li'),id=document.createElement('code')
    id.textContent=short(version.id)
    const created=document.createElement('time')
    created.textContent=new Date(version.created).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'})
    row.append(id,created)
    if(version.valid)row.append(element('small',null,version.worker?'文字委派 · Gemini 工作进程':'文字委派'))
    if(!version.valid||version.id===data.releases.current){
      const label=document.createElement('span')
      label.textContent=version.id===data.releases.current?'当前稳定版':'不可回滚'
      if(!version.valid){
        label.textContent+=' · 校验失败'
        label.className='release-warning'
      }
      row.append(label)
    }else{
      const button=document.createElement('button')
      button.textContent='回滚到此版'
      button.setAttribute('aria-label','回滚到版本 '+short(version.id))
      button.onclick=()=>previewRelease('rollback',version)
      row.append(button)
    }
    return row
  }
  function drawReleases(){
    const state=data.releases
    releases.hidden=!state||!!data.skills.find(x=>x.id===selected)?.guideOnly
    if(releases.hidden)return
    const {current,legacy,development:dev,history,policy:config}=state
    const status=$('#release-status'),changes=$('#release-changes')
    const stable=history.find(v=>v.id===current)
    const broken=current&&!stable?.valid
    $('#release-current').textContent=current?short(current):'尚未建立'
    status.classList.toggle('release-warning',!!broken||legacy)
    status.textContent=broken?'校验失败，请核对安装或回滚到可用版本。':current?
      stable.validation.passed?stable.capabilities:stable.reason:
      legacy?'检测到旧版登记，请先建立稳定版再使用技能。':'请先在安装目录登记技能来源。'
    $('#release-development').textContent=dev.id?short(dev.id):''
    changes.classList.toggle('release-warning',!dev.available||dev.risk==='high')
    changes.textContent=!dev.available?dev.reason||'暂时无法检查开发版。':
      !current?'核对来源和授权后可建立首个稳定版。':dev.changed?dev.summary+
        (!dev.validation.passed?dev.reason:dev.autoEligible&&config.active?'下次来源项目完成任务后自动检查。':'等待本人确认。'):'与稳定版一致。'
    policy.hidden=!current
    auto.checked=config.enabled
    auto.disabled=!config.available&&!config.enabled
    explanation.textContent=config.enabled&&!config.active?'自动更新已暂停。请核对来源项目和运行环境，再关闭并重新开启。':
      !config.available?'仅在技能来源目录已登记为项目且稳定版与运行环境通过校验后可开启。':
      '来源项目完成任务时检查。仅自动切换通过校验的新说明版本，待确认委派和未领取答复会失效。程序、权限和历史版本仍需本人确认。'
    update.hidden=!dev.available||!dev.id||!!current&&!dev.changed
    update.textContent=current?'查看更新':'建立稳定版'
    update.onclick=()=>previewRelease('update',dev)
    $('#release-history').hidden=!history.length
    $('#release-count').textContent=history.length+' 个版本'
    $('#release-versions').replaceChildren(...history.map(versionRow))
  }
  function drawRenewals(target,affected){
    const permissions=$('#release-permissions')
    const removed=affected.filter(s=>target.removedSkills?.includes(s.id)).map(s=>s.name)
    const retained=affected.filter(s=>!target.reauthorizeSkills.includes(s.id)).map(s=>s.name)
    choices=skillRenewals(data,target)
    options.open=false
    options.hidden=!choices.length
    renewals.replaceChildren()
    const grants=choices.filter(c=>c.grant),rules=choices.filter(c=>c.inherit)
    function refreshSelection(){
      const kept=grants.filter(c=>c.box.checked),active=kept.length,future=rules.filter(c=>c.box.checked).length
      const paused=grants.length-active,disabled=rules.length-future
      const individual=rules.some(r=>!r.box.checked&&kept.some(c=>c.grant.skill===r.inherit&&c.project.inherited.includes(r.inherit)))
      const same=!paused&&!disabled
      permissions.classList.toggle('release-warning',!same||!canSwitch||!!removed.length)
      if(!canSwitch){permissions.textContent='校验未通过，暂时无法切换。';return}
      if(!target.reauthorize){permissions.textContent='原有有效授权和继承范围保持不变。';return}
      const status=[]
      if(grants.length)status.push('保留 '+active+' 项授权')
      if(rules.length)status.push('沿用 '+future+' 条继承规则')
      const headline=choices.length?status.join('，')+'。':'没有需要重新确认的有效权限。'
      const note=(paused?'暂停 '+paused+' 项权限。':'')+(disabled?'关闭 '+disabled+' 条继承规则。':'')+
        (individual?'这些规则下仍勾选的项目将改为单独授权。':'')+
        (removed.length?'目标版本不含'+removed.join('、')+'，对应权限无法沿用。':'')+
        (retained.length?retained.join('、')+' 的有效授权不变。':'')
      const adjustable=[...new Set(grants.map(c=>c.grant.access==='consult'?'文字委派':'用法查看'))]
      if(rules.length)adjustable.push('项目继承')
      permissions.replaceChildren(element('strong',null,headline),element('small',null,note+
        (same&&choices.length?'默认沿用原范围，可展开关闭'+adjustable.join('、')+'。':'')+
        (active?'重新确认的权限将重新统计使用次数。':'')))
      $('#release-all').disabled=same
      $('#release-none').disabled=!active&&!future
    }
    function selectAll(checked){
      for(const {box} of choices)box.checked=checked
      refreshSelection()
    }
    $('#release-all').onclick=()=>selectAll(true)
    $('#release-none').onclick=()=>selectAll(false)
    function group(title,items){
      if(!items.length)return
      const list=element('fieldset')
      list.append(element('legend',null,title))
      for(const {box,skill,project:p,grant} of items){
        const row=element('label')
        const label=grant?(p.label===p.id?p.id:p.label+' · '+p.id):
          skill.scope.mode==='category'?'同类项目 · '+data.categories[skill.scope.category]:'所有项目'
        box.onchange=refreshSelection
        row.append(box,element('bdi',null,label),element('span',null,skill.name+' · '+levels[grant?.access??skill.scope.access]))
        list.append(row)
      }
      renewals.append(list)
    }
    group('当前项目 · 取消勾选即暂停',grants)
    group('继承规则 · 包括今后接入的项目',rules)
    refreshSelection()
  }
  function previewRelease(action,target){
    if(masked||pending||review.open)return
    const {current}=data.releases
    const label=action==='rollback'?'回滚':current?'更新':'建立'
    proposal={action,version:target.id,revision:data.revision}
    $('#release-prompt').textContent='确认'+label+'稳定版'
    $('#release-transition').textContent=(current?short(current)+' → ':'')+short(target.id)
    const {validation}=target
    canSwitch=validation.passed
    overview.classList.toggle('release-warning',!canSwitch)
    overview.replaceChildren(element('strong',null,target.summary),element('p',null,target.capabilities),
      element('small',null,canSwitch?'已核对 '+validation.files+' 个文件、接口标记和运行环境。未运行程序或验证登录。':target.reason))
    const affected=data.skills.filter(s=>!s.guideOnly&&(!current||target.impacted.includes(s.id)))
    $('#release-skills').textContent=affected.map(s=>s.name).join('、')||'无'
    const projects=data.projects.filter(p=>affected.some(s=>access(p,s)!=='off'&&available(p,s)))
    $('#release-project-label').textContent='已授权项目 ('+projects.length+')'
    $('#release-projects').replaceChildren(...projects.map(p=>{
      const name=document.createElement('bdi')
      name.textContent=p.label===p.id?p.id:p.label+' · '+p.id
      return name
    }))
    if(!projects.length)$('#release-projects').textContent='无'
    drawRenewals(target,affected)
    const names={added:'新增',modified:'修改',removed:'移除'}
    $('#release-file-title').textContent=(current?'文件变更':'首次收录的文件')+' ('+target.changes.length+')'
    $('#release-files').replaceChildren(...target.changes.map(change=>{
      const row=document.createElement('li'),badge=document.createElement('span')
      badge.textContent=names[change.status]
      row.append(badge,change.name)
      return row
    }))
    diff.hidden=!target.changes.length
    diff.open=false
    $('#release-diff-notice').textContent=''
    $('#release-diff-files').replaceChildren()
    applyRelease.textContent='确认'+label
    applyRelease.disabled=!canSwitch
    review.showModal()
    $('#release-body').scrollTop=0
  }
  // A diff is local to this confirmation. Never carry it into another review.
  diff.ontoggle=async()=>{
    const requestFor=proposal,info=$('#release-diff-notice'),files=$('#release-diff-files')
    if(!diff.open||!review.open||masked||!requestFor||info.textContent)return
    info.textContent='正在核对版本…'
    applyRelease.disabled=true
    let result
    try{result=await request({...requestFor,action:'diff'})}catch{}
    if(proposal!==requestFor||!review.open||masked)return
    if(!result?.files){
      info.textContent='无法核对版本，可能已有新变更。请取消并刷新后再试。'
      return
    }
    info.textContent='显示变动范围的前后片段，可能含未改动行。'+(result.truncated?'部分内容已隐藏或截断。':'')+'请在本机核对完整来源。'
    for(const file of result.files){
      const title=document.createElement('strong'),text=document.createElement('pre')
      title.textContent=file.name+(file.truncated?' · 已截断':'')
      if(file.text){
        for(const line of file.text.split('\n')){
          const row=document.createElement('span')
          row.className=line.startsWith('+')?'addition':'deletion'
          row.textContent=line
          text.append(row)
        }
      }else text.textContent='没有可安全预览的片段。'
      files.append(title,text)
    }
    applyRelease.disabled=!canSwitch
  }
  review.onclose=()=>{
    if(review.open)return
    proposal=null
    choices=[]
    renewals.replaceChildren()
    $('#release-diff-files').replaceChildren()
    $('#release-files').replaceChildren()
    $('#release-projects').replaceChildren()
  }
  $('#release-cancel').onclick=()=>review.close()
  applyRelease.onclick=()=>{
    if(!proposal||!review.open||masked||pending||applyRelease.disabled)return
    const reauthorize=choices.filter(c=>c.box.checked&&c.grant).map(c=>c.grant)
    const inherit=choices.filter(c=>c.box.checked&&c.inherit).map(c=>c.inherit)
    const change=reauthorize.length?{...proposal,reauthorize}:proposal
    review.close()
    load(inherit.length?{...change,inherit}:change)
  }
  function skillCard(s){
    const card=$('#skill-card').content.firstElementChild.cloneNode(true)
    card.dataset.skill=s.id
    if(s.guideOnly){
      const mark=element('span',null,'文')
      mark.className='skill-letter'
      mark.setAttribute('aria-hidden','true')
      card.querySelector('svg').replaceWith(mark)
    }
    card.setAttribute('aria-pressed',s.id===selected)
    card.querySelector('strong').textContent=s.name
    card.querySelector('.skill-version').textContent=[s.provider,s.version].filter(Boolean).join(' · ')
    const count=data.projects.filter(p=>available(p,s)&&access(p,s)!=='off').length
    const state=attention(s)?'待处理 · ':!s.delegation?'仅看用法 · ':''
    card.querySelector('.skill-count').textContent=state+count+' 个项目已启用'
    card.onclick=()=>{
      selected=s.id
      for(const b of cards.children)b.setAttribute('aria-pressed',b===card)
      announce('')
      drawSkill()
      if(matchMedia('(max-width: 920px)').matches){
        $('#skill-current').focus({preventScroll:true})
        detail.scrollIntoView({block:'start'})
      }
    }
    return card
  }
  function confirm(p,s,next){
    const before=access(p,s)
    const update={revision:data.revision,project:p.id,skill:s.id,access:next}
    const effect={
      off:'停用后，这个项目将无法再通过 AgentMemory 获取此技能的用法或发起新的委派。',
      guide:'这个项目可以查看技能用法，不能通过 AgentMemory 向子代理发送问题。',
      consult:'这个项目可查看用法，并向'+s.name+'委派文字问题。每次发送前都要你在本机核对并确认。不能传文件，也不会自动附带项目记忆。'+
        (s.worker?'可查看运行指标。预热或关闭 Gemini 工作进程需另行确认。':'')
    }
    $('#skill-target').textContent=p.label===p.id?p.id:p.label+' · '+p.id
    $('#skill-name').textContent=s.name
    $('#skill-change').textContent=levels[before]+' → '+levels[next]
    $('#skill-consequence').textContent=effect[next]+(before==='consult'?'未确认的问题不会发送，已发送的内容无法撤回，未领取的答复将失效。':'')
    const upgrade=p.antigravity==='upgrade'&&next!=='off'
    const checkbox=$('#skill-antigravity')
    $('#skill-upgrade').hidden=!upgrade
    checkbox.checked=upgrade
    $('#skill-custom').hidden=p.antigravity!=='custom'
    const apply=$('#skill-apply')
    apply.textContent=next==='off'?'确认停用':'确认更改'
    apply.onclick=()=>{
      if(!dialog.open)return
      if(upgrade&&checkbox.checked)update.antigravity=true
      dialog.close()
      load(update)
    }
    dialog.showModal()
  }
  $('#skill-cancel').onclick=()=>dialog.close()
  function valueLabel(p,s){
    if(p.status!=='ready')return states[p.status]
    if(p.inherited.includes(s.id))return access(p,s)==='off'?'类别不符':'按范围继承'
    return access(p,s)==='off'?'未启用':'单独授权'
  }
  function projectRow(p,s){
    const row=document.createElement('tr')
    row.dataset.project=p.id
    const name=document.createElement('th')
    name.scope='row'
    const label=document.createElement('bdi')
    label.textContent=p.label
    name.append(label)
    if(p.label!==p.id){
      const code=document.createElement('span')
      code.className='code'
      code.textContent=p.id
      name.append(code)
    }
    row.append(name)
    const status=row.insertCell()
    status.textContent=suspended(p,s)?'授权已暂停，请关闭后重新授权':p.excluded.includes(s.id)?'已单独排除':
      valueLabel(p,s)
    const stats=p.stats?.[s.id]
    const total=stats&&Object.values(stats).reduce((sum,n)=>sum+n,0)
    if(total){
      const summary=document.createElement('small')
      summary.textContent='本次授权内成功 '+stats.succeeded+' / '+total+(stats.uncertain?' · 结果不明 '+stats.uncertain:'')
      status.append(summary)
    }
    status.className=p.status==='ready'&&!suspended(p,s)?'available':'unavailable'
    const select=document.createElement('select')
    select.setAttribute('aria-label',p.label+' · '+s.name+'权限')
    const value=access(p,s)
    const ready=available(p,s)
    if(value!=='off'&&['upgrade','custom'].includes(p.antigravity)){
      const hint=document.createElement('small')
      hint.className='skill-connect'
      hint.textContent=p.antigravity==='custom'?'Antigravity 需核对工具':'Antigravity 连接待更新'
      status.append(hint)
    }
    for(const [level,text] of Object.entries(levels)){
      const opt=new Option(level==='off'&&s.scope?'排除此项目':text,level)
      opt.disabled=level!=='off'&&(!ready||level==='consult'&&!s.delegation)
      select.add(opt)
    }
    select.value=value
    select.dataset.access=value
    select.disabled=!ready&&value==='off'
    select.onchange=()=>{
      const next=select.value
      select.value=value
      if(!masked&&!pending&&next!==value)confirm(p,s,next)
    }
    row.insertCell().append(select)
    return row
  }
  function drawProjects(){
    const q=search.value.trim().toLocaleLowerCase(),s=current()
    if(!s){rows.replaceChildren();return}
    const list=data.projects.filter(p=>[p.id,p.label].some(x=>x.toLocaleLowerCase().includes(q)))
    list.sort((a,b)=>collator.compare(a.label,b.label)||a.id.localeCompare(b.id))
    rows.replaceChildren(...list.map(p=>projectRow(p,s)))
    table.hidden=!list.length
    empty.hidden=!!list.length
    empty.textContent=data.projects.length?'没有匹配的项目，请尝试其他名称或 ID。':'还没有登记项目。接入项目后可在这里设置权限。'
  }
  search.oninput=drawProjects
  function clearDirectory(){
    query.value=kind.value=search.value=''
    page=0
  }
  function attention(skill){
    const dev=data.releases?.development
    return !skill.ready||!skill.guideOnly&&dev?.changed&&dev.impacted?.includes(skill.id)||
      data.projects.some(p=>p.suspended.includes(skill.id))
  }
  const pageSize=6
  function drawDirectory(focus=false){
    const filter=kind.value,words=query.value.trim().toLocaleLowerCase().split(/\s+/)
    const list=data.skills.filter(s=>{
      const text=[s.id,s.name,s.description,s.provider,s.usage].join(' ').toLocaleLowerCase()
      return words.every(w=>text.includes(w))&&(!filter||
        (filter==='attention'?attention(s):filter==='adapter'?!s.guideOnly:filter==='guide'?s.guideOnly:filter===(s.scope?.mode??'manual')))
    })
    const index=list.findIndex(s=>s.id===selected)
    if(focus&&index>=0)page=Math.floor(index/pageSize)
    const pages=Math.ceil(list.length/pageSize)
    page=Math.max(0,Math.min(page,pages-1))
    const start=page*pageSize,end=Math.min(start+pageSize,list.length)
    const visible=list.slice(start,end)
    if(!visible.some(s=>s.id===selected))selected=visible[0]?.id
    previous.hidden=next.hidden=pages<2
    previous.disabled=!page
    next.disabled=page>=pages-1
    $('#skill-matches').textContent=(pages>1?(start+1)+'–'+end+' / ':list.length===data.skills.length?'共 ':list.length+' / ')+
      (pages>1?list.length:data.skills.length)+' 项'+(pages>1?' · 第 '+(page+1)+' 页':'')
    cards.replaceChildren(...visible.map(skillCard))
    $('#skill-no-match').hidden=!!visible.length
    detail.hidden=!visible.length
    if(current())drawSkill()
    else{scope.render();rows.replaceChildren()}
  }
  query.oninput=kind.onchange=()=>{page=0;drawDirectory()}
  previous.onclick=()=>{page--;drawDirectory()}
  next.onclick=()=>{page++;drawDirectory()}
  $('#skill-reset').onclick=()=>{clearDirectory();drawDirectory();query.focus()}
  function drawSkill(){
    const s=current(),reason=$('#skill-reason')
    drawReleases()
    $('#skill-current').textContent=s.name
    $('#skill-description').textContent=s.description
    $('.skill-help p:last-child').hidden=!!s.guideOnly
    $('.skill-help').open=!!s.guideOnly
    $('#skill-guide').textContent=s.guideOnly?'仅共享这一版文字说明。不会安装脚本、授权执行工具或读取其他项目资料。':guideNote
    $('#skill-usage').textContent=s.usage+(s.worker?' 允许文字委派的项目可查看运行指标。预热或关闭工作进程需另行确认。':'')
    reason.hidden=s.ready&&(s.delegation||s.guideOnly)
    reason.textContent=s.reason||(s.ready?'暂时无法委派，可以授权查看用法。':'技能暂不可用，当前只能停用。')
    scope.render(s)
    drawProjects()
  }
  async function request(change){
    const headers={Authorization:'Bearer '+token}
    if(change)headers['Content-Type']='application/json'
    const res=await fetch('/api/skills',{headers,cache:'no-store',method:change?'POST':'GET',body:change?JSON.stringify(change):undefined})
    if(res.status===403)throw Error('授权已失效，请重新打开记忆中心。')
    if(!res.ok){
      if(change){
        const error=await res.json().catch(()=>({}))
        announce(error.error||'请刷新后重新核对。',true)
        return null
      }
      throw Error('暂时无法读取技能库，请检查本机配置后刷新。')
    }
    try{return await res.json()}catch{throw Error('无法核对本机设置，请刷新后查看最新权限。')}
  }
  function render(result){
    data=result
    if(!current())selected=data.skills[0]?.id
    if(!current())throw Error('还没有可管理的技能。')
    drawDirectory(true)
    work.hidden=false
  }
  async function checkUpdates(){
    if(pending||checking||work.hidden||dialog.open||review.open||scope.active)return
    const previous=data
    checking=true
    try{
      const latest=await request()
      if(!pending&&!dialog.open&&!review.open&&!scope.active&&!panel.hidden&&!masked&&previous===data&&data.revision!==latest.revision){
        render(latest)
        announce('技能库有变更，已刷新版本和项目授权。')
      }
    }catch{
      if(!pending&&!panel.hidden&&previous===data)announce('暂时无法检查更新，请刷新后核对。',true)
    }finally{checking=false}
  }
  async function load(change){
    if(pending||dialog.open||review.open||scope.active)return
    pending=back.disabled=refresh.disabled=work.inert=true
    work.setAttribute('aria-busy','true')
    const policy=change?.action==='policy'
    const scopes=['scope','discardSuggestion','recommend','removeGuide','updateGuide','rollbackGuide'].includes(change?.action)
    announce(change?.action==='recommend'?'正在由 Codex 推荐开放范围，尚未启用技能…':scopes?'正在保存技能设置…':policy?'正在保存自动更新设置…':change?.action?'正在切换稳定版…':change?'正在保存权限…':'正在读取技能库…')
    try{
      const result=await request(change)
      // A rejected revision must be reviewed again, never replay a write.
      const error=notice.textContent
      if(result&&change?.action==='scope'){
        if(!data.skills.some(s=>s.id===change.skill))clearDirectory()
        selected=change.skill
      }
      render(result||await request())
      if(!result){
        announce((scopes?error+' ':policy?'自动更新设置':change.action?'版本切换':'权限变更')+'未获确认，已重新读取本机设置。请核对最新状态后再操作。',true)
        notice.scrollIntoView({block:'nearest'})
      }else if(scopes){
        if(change.action==='recommend'){
          const proposal=data.recommendations.find(r=>r.guide.id===change.guide.id)
          announce('AI 已给出范围建议，确认后才会启用。')
          if(proposal&&!masked)scope.edit(proposal.guide,proposal)
        }else if(['updateGuide','rollbackGuide'].includes(change.action)){
          announce((change.action==='updateGuide'?'文字已更新':'文字已回滚')+'。项目权限和排除项保持不变。')
        }else announce(change.action==='scope'?'开放范围和排除项目已保存。':'已移除。')
      }else if(policy){
        announce(data.releases.policy.enabled?'已开启说明文字自动更新。程序和权限变更仍需本人确认。':'已关闭自动更新。今后只提示版本变化。')
      }else if(change?.action){
        const switched=data.releases?.current===change.version
        const suspended=data.projects.some(p=>p.suspended?.length)
        announce(!switched?'无法确认目标版本，请核对当前稳定版。':
          '稳定版已'+(change.action==='rollback'?'回滚':'更新')+'至 '+short(change.version)+'。'+
          (suspended?'暂停的授权可在下方权限表中管理。':''),!switched||suspended)
        notice.scrollIntoView({block:'nearest'})
      }else if(change){
        announce('权限已保存。该项目的设置为「'+levels[change.access]+'」。'+(change.antigravity?'请重新连接 Antigravity。':''))
        const row=Array.from(rows.children).find(r=>r.dataset.project===change.project)
        if(row){
          const saved=document.createElement('span')
          saved.textContent='已保存'
          row.querySelector('td:last-child').prepend(saved)
        }
      }else announce('')
    }catch(e){
      work.hidden=true
      announce(e instanceof TypeError?'连接已关闭，请重新打开记忆中心核对设置。':e.message,true)
    }finally{
      pending=back.disabled=work.inert=false
      refresh.disabled=busy
      work.removeAttribute('aria-busy')
    }
  }
  return {load,open:openPanel,checkUpdates,setMask,get active(){return !panel.hidden},get busy(){return pending}}
}
