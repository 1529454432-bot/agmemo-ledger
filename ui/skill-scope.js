'use strict'
// All actions here require the full hub. A link can only open the editor.
function createSkillScope({state,save,request,levels}){
  function node(tag,text='',className=''){
    const n=document.createElement(tag)
    if(className)n.className=className
    n.textContent=text
    return n
  }
  function button(label,click,style=''){
    const b=node('button',label,style)
    b.type='button'
    b.onclick=click
    return b
  }
  const launch=node('div','','scope-bar'),add=button('新增文字技能',()=>create(),'scope-button')
  add.id='skill-add'
  const pending=node('div','','scope-suggestions'),box=node('section','','scope-summary')
  const total=node('strong','技能与开放范围'),queue=node('details','','scope-queue'),heading=node('summary')
  const controls=node('nav','','skill-pager'),range=node('span')
  controls.setAttribute('aria-label','待确认技能分页')
  range.setAttribute('aria-live','polite')
  let proposalPage=0
  const pageSize=3
  const previous=button('‹',()=>{proposalPage--;drawSuggestions()})
  const next=button('›',()=>{proposalPage++;drawSuggestions()})
  previous.id='skill-suggestion-previous'
  next.id='skill-suggestion-next'
  previous.setAttribute('aria-label','上一页待确认技能')
  next.setAttribute('aria-label','下一页待确认技能')
  controls.append(range,previous,next)
  queue.append(heading,controls,pending)
  queue.hidden=true
  launch.append(total,add)
  $('.skill-layout').before(launch,queue)
  $('#skill-guide').before(box)
  const modal=node('dialog'),body=node('div','','scope-body'),footer=node('div','','skill-actions')
  modal.id='skill-scope-confirm'
  modal.setAttribute('aria-labelledby','scope-title')
  modal.append(body,footer)
  document.body.append(modal)
  let step=0
  modal.onclose=()=>{if(!modal.open){step++;body.onchange=null;body.replaceChildren();footer.replaceChildren()}}
  function start(title){
    step++
    body.onchange=null
    const heading=node('h2',title)
    heading.id='scope-title'
    body.replaceChildren(heading)
    footer.replaceChildren(button('取消',()=>modal.close()))
  }
  function show(label,read){
    const apply=button(label,()=>{
      if(masked||!modal.open)return
      const payload=read()
      if(payload){
        modal.close()
        save(payload)
      }
    },'scope-button')
    apply.id='scope-apply'
    footer.append(apply)
    if(!modal.open)modal.showModal()
    body.scrollTop=0
    return apply
  }
  function name(rule){
    return rule?.mode==='all'?'所有项目':rule?.mode==='category'?'同类项目 · '+state().categories[rule.category]:'逐项目授权'
  }
  const label=p=>p.label===p.id?p.id:p.label+' · '+p.id
  function drop(skill,proposed){
    const {revision}=state()
    start('移除「'+skill.name+'」？')
    body.append(node('p',proposed?'丢弃本次建议和文字内容，不会启用技能。':'移除共享文字和所有项目的使用权。已经进入对话的内容无法撤回。'))
    show('确认移除',()=>({action:proposed?'discardSuggestion':'removeGuide',skill:skill.id,revision}))
  }
  function create(existing,draft=existing){
    const {revision,advisor}=state()
    start(existing?'更新用法 · '+existing.name:'新增文字技能')
    body.append(node('p',existing?'仅在本机比较文字，不发送给模型。沿用现有开放范围、排除项和单独授权。若用途改变，请新增技能并重新选择开放范围。':
      '录入可分享的操作方法。文字技能不安装代码，也不能使用账号或调用工具。'))
    const inputs={}
    for(const [key,title,min,max,placeholder] of [
      ['id','标识',2,63,'小写英文开头，可含数字和短横线'],
      ['name','技能名称',2,48,'例如 交付前核对'],
      ['description','适用任务',6,120,'说明在哪些场景有用'],
      ['usage','可共享的用法',12,320,'写下具体步骤和使用边界，去掉路径、密钥和项目细节']
    ]){
      const field=node('label',title,'scope-field'),input=node(key==='usage'?'textarea':'input')
      Object.assign(input,{name:key,required:true,minLength:min,maxLength:max,placeholder,autocomplete:'off'})
      if(existing){
        input.value=draft[key]
        input.readOnly=key==='name'||key==='id'
      }
      if(key==='id')input.pattern='[a-z][a-z0-9\\-]{1,62}'
      field.append(input)
      body.append(field)
      inputs[key]=input
    }
    if(!existing)body.append(node('p',advisor?'确认后，本机 Codex 会将名称、适用任务和用法发送给模型，附带类别选项和评分说明。不会发送项目列表或笔记。AI 只给建议，你核对后才生效。':'未找到本机 Codex。请在安装并登录后重新打开。','scope-note'))
    show(existing?'预览更新':'发送并让 AI 推荐',()=>{
      const guide={}
      for(const [key,input] of Object.entries(inputs)){
        if(!input.reportValidity())return
        guide[key]=input.value.trim()
      }
      if(existing){compare(existing,{guide});return}
      return {action:'recommend',revision,guide}
    }).disabled=!existing&&!advisor
  }
  async function compare(s,choice){
    const revision=state().revision,rollback=!!choice.version
    const input={skill:s.id,revision,...choice}
    if(rollback){
      start('核对历史版本 · '+s.name)
      if(!modal.open)modal.showModal()
    }
    const active=++step
    const apply=footer.querySelector('#scope-apply')
    if(apply)apply.disabled=true
    body.querySelector('[role=alert]')?.remove()
    try{
      const plan=await request({action:'previewGuide',...input})
      if(!modal.open||active!==step||masked)return
      if(!plan)throw Error($('#skill-notice').textContent)
      start((rollback?'回滚用法 · ':'核对更新 · ')+s.name)
      body.append(node('p','仅更换文字内容 · 现有 '+plan.enabled+' 个项目启用，'+plan.excluded+' 个项目排除。'+
        (plan.dormant?'另有 '+plan.dormant+' 项等待类别匹配。':'')+'新项目继续沿用当前规则，暂停的权限不恢复。','scope-note'))
      for(const [key,label] of [['description','适用任务'],['usage','用法']]){
        if(plan.before[key]===plan.after[key])continue
        const section=node('section','','guide-diff')
        section.append(node('h3',label),node('small','当前版本'),node('p',plan.before[key]),
          node('small',rollback?'回滚后':'更新后'),node('p',plan.after[key]))
        body.append(section)
      }
      if(!rollback)footer.append(button('返回编辑',()=>create(s,plan.after)))
      show(rollback?'确认回滚':'确认更新',()=>({action:rollback?'rollbackGuide':'updateGuide',...input,confirm:plan.confirm}))
    }catch(e){
      if(!modal.open||active!==step)return
      const err=node('p',e.message||'暂时无法比较版本，请刷新后核对。','scope-error')
      err.setAttribute('role','alert')
      body.append(err)
      err.scrollIntoView({block:'nearest'})
      if(apply)apply.disabled=false
    }
  }
  function history(s){
    const block=node('details')
    block.id='skill-guide-history'
    block.append(node('summary','用法版本历史 · '+s.history.length+' 个可回滚版本'))
    for(const entry of s.history){
      const row=node('div')
      row.append(node('code',entry.version.slice(0,10)),node('small',new Date(entry.at).toLocaleString('zh-CN')+' 替换'),
        button('比较并回滚',()=>compare(s,{version:entry.version})))
      block.append(row)
    }
    return block
  }
  function edit(s,proposal){
    const {revision,projects,categories}=state()
    const rule=proposal?.advice??s.scope??{mode:'manual',category:'',access:'guide'}
    start('开放范围 · '+s.name)
    if(proposal){
      body.append(node('p','AI 建议 · '+name(rule)+'。'+rule.reason,'scope-note'),node('p',s.description),node('p',s.usage))
    }else body.append(node('p','当前设置 · '+name(rule)+'。仅调整排除项会保留其他项目的单独设置。变更默认范围或权限时，会按下方范围重新设置。'))
    const options=node('div','','scope-options')
    function choose(key,title,values,value){
      const label=node('label',title,'scope-field'),list=node('select')
      list.name=key
      for(const [id,text] of Object.entries(values))list.add(new Option(text,id))
      if(value)list.value=value
      label.append(list)
      options.append(label)
      return list
    }
    const mode=choose('mode','开放范围',{all:'所有项目',category:'同类项目',manual:'逐项目授权'},rule.mode)
    const category=choose('category','项目类别',Object.fromEntries(Object.entries(categories).filter(([id])=>id!=='general')),rule.category)
    const access=choose('access','使用权限',s.delegation?{guide:levels.guide,consult:levels.consult}:{guide:levels.guide},rule.access)
    const summary=node('p','','scope-note'),group=node('fieldset','','scope-projects'),list=[]
    group.append(node('legend','勾选要排除的项目'))
    if(projects.length>6){
      const search=node('input','','scope-find')
      search.type='search'
      search.placeholder='按项目名称或 ID 查找'
      search.setAttribute('aria-label','查找排除项目')
      search.oninput=()=>{
        const term=search.value.trim().toLocaleLowerCase()
        for(const {row,p} of list)row.hidden=!label(p).toLocaleLowerCase().includes(term)
      }
      group.append(search)
    }
    for(const p of projects){
      const row=node('label'),exclude=node('input'),status=node('small')
      exclude.type='checkbox'
      exclude.value=p.id
      exclude.disabled=p.status!=='ready'||p.suspended.includes(s.id)
      exclude.checked=exclude.disabled||p.excluded.includes(s.id)
      row.append(exclude,node('bdi',label(p)),status)
      group.append(row)
      list.push({row,exclude,p,status})
    }
    body.append(options,summary,group)
    function draw(){
      const manual=mode.value==='manual'
      category.parentElement.hidden=mode.value!=='category'
      access.parentElement.hidden=manual
      group.hidden=manual
      let enabled=0,excluded=0
      for(const {p,status,exclude} of list){
        const match=mode.value==='all'||p.category===category.value
        const special=s.scope&&mode.value===s.scope.mode&&access.value===s.scope.access&&
          (mode.value!=='category'||category.value===s.scope.category)&&!p.inherited.includes(s.id)&&p.access[s.id]!=='off'
        if((match||special)&&!exclude.checked)enabled++
        if(exclude.checked)excluded++
        status.textContent=categories[p.category]+' · '+(exclude.disabled?'需先核验':exclude.checked?'排除':special?'保留 '+levels[p.access[s.id]]:match?levels[access.value]:'类别不符')
      }
      summary.textContent=manual?'新项目不自动启用。现有继承权限将撤销，单独设置的权限保留。可在项目表中逐项授权。':
        '当前启用 '+enabled+' 个项目，排除 '+excluded+' 个。今后符合范围的项目自动继承。'+
        (access.value==='consult'?'每次发送仍须本人确认。':'只提供文字用法。')+'变更会使未完成的委派失效。'
    }
    body.onchange=draw
    draw()
    show(proposal?'确认并添加':'确认开放范围',()=>({action:'scope',skill:s.id,revision,mode:mode.value,access:access.value,
      category:mode.value==='category'?category.value:'',excluded:mode.value==='manual'?projects.filter(p=>p.excluded.includes(s.id)).map(p=>p.id):list.filter(x=>x.exclude.checked).map(x=>x.p.id)}))
  }
  function drawSuggestions(){
    const list=state().recommendations
    if(queue.hidden&&list.length)queue.open=list.length<=pageSize
    queue.hidden=!list.length
    heading.textContent='待确认的新技能 · '+list.length+' 项'
    const pages=Math.ceil(list.length/pageSize)
    proposalPage=Math.max(0,Math.min(pages-1,proposalPage))
    const start=proposalPage*pageSize,end=Math.min(list.length,start+pageSize)
    controls.hidden=pages<2
    previous.disabled=proposalPage===0
    next.disabled=proposalPage>=pages-1
    range.textContent=(start+1)+'–'+end+' / '+list.length+' 项'
    pending.replaceChildren()
    for(const proposal of list.slice(start,end)){
      const row=node('div'),g=proposal.guide
      row.append(node('strong',g.name+' · 待确认'),node('span','AI 建议 · '+name(proposal.advice)),
        button('核对并排除项目',()=>edit(g,proposal),'scope-button'),button('忽略',()=>drop(g,true)))
      pending.append(row)
    }
  }
  function render(s){
    const data=state()
    total.textContent='技能目录 · '+data.skills.length+' 项'
    drawSuggestions()
    if(!s)return
    const count=data.projects.filter(p=>p.excluded.includes(s.id)).length
    const info=node('div')
    info.append(node('strong',name(s.scope)+(s.scope?' · '+levels[s.scope.access]:'')),
      node('p',(s.scope?'今后符合范围的项目自动继承':'新增项目需单独授权')+' · 已排除 '+count+' 个项目'))
    const open=button('调整范围与排除项目',()=>edit(s),'scope-button')
    open.id='skill-scope-edit'
    open.disabled=!s.ready
    box.replaceChildren(info,open)
    $('#skill-guide-history')?.remove()
    if(s.guideOnly){
      const revise=button('更新用法',()=>create(s),'scope-button')
      revise.id='skill-guide-edit'
      open.className='scope-outline'
      box.append(revise,button('移除技能',()=>drop(s,false)))
      if(s.history?.length)box.after(history(s))
    }
  }
  function focus(id){
    if(id==='add')return create()
    if(id==='access'){
      const zone=state().recommendations.length?queue:launch
      if(zone===queue)queue.open=true
      zone.scrollIntoView({block:'nearest'})
    }else if(!$('#skill-scope-edit').disabled)$('#skill-scope-edit').click()
  }
  return {render,focus,edit,close:()=>modal.close(),get active(){return modal.open}}
}
