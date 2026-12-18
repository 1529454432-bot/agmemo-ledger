'use strict'
// This panel is only served by the local management hub. All visible
// effects come from a revision-bound preview, never from client scores.
function createMigration({root,button,request,render,guard}){
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag)
    if(text!==undefined)node.textContent=text
    if(cls)node.className='migration-'+cls
    return node
  }
  function control(id,text,fn,style){
    const node=el('button',text,style)
    node.type='button'
    node.id='migration-'+id
    node.onclick=()=>{if(!busy)fn()}
    return node
  }
  const phases={pending:'待确认',empty:'分类管理',applied:'已迁移',stale:'需要重新评估'}
  const statuses={auto:'自动收录',approved:'人工收录',review:'待审核',reserve:'备选',low:'不推荐',blocked:'已拦截',local:'项目专属',duplicate:'需要核对'}
  const names={global:'全局记忆',category:'同类共享',local:'项目专属'}
  const dialog=el('dialog'),head=el('div',undefined,'head'),heading=el('h2'),phase=el('span',undefined,'badge')
  const notice=el('p',undefined,'notice'),main=el('div',undefined,'body'),bar=el('div',undefined,'bar')
  const exit=control('close','关闭',close)
  dialog.id='migration-dialog'
  heading.id='migration-heading'
  heading.tabIndex=-1
  dialog.setAttribute('aria-labelledby',heading.id)
  button.setAttribute('aria-haspopup','dialog')
  button.setAttribute('aria-controls',dialog.id)
  notice.setAttribute('role','status')
  notice.setAttribute('aria-live','polite')
  head.append(heading,phase,exit)
  dialog.append(head,notice,main,bar)
  root.append(dialog)
  let data,choices,preview,serial=0,busy=false
  const category=key=>data.categories[key]||'未分类'
  const project=id=>data.projects.find(p=>p.id===id)?.label||id
  const list=ids=>ids?.length?ids.map(project).join('、'):'无'
  const changed=()=>data.projects.filter(p=>choices[p.id]!==p.category)
  const pending=()=>data.migration.phase==='pending'
  const text=(value,cls='note')=>el('p',value,cls)
  function update(state,{open=false}={}){
    const stale=dialog.open&&data?.revision!==state.revision
    data=state
    button.hidden=!state.migration||!state.categories
    if(button.hidden)return close()
    button.textContent=pending()?'确认分类与迁移':'项目分类与迁移'
    if(open&&!dialog.open)show()
    else if(stale){
      reset()
      edit()
      announce('项目或记忆已变化，请按最新内容重新核对。',true)
    }
  }
  function announce(value,warn=false){
    notice.textContent=value
    notice.classList.toggle('migration-warning',warn)
  }
  function reset(){
    preview=null
    serial++
    working(false)
    choices=Object.fromEntries(data.projects.map(p=>{
      const proposal=data.migration.projects.find(x=>x.id===p.id)
      const suggest=pending()||data.migration.phase==='empty'
      const next=suggest&&Object.hasOwn(data.categories,proposal?.suggested)?proposal.suggested:p.category
      return [p.id,next]
    }))
  }
  function show(){
    if(!data?.migration||dialog.open||document.body.classList.contains('masked'))return
    root.hidden=false
    dialog.showModal()
    reset()
    edit()
  }
  function close(clear=false){
    if(clear===true)data=undefined
    serial++
    if(dialog.open)dialog.close()
    root.hidden=true
    working(false)
    choices=preview=null
    main.replaceChildren()
    bar.replaceChildren()
    announce('')
  }
  dialog.oncancel=e=>{
    e.preventDefault()
    if(!busy)close()
  }
  button.onclick=()=>guard(show)
  function frame(label){
    heading.textContent=label
    phase.textContent=phases[data.migration.phase]||'分类管理'
    main.replaceChildren()
    bar.replaceChildren()
    announce('')
    heading.focus({preventScroll:true})
    main.scrollTop=0
    bar.scrollTop=0
  }
  function working(value){
    busy=exit.disabled=main.inert=bar.inert=value
    dialog.setAttribute('aria-busy',String(value))
  }
  function edit(){
    frame('项目分类与历史迁移')
    preview=null
    const {migration,projects,categories}=data
    const lead=el('div',undefined,'section')
    const count=el('span',undefined,'count')
    const next=control('preview','预览变更',()=>send('previewMigration'),'primary')
    const refresh=()=>{
      const n=changed().length
      count.textContent=projects.length+' 个项目 · '+n+' 个分类变动'
      next.disabled=!pending()&&!n
    }
    lead.append(el('h3','核对项目类别'),count)
    main.append(lead,text('同类共享随项目类别变化。未分类项目可以使用全局记忆，不会自动加入同类共享。'))
    if(migration.phase==='stale')main.append(text('原迁移方案已失效，请重新评估后再迁移。仍可单独调整项目类别。','warning'))
    if(migration.phase==='applied'&&!migration.canRollback)
      main.append(text('历史迁移已完成。后续数据发生变化，当前无法一键撤回。'))
    const grid=el('div',undefined,'projects')
    for(const p of projects){
      const suggestion=migration.projects.find(x=>x.id===p.id)
      const group=el('div',undefined,'project')
      const info=el('div'),select=el('select')
      info.append(el('strong',p.label||p.id),el('small','当前 · '+category(p.category)+(p.status==='ready'?'':' · 暂不可用')))
      select.setAttribute('aria-label',(p.label||p.id)+' 的项目类别')
      select.dataset.projectId=p.id
      for(const [key,label] of Object.entries(categories))select.add(new Option(label,key))
      select.value=choices[p.id]
      select.onchange=()=>{
        choices[p.id]=select.value
        group.classList.toggle('migration-change',choices[p.id]!==p.category)
        refresh()
      }
      group.classList.toggle('migration-change',choices[p.id]!==p.category)
      const reason=el('div',undefined,'suggestion')
      if(suggestion?.suggested){
        reason.append(el('strong','建议 · '+category(suggestion.suggested)))
        if(suggestion.reason)reason.append(text(suggestion.reason))
      }else reason.append(text('无分类建议，请按项目用途选择。'))
      group.append(info,reason,select)
      grid.append(group)
    }
    main.append(grid)
    refresh()
    if(pending())main.append(text('下一步会按所选类别计算历史记忆的共享范围。预览不会修改项目或开放记忆。','tip'))
    if(migration.canRollback)bar.append(control('rollback','撤回本次迁移',()=>confirm('rollbackMigration'),'danger'))
    bar.append(control('cancel','暂不处理',close),next)
  }
  function difference(row){
    const current=row.grants??[],next=row.targets??[]
    return {added:next.filter(id=>!current.includes(id)),removed:current.filter(id=>!next.includes(id))}
  }
  function impact(rows){
    let added=0,removed=0
    for(const row of rows){
      const delta=difference(row)
      added+=delta.added.length
      removed+=delta.removed.length
    }
    return '新增 '+added+' 项授权，撤回 '+removed+' 项授权'
  }
  function detail(title,value){
    const line=el('div',undefined,'pair')
    line.append(el('dt',title),el('dd',value))
    return line
  }
  const score=value=>Number.isFinite(value)?value+' 分':'未评分'
  const sum=values=>Array.isArray(values)&&values.length?values.reduce((a,b)=>a+b,0):undefined
  const accepted=row=>['auto','approved'].includes(row.status)
  function label(row){
    if(row.level==='category')return category(row.category)+'共享'
    return names[row.level]||'待定'
  }
  function item(row,accessOnly=false){
    const node=el('details'),head=el('summary'),info=el('div')
    const {added,removed}=difference(row)
    info.append(el('strong',row.title||'未提供可显示的标题'))
    const fields=el('dl')
    if(!accessOnly){
      const old=statuses[row.oldStatus]||'未收录',now=statuses[row.status]||'待核对'
      info.append(el('small',[row.source?.label||row.source?.id,old+' → '+now].filter(Boolean).join(' · ')))
      head.append(info,el('span',score(row.oldScore)+' → '+score(row.score),'score'),el('span',label(row),'level'))
      if(row.summary)fields.append(detail('提炼内容',row.summary))
      fields.append(detail('重新评分','全局 '+score(sum(row.globalScores))+'　同类 '+score(sum(row.categoryScores))))
      if(row.reason)fields.append(detail('判断依据',row.reason))
      if(row.scenarios?.length)fields.append(detail('复用场景',row.scenarios.map(s=>category(s.category)+' · '+s.task).join('，')))
      if(row.boundary)fields.append(detail('适用限制',row.boundary))
    }else head.append(info)
    head.append(el('span','授权 +'+added.length+' / −'+removed.length,'delta'))
    fields.append(detail('原有授权',list(row.grants)),detail('变更后',list(row.targets)))
    if(added.length)fields.append(detail('新增项目',list(added)))
    if(removed.length)fields.append(detail('撤回项目',list(removed)))
    node.append(head,fields)
    return node
  }
  function changes(){
    const wrap=el('details',undefined,'changes')
    const entries=changed()
    wrap.append(el('summary',entries.length+' 个项目将调整类别'))
    for(const p of entries)wrap.append(text((p.label||p.id)+'　'+category(p.category)+' → '+category(choices[p.id])))
    return wrap
  }
  function accessChanges(){
    const rows=preview.accessChanges??[]
    main.append(el('h3','仅调整分类的影响'),text(impact(rows)+'。每条记忆每个接收项目算一项授权。'))
    if(rows.length){
      const list=el('div',undefined,'rows')
      for(const row of rows)list.append(item(row,true))
      main.append(list)
    }
  }
  function totals(rows){
    const box=el('div',undefined,'totals')
    const fields=[['全局记忆',r=>r.level==='global'&&accepted(r)],['同类共享',r=>r.level==='category'&&accepted(r)],
      ['待审核',r=>['review','duplicate'].includes(r.status)],['备选',r=>r.status==='reserve']]
    for(const [key,match] of fields){
      const stat=el('div')
      stat.append(el('strong',rows.filter(match).length),el('span',key))
      box.append(stat)
    }
    return box
  }
  function compare(){
    const rows=preview.rows
    main.append(el('h3','历史记忆迁移后'),totals(rows))
    main.append(text(impact(rows)+'。原先已忽略或已排除的决定仍然有效。','tip'))
    main.append(text('全局记忆适用于所有项目。同类记忆按项目类别共享。新项目符合条件后自动加入，指定排除的项目保留原限制。'))
    const toolbar=el('div',undefined,'section')
    const filter=el('select'),count=el('strong'),results=el('div',undefined,'rows')
    filter.id='migration-filter'
    filter.setAttribute('aria-label','筛选迁移结果')
    const filters=[
      ['全部结果',()=>true],
      ['新增授权',r=>difference(r).added.length],['撤回授权',r=>difference(r).removed.length],
      ['全局记忆',r=>r.level==='global'&&accepted(r)],['同类共享',r=>r.level==='category'&&accepted(r)],
      ['待审核',r=>['review','duplicate'].includes(r.status)],['备选',r=>r.status==='reserve'],
      ['仅项目内',r=>r.level==='local'],['拦截项',r=>r.status==='blocked']
    ]
    for(const [i,[title]] of filters.entries())filter.add(new Option(title,String(i)))
    filter.onchange=()=>{
      const visible=rows.filter(filters[filter.selectedIndex][1])
      count.textContent='逐条对照 · '+visible.length+' / '+rows.length
      results.replaceChildren(...visible.map(row=>item(row)))
      if(!visible.length)results.append(text('没有符合条件的迁移项。'))
    }
    filter.onchange()
    toolbar.append(count,filter)
    main.append(toolbar,text('展开每一项可查看两套评分、适用条件和具体授权项目。未通过审核或检查的内容不会自动共享。'),results)
  }
  function review(){
    frame('预览分类与授权变更')
    main.append(changes())
    if(pending())compare()
    if(changed().length)accessChanges()
    bar.append(control('edit','调整分类',edit))
    if(changed().length)bar.append(control('categories',pending()?'只保存分类':'保存分类',()=>confirm('categories'),pending()?'':'primary'))
    if(pending())bar.append(control('migrate','确认分类与迁移',()=>confirm('migrate'),'primary'))
  }
  function confirm(action){
    const undo=action==='rollbackMigration',all=action==='migrate'
    frame(undo?'撤回本次迁移？':all?'确认分类并迁移历史记忆？':'仅保存项目分类？')
    if(undo){
      main.append(text('将恢复迁移前的项目分类、记忆条目和授权。此操作会改变项目可召回的内容。','warning'))
    }else{
      if(all)main.append(totals(preview.rows))
      const rows=all?preview.rows:preview.accessChanges??[]
      main.append(text('调整 '+changed().length+' 个项目的类别，'+impact(rows)+'。','warning'))
      if(changed().length)main.append(changes())
      if(all){
        main.append(text('全局记忆默认向所有项目开放，同类共享记忆默认向指定类别开放。新接入的项目也会按此规则继承权限。'))
        main.append(text('迁移后若再更改分类、记忆或授权，一键撤回可能无法使用。'))
      }else main.append(text('只更新分类和由分类决定的访问权。历史记忆保留当前收录状态。'))
    }
    main.append(text('项目原始笔记和技能执行权限保持不变。已经进入对话的内容无法撤回。'))
    bar.append(control('back',undo?'取消':'返回预览',undo?edit:review),
      control('apply',undo?'确认撤回':all?'应用分类并迁移':'确认只保存分类',()=>send(action),undo?'danger':'primary'))
  }
  function finish(action){
    frame(action==='rollbackMigration'?'已撤回迁移':action==='migrate'?'已迁移历史记忆':'已保存项目分类')
    main.append(text(action==='rollbackMigration'?'已恢复迁移之前的项目分类、记忆条目和授权。':
      action==='migrate'?'项目分类与历史记忆的授权已按预览更新，可以返回共享记忆中心查看结果。':
      '与项目类别关联的共享范围已更新。','tip'))
    if(pending())main.append(text('历史记忆尚未迁移，可重新预览并确认。'))
    if(data.migration.canRollback)bar.append(control('rollback','撤回本次迁移',()=>confirm('rollbackMigration'),'danger'))
    if(pending())bar.append(control('continue','继续核对迁移',edit))
    bar.append(control('done','完成',close,'primary'))
  }
  async function send(action){
    if(busy||!dialog.open||!data)return
    const current=++serial,check=action==='previewMigration'
    const change={action,revision:data.revision}
    if(action!=='rollbackMigration'){
      change.categories={...choices}
      if(!check)change.confirm=preview.confirm
    }
    working(true)
    announce(check?'正在计算授权变化…':'正在核对并应用变更…')
    try{
      const next=await request(change)
      if(current!==serial||!dialog.open)return
      if(next.rejected)throw Error(next.reason||'需要重新核对项目和授权。')
      if(check){
        if(next.revision!==data.revision||next.migration?.phase!==data.migration.phase||
          !/^[a-f0-9]{64}$/u.test(next.migration?.confirm)||!Array.isArray(next.migration.rows))
          throw Error('预览已过期或不完整，请刷新后重试。')
        preview=next.migration
        review()
      }else{
        data=next
        reset()
        render(next)
        if(dialog.open)finish(action)
      }
    }catch(error){
      if(current!==serial||!dialog.open)return
      frame('暂时无法确认变更')
      const reason=error instanceof TypeError?'连接已关闭。':error.message
      announce(reason,true)
      main.append(text('请关闭此窗口并刷新共享记忆中心，核对最新分类和授权后再操作。'))
      bar.append(control('done','关闭',close))
    }finally{
      if(current===serial)working(false)
    }
  }
  return {update,close}
}
