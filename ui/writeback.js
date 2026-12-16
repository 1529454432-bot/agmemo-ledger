'use strict'
const writebackPanel=(()=>{
  const statuses={missed:'疑似漏记',review:'待复核',saved:'已保存',exists:'已存在',skipped:'无需记录',blocked:'已禁止',unknown:'状态未知'}
  const labels={retrospective:'阶段复查发现可能遗漏的成果',verified:'项目依据',test:'测试通过',testFailure:'测试未通过，原因待查',rootCause:'报告已复现问题或定位根因',
    choice:'已明确采纳的决定',milestone:'报告完成一项成果',evidence:'验证依据待核对',conflict:'发现相近记录',limit:'本轮写回已达上限',
    interrupted:'任务中断',incomplete:'缺少最终回执',manual:'已人工处理',rule:'按项目规则复核'}
  const caps={signals:'含测试结果检查',receipts:'仅检查写回回执',legacy:'缺少工具回调',unknown:'无法读取配置',unverified:'未发现项目配置'}
  const box=(cls,...nodes)=>el('div',cls,...nodes)
  const row=(...nodes)=>box('org-flex',...nodes)
  const gap=()=>el('span','spacer')
  const caption=text=>el('small','org-caption',text)
  const tag=key=>el('span','wb-tag wb-'+key,statuses[key])
  const muted=text=>el('p','org-muted',text)
  const payload=body=>({op:'writeback',request:JSON.stringify(body)})
  const actionable=(r,x)=>r.closed&&['missed','review'].includes(r.status)&&['missed','review'].includes(x.status)
  let page='pending',filterBy=''
  function open(tab){
    page=tab||(data.writeback.pending?'pending':'all')
    group='diagnostics'
    search.value=''
    filterBy=''
    nav.classList.remove('expanded')
    document.body.classList.remove('reading')
    render()
    $('#workspace').scrollTop=0
  }
  function backfill(item,topic){
    const target=el('select','org-select')
    for(const key of ['progress','mistakes'])target.append(new Option(kinds[key],key))
    if(item){target.value=item.target;target.disabled=true}
    const form=[muted('只补录可复核的新成果。请核查项目文件，写明验证方法、适用条件和实际结果。')]
    if(topic)form.push(el('p','wb-note sensitive',topic.summary))
    const selector=kind=>{
      const input=el('select','org-select')
      for(const k of ['verified','limitation','hypothesis','open'])input.append(new Option(states[k],k))
      input.value=kind
      const verify=el('input')
      verify.maxLength=180
      verify.placeholder='如何验证这项推测'
      const method=el('label','org-input wb-method','核实方法',verify)
      input.onchange=()=>{method.hidden=input.value!=='hypothesis'}
      input.onchange()
      return {input,method,value:()=>({kind:input.value,...method.hidden?{}:{verify:verify.value.trim()}})}
    }
    const main=selector('verified')
    form.push(box('org-fields',el('label','org-input','写入位置',target),el('label','org-input','主结论分类',main.input)))
    const fields={}
    for(const [key,title,limit,hint] of [
      ['title','标题',64,'用一句话标明主题'],['summary','主结论',420,'写明条件、过程和实际观察。局限与推测可另加一项。'],
      ['source','依据名称',120,'例如，边界条件对照表'],['ref','项目内文件',220,'例如，docs/checks.md']
    ]){
      const field=el(key==='summary'?'textarea':'input')
      field.maxLength=limit
      field.placeholder=hint
      field.autocomplete='off'
      fields[key]=field
      form.push(el('label','org-input',title,field))
      if(key==='summary')form.push(main.method)
    }
    const extra=box('wb-claims'),parts=new Map()
    const add=button('添加分项结论',()=>{
      if(parts.size>=5)return
      const part=selector('limitation'),field=el('input')
      field.maxLength=300
      field.placeholder='与主结论共用同一份依据'
      const remove=button('移除',()=>{
        parts.delete(panel)
        panel.remove()
        add.disabled=false
      },'org-text')
      const panel=box('wb-claim',row(el('label','org-input','分项分类',part.input),gap(),remove),
        el('label','org-input','分项内容',field),part.method)
      parts.set(panel,()=>({...part.value(),text:field.value.trim()}))
      extra.append(panel)
      add.disabled=parts.size>=5
      field.focus()
    },'outline')
    form.push(extra,row(add,caption('最多 5 项，结论与核实方法共 1200 字')))
    const preview=()=>{
      const entry={target:target.value,...main.value()}
      if(parts.size)entry.claims=[...parts.values()].map(read=>read())
      for(const [key,input] of Object.entries(fields))entry[key]=input.value.trim()
      review(payload({action:'record',id:item?.id,entry}),show)
    }
    const show=()=>modal(item?'核对并补录成果':'补录历史成果',form,[cancel(),button('预览补录',preview,'primary')])
    show()
  }
  function rules(){
    const values=data.writeback.settings
    const number=(value,max)=>{
      const input=el('input')
      input.type='number';input.min='1';input.max=String(max);input.required=true;input.value=value
      return input
    }
    const check=on=>{
      const input=el('input')
      input.type='checkbox';input.checked=on
      return input
    }
    const max=number(values.maxEntries,5),ttl=number(values.taskMinutes,1440)
    const progress=check(values.reviewOnly.includes('progress')),mistakes=check(values.reviewOnly.includes('mistakes'))
    const audit=check(values.auditEnabled)
    const content=[box('org-fields',el('label','org-input','单轮上限（1–5 项）',max),
      el('label','org-input','空闲时限（分钟）',ttl)),
      muted('勾选后，此类成果只进入待复核列表。长期补录需你核实项目依据并确认。'),
      el('label','org-check',progress,'进展仅人工复核'),el('label','org-check',mistakes,'失败与修复仅人工复核'),
      el('label','org-check',audit,'允许单次独立模型复核'),
      muted('独立复核不会主动运行。需在终端指定模型指纹，核对将发送的摘要后另行确认。模型只提供建议。')]
    const apply=()=>{
      if(!max.reportValidity()||!ttl.reportValidity())return
      const reviewOnly=['progress','mistakes'].filter((k,i)=>[progress,mistakes][i].checked)
      review(payload({action:'settings',values:{maxEntries:max.valueAsNumber,taskMinutes:ttl.valueAsNumber,
        reviewOnly,auditEnabled:audit.checked}}),show)
    }
    const show=()=>modal('写回与复核设置',content,[cancel(),button('预览变更',apply,'primary')])
    show()
  }
  const metrics={falseBlock:'误拦截率',missed:'漏记率',lowValue:'低价值比例'}
  const questions={falseBlock:'本轮有误拦截吗？',missed:'本轮有漏记吗？',lowValue:'这条记忆价值较低吗？'}
  function rating({metric,id,value}){
    const choose=v=>review(payload({action:'rate',metric,id,value:v}))
    const control=row(caption(questions[metric]),gap())
    control.classList.add('wb-rate')
    for(const [label,v] of [['是',true],['否',false]]){
      const action=button(label,()=>choose(v),'org-text')
      action.setAttribute('aria-pressed',String(v===value))
      action.disabled=v===value
      control.append(action)
    }
    if(value!==null)control.append(button('撤销',()=>choose(null),'org-text'))
    return control
  }
  function quality(w){
    const boxScore=box('org-box org-control',el('h2','','人工抽评'),caption('近 24 小时 · 当前可见的已结束回执'))
    for(const [key,label] of Object.entries(metrics)){
      const {rate,positive,eligible,reviewed}=w.quality[key]
      const score=rate===null?'未评估':(100*rate).toLocaleString('zh-CN',{maximumFractionDigits:1})+'%'
      boxScore.append(box('org-line',el('span','',label),el('b','',score)),
        caption(positive+' 项确认 · 已评 '+reviewed+' / '+eligible))
    }
    boxScore.append(muted('误拦截只统计实际拒绝的轮次，漏记按可评轮次，低价值按已存条目。比例仅基于手动评价。'))
    if(page!=='all')boxScore.append(button('去近期回执评价',()=>open('all'),'outline'))
    return boxScore
  }
  function eventCard(r,topic,items){
    const panel=box('wb-event org-box')
    const meta=[clients[r.client],stamp(r.at),r.continued?'连续任务 · 第 '+r.step+' 步':categories[r.category]]
    if(r.layer)meta.push(layers[r.layer])
    if(!r.closed)meta.push('尚未完成收尾')
    panel.append(row(caption(meta.join('  ·  ')),gap(),tag(!r.closed&&r.status==='skipped'?'unknown':r.status)))
    if(topic)panel.append(el('p','wb-note sensitive',topic.summary))
    if(r.refusal)panel.append(caption('拒绝回执 · AM_'+r.refusal))
    if(items.length===0)panel.append(muted(!r.closed?'仍在等待收尾回调。':({
      blocked:'本轮受权限或隐私规则限制。',unknown:'缺少完整的客户端回执，无法确认写回结果。',
      skipped:'本轮没有发现需要长期保存的新成果。'
    })[r.status]||'本轮未收到独立的成果回执。'))
    for(const item of items){
      const v=data.versions.find(x=>x.id===item.version)
      const body=box('wb-info',el('h3',v?'sensitive':'',v?.title||labels[item.reason]),caption(kinds[item.target]+' · '+statuses[item.status]))
      if(item.risks?.length){
        const details=el('details','wb-warnings',el('summary','',(item.status==='saved'?'已复核':'核对提示')+' · '+item.risks.length+' 项'))
        for(const code of item.risks)details.append(muted(data.writeback.riskLabels[code]))
        body.append(details)
      }
      const line=box('wb-item',el('span','wb-point wb-'+item.status),body)
      const actions=row()
      if(v)actions.append(button('查看版本',()=>organizer.version(v),'org-text'))
      if(actionable(r,item)&&!data.writeback.cacheUnavailable){
        actions.append(button('无需记录',()=>review(payload({action:'dismiss',id:item.id})),'org-text'))
        if(['progress','mistakes'].includes(item.target)){
          actions.append(button('核对并补录',()=>backfill(item,topic),'outline'))
        }else body.append(muted('决定和偏好需要用户明确表达，不能根据临时话题补录。'))
      }
      if(actions.childNodes.length)line.append(actions)
      panel.append(line)
      const sample=r.samples?.find(x=>x.metric==='lowValue'&&x.id===item.id)
      if(page==='all'&&sample)panel.append(rating(sample))
    }
    if(page==='all')for(const sample of r.samples??[])if(sample.metric!=='lowValue')panel.append(rating(sample))
    return panel
  }
  function aside(w){
    const setup=box('org-box org-control',row(el('h2','','当前规则'),gap(),button('项目类别',categorySettings,'org-text','rules')))
    setup.append(row(el('strong','',categories[data.category]),caption(modes[data.cache.mode])),
      muted('同一任务空闲 '+w.settings.taskMinutes+' 分钟后结束。每轮最多保存 '+w.settings.maxEntries+' 项独立成果。'))
    const scope=w.cacheUnavailable?'临时缓存不可用。当前仅显示会话回执，恢复缓存访问后可处理线索。':data.cache.mode==='strict'?
      '严格模式关闭临时缓存。这里只显示最近 24 小时的会话回执。':
      '短期 '+data.cache.retention.shortDays+' 天，最多 '+data.cache.limits.short+' 条。阶段摘要 '+data.cache.retention.stageDays+' 天，最多 '+data.cache.limits.stage+' 条。这里只显示需复核的线索。'
    if(w.settings.reviewOnly.length)setup.append(muted('仅人工复核 · '+w.settings.reviewOnly.map(x=>kinds[x]).join('、')))
    if(w.settings.auditEnabled)setup.append(muted('独立模型复核可用，需要在本机终端单独确认。'))
    setup.append(muted(scope),row(button('复核设置',rules,'outline','rules'),button('缓存设置',settings,'outline','shield')))
    const hosts=box('org-box org-control',el('h2','','客户端配置'))
    for(const [key,label] of Object.entries(clients))hosts.append(row(el('b','',label),gap(),caption(caps[w.capabilities[key]])))
    hosts.append(muted('此处检查项目配置。钩子是否已获批准、客户端是否实际执行，请结合回执核对。'),button('会话统计',diagnostics,'outline','pulse'))
    return box('org-rail',quality(w),setup,hosts)
  }
  function draw(){
    const w=data.writeback
    search.disabled=false
    search.placeholder='搜索客户端、状态或成果线索'
    const back=button('返回记忆库',()=>{group='all';search.value='';render()},'org-text','back')
    const tabs=box('org-tabs')
    for(const [key,text] of [['pending','待复核'],['all','近期回执']]){
      const b=button(text,()=>open(key))
      b.setAttribute('aria-current',String(key===page))
      if(key==='pending')b.append(el('span','org-count',String(w.pending)))
      tabs.append(b)
    }
    const head=box('org-head',row(el('h1','','写回诊断'),gap(),back),tabs)
    const list=box('org-list')
    const info=row(el('h2','',page==='pending'?'待核对的成果':'本项目回执'),gap())
    if(page==='all'){
      const pick=el('select','wb-select')
      pick.setAttribute('aria-label','按写回状态筛选')
      pick.append(new Option('全部状态',''))
      for(const [key,label] of Object.entries(statuses))pick.append(new Option(label,key))
      pick.value=filterBy
      pick.onchange=()=>{filterBy=pick.value;draw()}
      info.append(pick)
    }
    info.append(button('补录历史成果',()=>backfill(),'primary'))
    list.append(info,muted(page==='pending'?'系统已合并短期和阶段线索。请核对事实与来源，确认后才会写入长期笔记。':'显示最近 24 小时的任务及仍在保留期内的待复核线索。'))
    const query=search.value.trim().toLowerCase()
    let count=0
    for(const r of w.recent){
      const items=page==='pending'?r.items.filter(x=>actionable(r,x)):r.items
      if(page==='pending'&&!items.length)continue
      if(filterBy&&filterBy!==r.status&&!items.some(x=>x.status===filterBy))continue
      const topic=data.recent.find(x=>x.id===r.topicId)
      const values=[clients[r.client],categories[r.category],topic?.summary,statuses[r.status],...items.flatMap(x=>
        [kinds[x.target],statuses[x.status],labels[x.reason],data.versions.find(v=>v.id===x.version)?.title])]
      if(!values.join(' ').toLowerCase().includes(query))continue
      list.append(eventCard(r,topic,items))
      count++
    }
    if(!count)list.append(empty(query||filterBy?'没有匹配的记录':page==='pending'?'暂无待复核成果':'暂无会话回执',
      query||filterBy?'可以换个关键词或清除筛选。':'客户端完成项目任务后，这里会显示回执和复核结果。'))
    $('#workspace').replaceChildren(box('org-wrap wb-wrap',head,box('org-content org-columns',list,aside(w))))
  }
  return {open,render:draw,rules}
})()
