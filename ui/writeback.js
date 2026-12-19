'use strict'
const writebackPanel=(()=>{
  const statuses={missed:'疑似漏记',review:'待复核',saved:'已保存',exists:'已存在',skipped:'无需记录',blocked:'已拦截',unknown:'回执不完整',
    interrupted:'无写回记录',open:'等待收尾',partial:'部分成功',isolated:'已隔离',covered:'已有相同记忆',clue:'仅线索'}
  const labels={retrospective:'阶段复查发现可能遗漏的成果',verified:'项目依据',test:'测试通过',testFailure:'测试未通过，原因待查',rootCause:'报告已复现问题或定位根因',
    choice:'已明确采纳的决定',milestone:'报告完成一项成果',evidence:'验证依据待核对',conflict:'发现相近记录',limit:'本轮写回已达上限',
    scope:'尚未确认长期适用范围',pending:'等待预览或写回',preflight:'预检需要进一步核对',interrupted:'任务中断',incomplete:'缺少最终回执',manual:'已人工处理',rule:'按项目规则复核'}
  const caps={signals:'含测试结果检查',receipts:'仅检查写回回执',legacy:'缺少工具回调',unknown:'无法读取配置',unverified:'未发现项目配置'}
  const origins={original:'候选原稿',recovered:'依据摘要重拟',missing:'缺少候选正文',demo:'体验示例'}
  const box=(cls,...nodes)=>el('div',cls,...nodes)
  const row=(...nodes)=>box('org-flex',...nodes)
  const gap=()=>el('span','spacer')
  const caption=text=>el('small','org-caption',text)
  const tag=key=>el('span','wb-tag wb-'+key,statuses[key])
  const muted=text=>el('p','org-muted',text)
  const textOf=v=>highlight(String(v??''))
  const payload=body=>({op:'writeback',request:JSON.stringify(body)})
  const sourceHint='可填写项目内相对路径，也可在末尾加 #L12-L20，引用能独立支持结论的完整行段。请保留必要上下文。'
  const topicFor=r=>r.isolation||r.refusal==='SENSITIVE_RECORD'||r.items.some(i=>i.review?.protected)?undefined:data.recent.find(x=>x.id===r.topicId)
  const actionable=(r,x)=>r.closed&&['missed','review'].includes(r.status)&&['missed','review'].includes(x.status)&&x.inbox!=='covered'
  const itemStatus=x=>x.inbox==='covered'?'covered':x.inbox==='clues'?'clue':x.status
  const reason=(r,x)=>r.closed&&x.reason==='pending'?'收尾时未收到最终写回结果':labels[x.reason]
  const quiet=r=>!r.items.length&&!r.refusal&&!r.help&&!r.failures?.length
  const turnStatus=r=>{
    if(r.status==='unknown'&&quiet(r)){
      if(r.closed&&r.activity==='interrupted')return 'interrupted'
      if(!r.closed&&r.activity==='open')return 'open'
    }
    if(!r.closed&&r.status==='skipped')return 'unknown'
    if(!r.closed||r.items.some(i=>i.inbox==='drafts'))return r.status
    if(r.items.some(i=>i.inbox==='clues'))return 'clue'
    if(r.items.some(i=>i.inbox==='covered'))return r.items.some(i=>i.status==='saved')?'saved':'covered'
    return r.status
  }
  const isScopeItem=(r,item)=>!r.refusal&&item.preflight==='scope'&&data.writeback.privacy?.effective?.ambiguous==='ask'
  let page='pending',filterBy='',queueFilter='',destination=null,preferenceList=''
  const deferred=new Set()
  function open(tab,fromLink=null){
    destination=fromLink
    const w=data.writeback
    page=tab||((w.inbox?.drafts??w.pending)?'pending':w.preferences?.length?'preferences':w.inbox?.clues?'pending':'all')
    if(page==='preferences')preferenceList=''
    if(page==='all')healthRequest=null
    queueFilter=''
    group='diagnostics'
    search.value=''
    filterBy=''
    nav.classList.remove('expanded')
    document.body.classList.remove('reading')
    render()
    $('#workspace').scrollTop=0
    if(fromLink!==null){
      const target=document.querySelector('.wb-arrival .wb-target, .wb-arrival.wb-target, .wb-link-notice')
      if(!target)return
      target.tabIndex=-1
      target.focus({preventScroll:true})
      const bounds=target.getBoundingClientRect()
      if(bounds.top>window.innerHeight-160)target.scrollIntoView({block:'start'})
      target.classList.add('wb-pulse')
    }
  }
  function jumpToReview(id){
    deferred.delete(id)
    open('pending')
    const card=document.getElementById('review-'+id)
    if(card){
      const parent=card.closest('details.wb-turn')
      if(parent)parent.open=true
      card.scrollIntoView({behavior:'smooth',block:'center'})
      card.classList.add('wb-focus')
      setTimeout(()=>card.classList.remove('wb-focus'),1800)
    }
  }
  function backfill(item,topic,initial){
    const target=el('select','org-select')
    const chosenTarget=initial?.target||item?.target
    const targetKeys=['progress','mistakes']
    if(chosenTarget&&!targetKeys.includes(chosenTarget))targetKeys.push(chosenTarget)
    for(const key of targetKeys)target.append(new Option(targetName(key)||key,key))
    if(chosenTarget){target.value=chosenTarget;if(item)target.disabled=true}
    const form=[muted(initial?'可调整标题、正文、分项结论和来源，预览确认后再写入长期笔记。':'只补录可复核的新成果。请核查项目文件，写明验证方法、适用条件和实际结果。')]
    if(topic)form.push(el('p','wb-note sensitive',topic.summary))
    const selector=(kind='verified',initialVerify='')=>{
      const input=el('select','org-select')
      const kindKeys=['verified','limitation','hypothesis','open']
      if(kind&&!kindKeys.includes(kind))kindKeys.push(kind)
      for(const k of kindKeys)input.append(new Option(states[k]||k,k))
      input.value=kind||'verified'
      const verify=el('input')
      verify.maxLength=180
      verify.placeholder='如何验证这项推测'
      verify.autocomplete='off'
      verify.value=initialVerify||''
      const method=el('label','org-input wb-method','核实方法',verify)
      input.onchange=()=>{method.hidden=input.value!=='hypothesis'}
      input.onchange()
      return {input,method,value:()=>({kind:input.value,...method.hidden?{}:{verify:verify.value.trim()}})}
    }
    const main=selector(initial?.kind||'verified',initial?.verify||'')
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
      if(initial&&initial[key]!=null)field.value=String(initial[key])
      fields[key]=field
      form.push(el('label','org-input',title,field))
      if(key==='summary')form.push(main.method)
      if(key==='ref')form.push(caption(sourceHint))
    }
    const extra=box('wb-claims'),parts=new Map()
    const addPart=(claim,shouldFocus=false)=>{
      if(!claim&&parts.size>=5)return
      const part=selector(claim?.kind||'limitation',claim?.verify||'')
      const field=el('input')
      field.maxLength=300
      field.placeholder='与主结论共用同一份依据'
      field.autocomplete='off'
      field.value=claim?.text??claim?.summary??''
      const remove=button('移除',()=>{
        parts.delete(panel)
        panel.remove()
        add.disabled=parts.size>=5
      },'org-text')
      const panel=box('wb-claim',row(el('label','org-input','分项分类',part.input),gap(),remove),
        el('label','org-input','分项内容',field),part.method)
      parts.set(panel,()=>({...part.value(),text:field.value.trim()}))
      extra.append(panel)
      add.disabled=parts.size>=5
      if(shouldFocus)field.focus()
    }
    const add=button('添加分项结论',()=>addPart(null,true),'outline')
    if(Array.isArray(initial?.claims))for(const c of initial.claims)addPart(c,false)
    form.push(extra,row(add,caption('最多 5 项，结论与核实方法共 1200 字')))
    const preview=()=>{
      const entry={target:target.value,...main.value()}
      if(parts.size)entry.claims=[...parts.values()].map(read=>read())
      for(const [key,input] of Object.entries(fields))entry[key]=input.value.trim()
      review(payload({action:'record',id:item?.id,entry}),show)
    }
    const heading=initial?'修改候选内容':'手动新增成果'
    const submitLabel=initial?'预览保存':'预览补录'
    const show=()=>modal(heading,form,[cancel(),button(submitLabel,preview,'primary')])
    show()
  }
  const yn=[[true,'开启'],[false,'关闭']]
  const policies=[
    ['maxCorrections','单项预检修正',[[0,'关闭'],[1,'最多 1 次'],[2,'最多 2 次']],'仅在正式写回前有效。每次修改后都要重新预检。'],
    ['semanticReview','智能体复核事实归因',yn,'允许核对原始依据，移除未经确认的用户归因。不会自动调用外部模型。'],
    ['ambiguous','未确认的适用范围',[['ask','由我确认'],['skip','跳过']],'仅本次任务、项目约定和本项目个人偏好分开处理。'],
    ['conventions','项目约定',yn,'明确采纳后写入本项目决策，标注为项目约定。'],
    ['paths','本机路径',[['redact','允许脱敏修正'],['block','直接拦截']],'仅含本机路径时，先移除路径再判断输入意图。候选正文仍需移除路径，依据须用项目内相对路径。直接拦截会禁止含本机路径的输入写回。'],
    ['contacts','联系方式',[['review','仅人工复核'],['block','直接拦截']],'疑似邮箱、电话不保留原值。复核时只能手动补充脱敏事实。'],
    ['research','研究参数与过程提取',yn,'适用于研究类项目的后续临时摘要。关闭后保留原有摘要，缓存模式单独设置。']
  ]
  function privacy(){
    const {defaults,overrides}=data.writeback.privacy
    const tabs=box('wb-toggle'),list=box('wb-policies'),info=muted('')
    const choices={project:{...overrides},default:{...defaults}}
    let scope='project'
    const apply=button('预览变更',()=>review(payload({action:'privacy',scope,values:choices[scope]}),show),'primary')
    function changed(){
      const before=scope==='project'?overrides:defaults
      apply.disabled=policies.every(([key])=>(choices[scope][key]??null)===(before[key]??null))
    }
    function select(key){
      scope=key
      for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.value===scope))
      info.textContent=key==='project'?'仅对当前项目生效。选择「跟随默认」可取消该项覆盖。':
        '只更改跟随默认的选项，也适用于今后新项目。确认前会列出受影响的项目数。'
      list.replaceChildren()
      for(const [field,label,options,description] of policies){
        const pick=el('select','org-select')
        pick.name=field
        pick.setAttribute('aria-label',label)
        if(scope==='project')pick.append(new Option('跟随默认 · '+options.find(([value])=>value===defaults[field])[1],'null'))
        for(const [value,text] of options)pick.append(new Option(text,JSON.stringify(value)))
        pick.value=JSON.stringify(choices[scope][field]??null)
        pick.onchange=()=>{choices[scope][field]=JSON.parse(pick.value);changed()}
        list.append(el('label','wb-policy',box('wb-description',el('b','',label),caption(description)),pick))
      }
      changed()
      $('#dialogbody').scrollTop=0
    }
    for(const [key,label] of [['project','当前项目'],['default','本机默认']]){
      if(key==='default'&&!projectRoute)continue
      const tab=button(label,()=>select(key))
      tab.value=key
      tabs.append(tab)
    }
    const boundary=box('wb-boundary',el('strong','','始终保护'),
      muted('凭据、密钥、跨项目写入及用户明确禁止的内容不能放行。更改设置不会重试已拒绝的请求。'))
    const content=[tabs,info,list,boundary]
    if(!projectRoute)content.push(muted('从记忆中心打开任一项目即可管理本机默认。'))
    const show=()=>modal('隐私与写入设置',content,[cancel(),apply])
    select(scope)
    show()
  }
  const scopes={task:'仅本次任务',convention:'项目约定',profile:'本项目个人偏好',sharedProfile:'全局个人偏好'}
  function chooseScope(item){
    const entry=item.review?.entry
    const options=box('wb-scope'),fields=box('wb-scope-fields')
    let choice='task'
    const inputs={}
    for(const [key,label,size,hint] of [['title','标题',64,'为约定或偏好起个简短名称'],
      ['summary','确认内容',420,'明确适用范围和希望长期保留的内容，至少 12 字'],
      ['source','依据名称',120,'例如，图注校对样例'],['ref','项目内文件',220,'例如，docs/checks.md']]){
      const input=el(key==='summary'?'textarea':'input')
      input.name=key;input.maxLength=size;input.required=true;input.placeholder=hint;input.autocomplete='off'
      if(entry&&entry[key]!=null)input.value=String(entry[key])
      fields.append(el('label','org-input',label,input))
      if(key==='ref')fields.append(caption(sourceHint))
      inputs[key]=input
    }
    const notes={task:'结束这条复核，不写入长期笔记。',convention:'加入项目决策，适用于当前项目的后续任务。',profile:'只在本项目使用，正文中不要写跨项目要求。',
      sharedProfile:'在正文中明确适用于所有项目。先保存偏好，按设置参加共享评估，通过后可向所有项目开放。'}
    for(const [key,label] of Object.entries(scopes)){
      if(key==='convention'&&!data.writeback.privacy.effective.conventions)continue
      if(key==='sharedProfile'&&item.target!=='profile')continue
      const radio=el('input')
      radio.type='radio';radio.name='scope';radio.checked=key==='task'
      radio.onchange=()=>{choice=key;fields.hidden=key==='task'}
      options.append(el('label','option',radio,el('b','',label),el('small','',notes[key])))
    }
    fields.hidden=true
    const preview=()=>{
      const request={action:'scope',id:item.id,choice}
      if(choice!=='task'){
        request.entry={target:choice==='sharedProfile'?'profile':choice,kind:'request'}
        for(const [key,input] of Object.entries(inputs)){
          if(!input.reportValidity())return
          request.entry[key]=input.value.trim()
        }
      }
      review(payload(request),show)
    }
    const intro=[muted('本轮未确认长期采纳。请选择用途并独立核实内容，临时话题不代表授权。')]
    if(entry)intro.push(caption('已填入候选内容，选择长期保留范围后可核对修改。'))
    const show=()=>modal('选择适用范围',[...intro,options,fields],[cancel(),button('预览选择',preview,'primary')])
    show()
  }
  const targetName=key=>key==='convention'?scopes.convention:kinds[key]
  const stageNames={preview:'预览',confirm:'确认',preflight:'预检'}
  const outcomes={ready:'预检通过',revise:'等待修正',review:'人工复核',scope:'待确认范围',exists:'已有记录',blocked:'预检拦截'}
  function reasonCard(h,stage,compact=false){
    const details=el('details','wb-help',el('summary','',stage+' · AM_'+h.code+(h.field?' · '+h.field:'')))
    details.open=!compact
    details.append(el('p','',h.reason),muted(h.action))
    const actions=row()
    if(h.route==='privacy'||h.route==='scope')actions.append(button('隐私与写入设置',privacy,'org-text','shield'))
    if(h.route==='rules')actions.append(button('复核设置',rules,'org-text','rules'))
    if(h.route==='client')actions.append(button('会话统计',diagnostics,'org-text','pulse'))
    const more=el('details','wb-english',el('summary','','English'),muted(h.reasonEn+' '+h.actionEn))
    more.lang='en'
    actions.append(gap(),more)
    details.append(actions)
    return details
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
    const unlimited=check(values.maxEntries===0)
    const max=number(values.maxEntries||'',Number.MAX_SAFE_INTEGER),ttl=number(values.taskMinutes,1440)
    max.placeholder='输入正整数'
    max.disabled=unlimited.checked
    unlimited.onchange=()=>{
      max.disabled=unlimited.checked
      if(!max.disabled)max.focus()
    }
    const progress=check(values.reviewOnly.includes('progress')),mistakes=check(values.reviewOnly.includes('mistakes'))
    const audit=check(values.auditEnabled)
    const content=[el('label','org-check',unlimited,'单轮写入不限量'),
      box('org-fields',el('label','org-input','单轮上限（项）',max),
      el('label','org-input','空闲时限（分钟）',ttl)),
      muted('每轮从一条用户消息开始，同轮各批合计。不限量时仍逐项检查隐私、证据和重复内容。'),
      muted('勾选后，此类成果只进入待复核列表。长期补录需你核实项目依据并确认。'),
      el('label','org-check',progress,'进展仅人工复核'),el('label','org-check',mistakes,'失败与修复仅人工复核'),
      el('label','org-check',audit,'允许单次独立模型复核'),
      muted('独立复核不会主动运行。需在终端指定模型指纹，核对将发送的摘要后另行确认。模型只提供建议。')]
    const apply=()=>{
      if(!max.reportValidity()||!ttl.reportValidity())return
      const reviewOnly=['progress','mistakes'].filter((k,i)=>[progress,mistakes][i].checked)
      review(payload({action:'settings',values:{maxEntries:unlimited.checked?0:max.valueAsNumber,taskMinutes:ttl.valueAsNumber,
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
  function riskListOf(item,rev){
    const labelsMap=data.writeback.riskLabels||{}
    return [...new Set([...(rev?.risks||[]),...(item.risks||[])].map(code=>labelsMap[code]||code).filter(Boolean))]
  }
  function existingPane(existing){
    return box('wb-existing',
      el('div','wb-pane-label','已有长期笔记 · 对照'),
      el('h4','wb-existing-title sensitive',textOf(existing.title)),
      el('p','wb-existing-body sensitive',textOf(existing.body)))
  }
  function candidateView(entry,existing,item){
    const pane=box('wb-candidate')
    if(existing)pane.append(el('div','wb-pane-label','本次候选'))
    const head=box('wb-cand-head')
    if(entry.kind)head.append(el('span','wb-kind wb-kind-'+entry.kind,states[entry.kind]||entry.kind))
    head.append(el('h4','wb-cand-title sensitive',textOf(entry.title||'未命名候选')))
    pane.append(head)
    if(entry.summary)pane.append(el('p','wb-cand-summary sensitive',textOf(entry.summary)))
    if(entry.verify){
      pane.append(box('wb-verify',el('span','wb-verify-label','核实方法'),el('span','wb-verify-text sensitive',textOf(entry.verify))))
    }
    const claims=Array.isArray(entry.claims)?entry.claims:[]
    if(claims.length){
      const claimsBox=box('wb-claims-box',el('div','wb-claims-head','分项结论 · '+claims.length+' 项'))
      const ul=el('ul','wb-claims-list')
      for(const c of claims){
        const content=box('wb-claim-body',el('p','wb-claim-text sensitive',textOf(c.text??c.summary??'')))
        if(c.verify){
          content.append(box('wb-verify',el('span','wb-verify-label','核实方法'),el('span','wb-verify-text sensitive',textOf(c.verify))))
        }
        const li=el('li','wb-claim-row')
        if(c.kind)li.append(el('span','wb-kind wb-kind-'+c.kind,states[c.kind]||c.kind))
        li.append(content)
        ul.append(li)
      }
      claimsBox.append(ul)
      pane.append(claimsBox)
    }
    const sourceBar=box('wb-source-bar')
    sourceBar.append(
      box('wb-source-item',el('span','wb-source-label','依据'),
        el('span','wb-source-name'+(entry.source?' sensitive':' wb-empty-val'),entry.source?textOf(entry.source):'未填写')),
      box('wb-source-item',el('span','wb-source-label','文件'),
        el('code','wb-source-ref'+(entry.ref?' sensitive':' wb-empty-val'),entry.ref?textOf(entry.ref):'未提供'))
    )
    if(item.review.origin==='original'&&entry.ref&&!item.review.field){
      sourceBar.append(button('查看依据',()=>attempt(async()=>{
        const info=await api(payload({action:'evidence',id:item.id}))
        const range=info.range
        const lines=range&&(range.start===range.end?'第 '+range.start+' 行':'第 '+range.start+' 至 '+range.end+' 行')
        modal('核对项目依据',[el('p','sensitive',entry.ref),
          ...(range?[el('p','wb-evidence-range','仅显示引用范围 · '+lines)]:[]),el('pre','sensitive wb-evidence',info.text),
          ...(info.truncated?[caption('仅显示前 16,000 字，完整内容请查看项目文件。')]:[])],[button('关闭',()=>dialog.close(),'outline')])
      }),'org-text'))
    }
    pane.append(sourceBar)
    if(existing)return box('wb-body-grid has-existing',pane,existingPane(existing))
    return box('wb-body-grid',pane)
  }
  function diagDetails(item){
    if(!item.help&&!item.limitHelp&&!item.steps?.length&&!item.preflight)return null
    const label='诊断详情'+(item.code?' · AM_'+item.code:'')
    const more=el('details','wb-diag-more',el('summary','',label))
    if(item.preflight){
      const timeline=[outcomes[item.preflight]]
      if(item.corrections)timeline.unshift('已修正 '+item.corrections+' 次')
      if(item.scopeChoice)timeline.push(scopes[item.scopeChoice])
      if(item.reason==='manual'&&!item.scopeChoice)timeline.push('人工处理')
      if(['saved','unknown'].includes(item.status))timeline.push(statuses[item.status])
      more.append(el('p','wb-flow',timeline.join('  →  ')))
      for(const [i,step] of (item.steps||[]).entries())more.append(reasonCard(step,'修正前 '+(i+1),true))
    }
    if(item.help)more.append(reasonCard(item.help,item.preflight==='ready'?'写回':'预检',false))
    if(item.limitHelp)more.append(reasonCard(item.limitHelp,'修正设置',true))
    return more
  }
  function scoreDetails(container,item){
    const rows=[['依据相关性',item.relevance],['写回价值',item.value],['相似度',item.match],['偏好依据',item.preferenceScore]]
      .filter(([,value])=>Number.isInteger(value?.score))
    if(!rows.length)return
    const detail=el('details','wb-score-details',el('summary','',rows.map(([name,v])=>name+'\u00a0'+v.score).join(' · ')))
    for(const [name,v] of rows){
      detail.append(box('wb-score-line',el('strong','',name+' '+v.score+'/100'),el('span','',v.reason)))
    }
    detail.append(caption('分数只辅助判断，不能替代核实或授权。'))
    container.append(detail)
  }
  function reviewCard(r,topic,item){
    const rev=item.review||{origin:'missing',question:labels[item.reason]||'请核对是否需要记录。'}
    const entry=rev.entry
    const origin=rev.origin||(entry?'original':'missing')
    const targetKey=entry?.target||item.target
    const targetLabel=scopes[item.scopeChoice]||targetName(targetKey)||targetKey||'长期笔记'
    const scopeMode=isScopeItem(r,item)
    const isDemo=origin==='demo'
    const card=el('section','org-box wb-review-card'+(entry?'':' wb-card-missing')+(isDemo?' wb-card-demo':'')+(deferred.has(item.id)?' wb-deferred':''))
    card.id='review-'+item.id
    if(deferred.has(item.id)){
      const summaryTitle=entry?.title||rev.question||labels[item.reason]||'待复核项'
      const resume=button('继续复核',()=>{deferred.delete(item.id);draw()},'outline')
      const deferredTags=[el('span','wb-pill wb-pill-deferred','已暂缓'),el('span','wb-pill wb-pill-target',targetLabel)]
      if(isDemo)deferredTags.push(el('span','wb-pill wb-origin-demo',origins.demo))
      const meta=box('wb-deferred-info',row(...deferredTags),
        el('div','wb-deferred-title sensitive',textOf(summaryTitle)),
        rev.expires?caption('保留至 '+stamp(rev.expires)):caption('仍保留在待复核队列中'))
      card.append(box('wb-deferred-row',meta,resume))
      return card
    }
    const metaParts=[clients[r.client],stamp(r.at)]
    if(r.continued)metaParts.push('第 '+r.step+' 步')
    if(rev.expires)metaParts.push('保留至 '+stamp(rev.expires))
    const badges=row(el('span','wb-pill wb-pill-target',targetLabel),
      el('span','wb-pill wb-origin-'+origin,origins[origin]||origin))
    if(scopeMode)badges.append(el('span','wb-pill wb-pill-scope','需选适用范围'))
    card.append(box('wb-card-top',badges,caption(metaParts.filter(Boolean).join(' · '))))
    if(isDemo){
      card.append(box('wb-demo-banner',el('strong','','体验模式'),
        el('span','','数据与文件均为虚构。确认后仅移除示例，项目笔记不会改变。')))
    }
    const why=isDemo?'本轮自动写入已达上限（模拟）':[item.help?.reason||reason(r,item),rev.problem].filter(Boolean).join(' ')
    const promptBox=box('wb-prompt'+(entry?'':' wb-prompt-missing'))
    if(rev.question)promptBox.append(el('p','wb-question sensitive',textOf(rev.question)))
    if(why){
      const whyLine=box('wb-why',el('span','wb-why-label','触发原因'),el('span','wb-why-text sensitive',textOf(why)))
      if(item.code)whyLine.append(el('code','wb-code','AM_'+item.code))
      promptBox.append(whyLine)
    }
    const diag=diagDetails(item)
    scoreDetails(promptBox,item)
    if(diag)promptBox.append(diag)
    if(entry){
      card.append(candidateView(entry,rev.existing,item))
    }else{
      if(topic?.summary){
        card.append(box('wb-clue',
          el('div','wb-pane-label','会话线索 · 仅供参考，不作为候选正文'),
          el('p','wb-clue-text sensitive',textOf(topic.summary))))
      }
      if(rev.existing)card.append(existingPane(rev.existing))
    }
    const riskList=riskListOf(item,rev)
    if(riskList.length){
      const ul=el('ul','wb-risk-list')
      for(const text of riskList)ul.append(el('li','sensitive',textOf(text)))
      card.append(box('wb-risks',el('div','wb-risk-head','风险提示 · '+riskList.length+' 项'),ul))
    }
    card.append(promptBox)
    const actions=box('wb-card-actions')
    const canAct=!data.writeback.cacheUnavailable||isDemo
    const deferBtn=button('暂缓',()=>{
      deferred.add(item.id)
      draw()
      toast(rev.expires?'已暂缓，记录保留至 '+stamp(rev.expires):'已暂缓，记录仍保留在待复核中')
    },'org-text')
    const dismissBtn=button('无需记录',()=>review(payload({action:'dismiss',id:item.id})),'org-text')
    if(!canAct){
      actions.append(caption('临时缓存不可用，恢复后可处理。'))
    }else if(scopeMode&&entry){
      actions.append(button('选择适用范围',()=>chooseScope(item),'primary'),gap(),deferBtn)
    }else if(entry){
      if(rev.confirm){
        const save=button('确认保存',()=>attempt(async()=>{
          save.disabled=true
          try{
            const result=await api({...payload({action:'record',id:item.id,entry}),confirm:rev.confirm})
            deferred.delete(item.id)
            await load()
            const fallback=isDemo?'示例复核已确认，未写入真实长期笔记':'已确认并保存'
            toast(result?.warning||result?.message||fallback)
          }finally{save.disabled=false}
        }),'primary')
        actions.append(save)
      }else if(!entry.ref||rev.field==='ref'){
        const ref=el('input')
        ref.value=entry.ref
        ref.maxLength=220
        ref.required=true
        ref.placeholder='例如 results/check.md'
        const preview=()=>{if(ref.reportValidity())review(payload({action:'record',id:item.id,entry:{...entry,ref:ref.value.trim()}}),show)}
        const show=()=>modal('补充依据',[el('p','sensitive',entry.summary),el('label','org-input','项目内文件',ref),caption(sourceHint)],[cancel(),button('预览保存',preview,'primary')])
        actions.append(button('补充依据',show,'primary'))
      }else if(rev.recheck){
        actions.append(button('重新预览',()=>review(payload({action:'record',id:item.id,entry})),'primary'))
      }
      const note=rev.existing?.id&&data.notes.find(n=>n.id===rev.existing.id)
      if(note)actions.append(button('编辑已有记忆',()=>edit(note),'outline'))
      actions.append(button('修改内容',()=>backfill(item,topic,entry),'outline','edit'),gap(),deferBtn,dismissBtn)
    }else{
      const finding=!item.isolated&&['progress','mistakes'].includes(item.target)&&item.preflight!=='scope'
      const local=r.localOnly&&finding
      const optional=finding&&!r.refusal&&!rev.protected&&![item.code,item.firstCode].some(c=>
        ['SENSITIVE_INPUT','SENSITIVE_RECORD','PERSONAL_DATA','LOCAL_PATH','REFERENCE_SCOPE'].includes(c))
      if(local||optional)actions.append(button(local?'仅在本项目补录':'有依据，补录',()=>backfill(item,local?undefined:topic),'outline','edit'))
      const hint=local?'仅填写可核实的结论，不会参与共享。':rev.protected?'此项仅可暂缓或结束复核。':!['progress','mistakes'].includes(item.target)
        ?'决定和偏好需要用户明确表达，不能根据临时话题补录。'
        :'缺少候选原稿，可跳过。'
      actions.append(caption(hint),gap(),deferBtn,dismissBtn)
    }
    card.append(actions)
    return card
  }
  function pendingView(w,query){
    const ready=[],missing=[]
    for(const r of w.recent){
      const topic=topicFor(r)
      for(const item of r.items){
        if(!actionable(r,item))continue
        const rev=item.review||{}
        const entry=rev.entry
        const riskList=riskListOf(item,rev)
        const searchable=[
          clients[r.client],categories[r.category],topic?.summary,statuses[r.status],
          targetName(entry?.target||item.target),statuses[item.status],labels[item.reason],
          origins[rev.origin],rev.question,rev.problem,
          entry?.title,entry?.summary,entry?.verify,entry?.source,entry?.ref,states[entry?.kind],
          ...(entry?.claims||[]).flatMap(c=>[states[c.kind],c.text,c.summary,c.verify]),
          rev.existing?.title,rev.existing?.body,...riskList,
          r.refusal&&'AM_'+r.refusal,r.help?.reason,item.code&&'AM_'+item.code,item.help?.reason,
          item.limit&&'AM_'+item.limit,item.limitHelp?.reason,scopes[item.scopeChoice],
          ...(item.steps||[]).map(h=>'AM_'+h.code)
        ]
        if(query&&!searchable.filter(Boolean).join(' ').toLowerCase().includes(query))continue
        if(entry&&item.inbox!=='clues')ready.push({r,topic,item})
        else missing.push({r,topic,item})
      }
    }
    const list=box('org-list wb-pending-list')
    const total=ready.length+missing.length
    const header=box('wb-group-summary')
    if(total){
      if(!ready.length&&queueFilter==='ready'||!missing.length&&queueFilter==='missing')queueFilter=''
      for(const [key,label,count] of [['ready','待核对原稿',ready.length],['missing','仅线索',missing.length]]){
        const chip=button(label+' · '+count,()=>{queueFilter=queueFilter===key?'':key;draw()},'wb-summary-chip is-'+key)
        chip.setAttribute('aria-pressed',String(queueFilter===key))
        chip.disabled=!count
        header.append(chip)
      }
    }
    if(!query&&w.inbox?.covered)header.append(button('已有相同记忆 · '+w.inbox.covered,()=>{
      open('all')
      filterBy='covered'
      draw()
    },'wb-summary-chip'))
    header.append(gap(),button('手动新增',()=>backfill(),'outline'))
    list.append(header)
    if(ready.length&&queueFilter!=='missing'){
      const sec=el('section','wb-group wb-group-ready')
      for(const x of ready)sec.append(reviewCard(x.r,x.topic,x.item))
      list.append(sec)
    }
    if(missing.length&&queueFilter!=='ready'){
      const sec=el('section','wb-group wb-group-missing')
      sec.append(muted('以下线索缺少候选原稿，无需逐条确认。有可核对的依据时可自行补录。'))
      const groups=Map.groupBy(missing,x=>x.r)
      for(const [r,batch] of groups){
        const cards=batch.map(x=>reviewCard(r,x.topic,x.item))
        const saved=r.items.filter(i=>i.status==='saved').length
        const heading=stamp(r.at)+' · '+batch.length+' 条线索'+(saved?' · 同轮已保存 '+saved+' 条':'')
        const block=el('details','wb-turn',el('summary','',heading),...cards)
        block.open=queueFilter==='missing'||!!query
        sec.append(block)
      }
      list.append(sec)
    }
    if(!total){
      list.append(empty(query?'没有匹配的待复核项':'暂无待复核成果',
        query?'可以换个关键词试试。':w.inbox?.covered?'已有相同结论和依据，无需重复处理。原稿保留至缓存到期。':'客户端完成项目任务并产生待确认记录后，会在这里集中核对。'))
    }
    return list
  }
  function isolationText(totals){
    if(!totals)return ''
    return ['saved','isolated','review','missed','unknown','pending','exists','skipped','blocked']
      .filter(k=>totals[k]>0)
      .map(k=>(k==='pending'?'等待回执':statuses[k])+' '+totals[k]+' 条').join(' · ')
  }
  const isolationCause=item=>item.field==='ref'?'依据可能含敏感信息':'候选内容可能含敏感信息'
  function isolatedLine(item,index){
    const note=item.sourceRisk?'来源风险 '+item.sourceRisk.score+' / 100。'+item.sourceRisk.reason:item.field==='ref'?'请在本机核对依据。今后可用 #L12-L20 指定完整的安全行段，不能省略会影响结论的上下文。':
      '请在本机核对候选字段，避免提交凭据或私人原文。'
    const body=box('wb-info',
      row(el('h3','','第 '+index+' 项 · '+targetName(item.target)),tag('isolated')),
      el('p','wb-isolation-cause',isolationCause(item),el('code','wb-code','AM_'+item.code+(item.field?' · '+item.field:''))),
      muted(note+'此项未写入，不会重试。'))
    const line=box('wb-item wb-isolated',body)
    line.id='diagnosis-'+item.id
    return line
  }
  const activityNotes={
    interrupted:'本轮已中断，未发现写回尝试。无需审核。',
    open:'客户端尚未报告本轮结束，任务可能仍在进行。暂无待审核的内容。'
  }
  function linkedCard(w,id){
    // The launcher ID can refer to the turn, one candidate or a single
    // failed tool call. Do not infer a target from timestamps or list order.
    const r=id&&w.recent.find(x=>x.id===id||x.items.some(i=>i.id===id)||x.failures?.some(f=>f.id===id))
    const card=r&&eventCard(r,topicFor(r),r.items)
    const target=card&&(r.id===id?card:Array.from(card.querySelectorAll('[id]')).find(n=>n.id==='diagnosis-'+id))
    if(!target){
      const notice=box('org-box wb-link-notice',
        el('h2','',id?'此回执已过期或不可用':'此链接只打开了项目概览'),
        muted(id?'当前列表里找不到链接指定的记录。不会选中其他回执。':
          '链接没有回执编号，无法确定是哪次写回。可搜索对话里的 AM_ 原因码，旧版拦截可能没有留下回执。'),
        muted('只需处理「待复核」里的内容。收尾信息不完整的记录无需逐条判断。'))
      notice.setAttribute('role','status')
      return {card:notice}
    }
    const item=r.items.find(i=>i.id===id)
    const failure=r.failures?.find(f=>f.id===id)
    const review=item?actionable(r,item):!failure&&r.items.some(i=>actionable(r,i))
    const status=item?itemStatus(item):turnStatus(r)
    const decision=!failure&&status==='covered'?'已有相同记忆，无需重复处理':!failure&&status==='clue'?'仅线索，无需确认':
      review?'需要你核对内容':r.hook?'写入前已拦截，无需审核':
      failure||r.layer==='diagnostic'?'仅供排查，无需审核':turnStatus(r)==='unknown'?'回执不完整，无需判断':'无需审核'
    const title=item?'本次链接指向第 '+(r.items.indexOf(item)+1)+' 项':failure?'本次链接指向这次工具调用':'本次链接指向这条回执'
    const others=item&&r.items.filter(i=>i!==item&&i.inbox==='drafts').length
    const marker=row(el('strong','',title),gap(),el('span','',decision+(others?'。同轮另有 '+others+' 份原稿待核对。':'')))
    marker.classList.add('wb-link-marker')
    marker.setAttribute('role','status')
    card.prepend(marker)
    card.classList.add('wb-arrival')
    target.classList.add('wb-target')
    target.setAttribute('aria-label',title+'。'+decision)
    if(target.tagName==='DETAILS')target.open=true
    return {card,r}
  }
  function eventCard(r,topic,items){
    const panel=box('wb-event org-box')
    panel.id='diagnosis-'+r.id
    if(r.layer==='diagnostic'){
      panel.append(row(caption(clients[r.client]+'  ·  '+stamp(r.at)+(r.hook?'  ·  轮次检查':'  ·  MCP 工具回执')),gap(),
        el('span','wb-tag wb-blocked',r.hook?'写回拦截':'写回异常')),reasonCard(r.help,stageNames[r.refusalStage]))
      if(!r.hook)panel.append(muted('仅保留诊断信息。此回执没有可补录的候选正文。'))
      return panel
    }
    const meta=[clients[r.client]||'记忆中心',stamp(r.at),r.continued?'连续任务 · 第 '+r.step+' 步':categories[r.category]]
    if(r.layer)meta.push(layers[r.layer]||({draft:'候选草稿',demo:'体验示例'})[r.layer])
    const status=turnStatus(r)
    if(!r.closed&&!['unknown','open'].includes(status))meta.push('未收到收尾通知')
    const counts=r.isolation
    const tags=counts?.saved?[tag('partial')]:[]
    if(counts&&counts.isolated===items.length&&status==='blocked')tags.push(tag('isolated'))
    else if(!tags.length||status!=='saved')tags.push(status==='unknown'?
      el('span','wb-tag wb-unknown',r.closed?'结果未确认':'未收到收尾通知'):tag(status))
    panel.append(row(caption(meta.join('  ·  ')),gap(),...tags))
    if(counts)panel.append(el('p','wb-isolation-summary',isolationText(counts)))
    const stopped=!counts&&r.refusal==='SENSITIVE_RECORD'&&r.status==='blocked'
    if(stopped)panel.append(muted('本轮因敏感检查停止。仅通过预检的候选没有写入，也不能从这里重新提交。'))
    if(topic)panel.append(el('p','wb-note sensitive',topic.summary))
    if(r.pathRedacted)panel.append(el('p','wb-flow','本轮输入中的本机路径已脱敏'))
    for(const f of r.failures??[]){
      const note=reasonCard(f.help,'MCP · '+stageNames[f.stage]+' · '+stamp(f.at))
      note.id='diagnosis-'+f.id
      panel.append(note)
    }
    if(r.help&&r.inputBlocked&&!r.refusal)panel.append(reasonCard(r.help,'输入检查'))
    else if(r.help&&!items.some(x=>x.code===r.refusal)&&!r.failures?.some(x=>x.help.code===r.refusal))
      panel.append(reasonCard(r.help,stageNames[r.refusalStage]||'拒绝回执'))
    if(activityNotes[status])panel.append(muted(activityNotes[status]))
    else if(items.length===0&&!r.help&&!r.failures?.length)panel.append(muted(!r.closed?'客户端尚未报告本轮结束。这里没有待审核的内容。':({
      blocked:'本轮受权限或隐私规则限制。',unknown:'未收到完整的写回结果，无法确认是否保存。无需审核，请勿重复提交。',
      skipped:'本轮没有发现需要长期保存的新成果。'
    })[r.status]||'本轮未收到独立的成果回执。'))
    for(const [index,item] of items.entries()){
      if(item.isolated&&item.status==='blocked'){
        panel.append(isolatedLine(item,index+1))
        continue
      }
      if(stopped&&['review','missed'].includes(item.status))continue
      const v=data.versions.find(x=>x.id===item.version)
      const type=scopes[item.scopeChoice]||targetName(item.target)
      const state=itemStatus(item)
      const covered=state==='covered'
      const title=v?.title||(covered?item.review.entry.title:item.status==='exists'?'重复项已跳过':reason(r,item))
      const body=box('wb-info',el('h3',v||covered?'sensitive':'',title),caption(type+' · '+statuses[state]))
      if(covered){
        body.append(muted(item.review.question),el('details','wb-covered-detail',el('summary','','对照原稿和现有记忆'),
          candidateView(item.review.entry,item.review.existing,item)))
      }
      if(item.preflight){
        const timeline=[outcomes[item.preflight]]
        if(item.corrections)timeline.unshift('已修正 '+item.corrections+' 次')
        if(item.scopeChoice)timeline.push(scopes[item.scopeChoice])
        if(item.reason==='manual'&&!item.scopeChoice)timeline.push('人工处理')
        if(['saved','unknown'].includes(item.status))timeline.push(statuses[item.status])
        if(covered)timeline.push(statuses.covered)
        body.append(el('p','wb-flow',timeline.join('  →  ')))
        for(const [i,step] of (item.steps||[]).entries())body.append(reasonCard(step,'修正前 '+(i+1),true))
      }
      if(item.help)body.append(reasonCard(item.help,item.preflight==='ready'?'写回':'预检',covered||item.reason==='manual'||item.status==='exists'))
      if(item.limitHelp)body.append(reasonCard(item.limitHelp,'修正设置',covered||item.reason==='manual'))
      scoreDetails(body,item)
      if(item.risks?.length){
        const details=el('details','wb-warnings',el('summary','',(item.status==='saved'?'已复核':'核对提示')+' · '+item.risks.length+' 项'))
        for(const code of item.risks)details.append(muted(data.writeback.riskLabels[code]||code))
        body.append(details)
      }
      const line=box('wb-item',el('span','wb-point wb-'+state),body)
      line.id='diagnosis-'+item.id
      const actions=row()
      if(v)actions.append(button('查看版本',()=>organizer.version(v),'org-text'))
      if(actionable(r,item)&&(!data.writeback.cacheUnavailable||item.review?.origin==='demo')){
        actions.append(button(state==='clue'?'查看线索':'去待复核处理',()=>jumpToReview(item.id),'outline'))
      }
      if(actions.childNodes.length)line.append(actions)
      panel.append(line)
      const sample=r.samples?.find(x=>x.metric==='lowValue'&&x.id===item.id)
      if(page==='all'&&sample)panel.append(rating(sample))
    }
    if(page==='all')for(const sample of r.samples??[])if(sample.metric!=='lowValue')panel.append(rating(sample))
    return panel
  }
  let healthRequest,healthSnapshot
  function healthCard(){
    if(healthSnapshot!==data){healthRequest=null;healthSnapshot=data}
    const panel=box('org-box wb-health')
    panel.setAttribute('aria-live','polite')
    const refresh=button('重新检查',()=>{healthRequest=null;check()},'org-text','pulse')
    const body=box('wb-health-body')
    panel.append(row(el('h2','','接入检查'),caption('Codex'),gap(),refresh),body)
    async function check(){
      refresh.disabled=true
      body.replaceChildren(muted('正在核对项目配置、钩子信任和最近回调…'))
      healthRequest??=fetch(projectRoute+'/api/health',{headers:{authorization:'Bearer '+secret},cache:'no-store'})
        .then(r=>r.ok?r.json():null).catch(()=>null)
      const info=await healthRequest
      refresh.disabled=false
      if(!info)return body.replaceChildren(muted('无法读取接入检查，请在本项目用 /hooks 核对钩子。'))
      const c=info.callbacks,total=info.expected
      const stats=[total?'配置匹配 '+info.configured+'/'+total:'配置不完整']
      if(info.inspected)stats.push('已加载 '+info.loaded+'/'+total,'启用且受信任 '+info.trusted+'/'+total)
      else stats.push('信任状态未核实')
      if(info.disabled)stats.push('已停用 '+info.disabled)
      if(info.untrusted)stats.push('未信任 '+info.untrusted)
      panel.dataset.state=info.state
      body.replaceChildren(el('p','wb-health-stats',stats.join('　·　')),el('p','',info.message))
      if(c?.last)body.append(caption('最近回调 '+stamp(c.last)+(c.pre?'　写回前检查 '+stamp(c.pre):'')+(c.post?'　结果回调 '+stamp(c.post):'')))
    }
    check()
    return panel
  }
  function aside(w){
    const setup=box('org-box org-control',row(el('h2','','当前规则'),gap(),button('项目类别',categorySettings,'org-text','rules')))
    setup.append(row(el('strong','',categories[data.category]),caption(modes[data.cache.mode])),
      muted('同一任务空闲 '+w.settings.taskMinutes+' 分钟后结束。'+
        (w.settings.maxEntries?'每轮最多保存 '+w.settings.maxEntries+' 项独立成果。':'单轮写入不限量。')))
    const scope=w.cacheUnavailable?'临时缓存不可用。当前仅显示会话回执，恢复缓存访问后可处理线索。':data.cache.mode==='strict'?
      '严格模式关闭临时缓存。这里只显示最近 24 小时的会话回执。':
      '短期 '+data.cache.retention.shortDays+' 天，最多 '+data.cache.limits.short+' 条。阶段摘要 '+data.cache.retention.stageDays+' 天，最多 '+data.cache.limits.stage+' 条。这里只显示需复核的线索。'
    if(w.settings.reviewOnly.length)setup.append(muted('仅人工复核 · '+w.settings.reviewOnly.map(x=>kinds[x]).join('、')))
    if(w.settings.auditEnabled)setup.append(muted('独立模型复核可用，需要在本机终端单独确认。'))
    setup.append(muted(scope),row(button('复核设置',rules,'outline','rules'),button('缓存设置',settings,'outline','shield')))
    const hosts=box('org-box org-control',el('h2','','客户端配置'))
    for(const [key,label] of Object.entries(clients))hosts.append(row(el('b','',label),gap(),caption(caps[w.capabilities[key]])))
    hosts.append(muted('配置只能说明已声明的功能。请在近期回执查看 Codex 接入检查。'),button('会话统计',diagnostics,'outline','pulse'))
    return page==='pending'?box('org-rail',setup):box('org-rail',quality(w),setup,hosts)
  }
  function trends(w){
    const d=w.insights,c=d.corrections,m=d.intervention
    const interrupted=w.recent.filter(r=>!r.layer&&turnStatus(r)==='interrupted').length
    const list=box('org-list wb-trends')
    const rate=n=>n===null?'暂无样本':(100*n).toLocaleString('zh-CN',{maximumFractionDigits:1})+'%'
    const stat=(label,value,foot)=>box('org-box wb-stat',caption(label),el('b','',value),caption(foot))
    list.append(row(el('h2','','近 24 小时'),gap(),caption(d.turns+' 轮纳入统计 · '+d.candidates+' 项预检')),
      box('wb-stats',stat('修正后保存',rate(c.rate),c.saved+' / '+c.items+' 项 · '+c.attempts+' 次修正'),
        stat('人工处理与复核线索',rate(m.rate),m.handled+' 项已处理 · '+(m.pending-(m.clues??0))+' 份原稿 · '+(m.clues??0)+' 条线索'),
        stat('正式拒绝',String(d.refused)+' 轮',(interrupted?interrupted+' 轮中断且无写回记录 · ':'')+(d.unknown-interrupted)+' 轮回执不完整')),
      muted('修正后有 '+c.ready+' 项通过预检。只有收到实际保存回执的修正项才计入成功率。人工补录单独统计。'))
    const time=ms=>new Date(ms).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
    const section=box('org-box wb-times',row(el('h2','','时段分布'),gap(),caption('每 6 小时一组')))
    const table=el('table','wb-table')
    const head=el('tr')
    for(const title of ['时段','拒绝轮次','修正项','修正保存','人工介入'])head.append(el('th','',title))
    const body=el('tbody')
    for(const b of d.buckets){
      const tr=el('tr','',el('th','',time(b.from)+' – '+time(b.to)))
      for(const key of ['refused','corrected','saved','manual'])tr.append(el('td',b[key]?'wb-count':'',String(b[key])))
      body.append(tr)
    }
    table.append(el('thead','',head),body)
    section.append(table,caption('按任务开始时间分组，人工介入含待处理项。仅统计本项目可见的已结束回执。中断且无写回记录的轮次、回执不完整的轮次和历史缓存副本不计入比例。'))
    list.append(section)
    const causes=box('org-box wb-causes',el('h2','','触发原因'),muted('每项预检只计最初的原因。正式拒绝按轮统计，两列可能涉及同一轮。'))
    if(!d.reasons.length)causes.append(muted('最近没有可统计的预检问题或拒绝回执。'))
    for(const r of d.reasons){
      const jump=()=>{
        page='all';filterBy='';search.value='AM_'+r.code
        draw()
        $('#workspace').scrollTop=0
      }
      causes.append(box('wb-cause',row(button('AM_'+r.code,jump,'org-text'),gap(),caption('预检 '+r.items+' 项 · 拒绝 '+r.refusals+' 轮')),
        muted(r.reason)))
    }
    list.append(causes)
    if(d.suggestions.length){
      const suggestions=box('org-box wb-causes',el('h2','','根据人工抽评建议'))
      for(const s of d.suggestions){
        const link=s.route==='rules'?button('复核设置',rules,'org-text'):button('查看回执',()=>open('all'),'org-text')
        suggestions.append(box('wb-cause',row(el('b','',metrics[s.metric]+' · '+s.positive+' / '+s.reviewed),gap(),link),muted(s.message)))
      }
      suggestions.append(caption('这些建议不会更改设置或重试写入。'))
      list.append(suggestions)
    }
    return list
  }
  function suggestions(list,items,query){
    list.append(row(el('h2','','个人偏好建议'),gap(),caption('待决定 '+items.length+' 项')),
      muted('先核对这段话是否准确，再选择适用范围。选择后可预览，确认前不会写入。'))
    const filtered=items.filter(x=>(x.title+x.body).toLowerCase().includes(query))
    if(!filtered.length)list.append(empty(query?'没有匹配的建议':'当前没有待决定的偏好',
      query?'清空搜索后可继续复核。':'已确认的偏好可在记忆库的个人偏好中查看。'))
    for(const item of filtered){
      const ref=el('input','org-input')
      ref.placeholder='默认查找项目偏好说明或协作约定'
      ref.maxLength=300
      const source=el('details','wb-pref-source',el('summary','','指定项目依据（可选）'),
        el('label','','项目内说明文件',ref),caption(sourceHint))
      const choose=choice=>()=>review(payload({action:'preference',id:item.id,choice,
        ...choice!=='dismiss'&&ref.value.trim()?{ref:ref.value.trim()}:{}}))
      const expiry=new Date(item.expires).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
      const card=box('org-box wb-pref',row(el('h3','',item.title),gap(),caption(item.history?'历史复核':'近期重复')),
        el('p','wb-pref-body',item.body),
        box('wb-score-slot'),
        caption(item.threads+' 个对话 · 至少 '+item.count+' 个轮次 · '+expiry+' 到期'),source,
        box('wb-card-actions',button('仅本项目',choose('project'),'outline'),button('所有项目',choose('global'),'outline'),
          gap(),button('忽略',choose('dismiss'),'org-text')))
      card.setAttribute('role','group')
      card.setAttribute('aria-label',item.title)
      scoreDetails(card.querySelector('.wb-score-slot'),item)
      list.append(card)
    }
    return box('org-box',el('h2','','选择后会怎样'),
      el('h3','','仅本项目'),muted('写入本项目个人偏好，不进入共享评估。'),
      el('h3','','所有项目'),muted('写入本项目后参加共享评估。符合条件时可自动收录，之后仍可撤回。'),
      el('h3','','忽略'),muted('清除这次建议，已有记忆不变。后续出现新的重复要求时可再次建议。'))
  }
  const evolutionLabels={withdraw:'在所有项目撤销此项',exclude:'排除本项目',restore:'重新判断是否适用',local:'退出跨项目比对',
    enable:'开启自动试用',disable:'关闭自动试用'}
  function evolutionAction(id,choice){
    const b=button(evolutionLabels[choice],()=>{
      destination=null
      review(payload({action:'evolution',id,choice}))
    },choice==='withdraw'?'org-text':'outline')
    b.dataset.evolution=choice
    return b
  }
  const activePreference=x=>x.status==='active'&&x.scope!=='candidate'
  function evolutionCard(item){
    const scope={trial:'本项目试用',candidate:'跨项目备选',category:'同类共享 · '+categories[data.category],all:'全局偏好'}
    const active=activePreference(item)
    const state=item.status==='excluded'?'已排除本项目':item.status==='paused'?'已暂停':''
    const badge=el('span','wb-tag '+(active?'wb-saved':'wb-skipped'),state||scope[item.scope])
    const card=box('org-box wb-evolution',row(el('h3','',item.title),gap(),badge),el('p','wb-pref-body',textOf(item.body)))
    card.setAttribute('role','group')
    card.setAttribute('aria-label',item.title)
    if(item.id===destination){
      card.classList.add('wb-arrival','wb-target')
      card.prepend(el('strong','wb-pref-focus','本次打开的偏好'))
    }
    const notes=[]
    if(state&&item.scope!=='candidate')notes.push(scope[item.scope])
    if(!state&&item.expires)notes.push(stamp(item.expires)+' 到期')
    if(item.reason)card.append(muted(item.reason))
    scoreDetails(card,item)
    if(notes.length)card.append(caption(notes.join(' · ')))
    const actions=['local','exclude','restore','withdraw'].filter(choice=>item.actions?.includes(choice))
    if(actions.length)card.append(box('wb-card-actions',...actions.map(choice=>evolutionAction(item.id,choice))))
    return card
  }
  function preferencesView(w,query){
    const evolution=w.evolution
    const items=w.preferences??[]
    const list=box('org-list'),rail=box('org-rail wb-pref-guide')
    const available=evolution&&!evolution.unavailable&&!evolution.blocked
    const visible=available?evolution.items??[]:[]
    const active=visible.filter(activePreference),inactive=visible.filter(x=>!activePreference(x))
    const linked=destination&&visible.find(x=>x.id===destination)
    if(!preferenceList){
      if(linked)preferenceList=activePreference(linked)?'active':'inactive'
      else preferenceList=items.length?'pending':active.length?'active':inactive.length?'inactive':'pending'
    }
    if(!available)preferenceList='pending'
    if(evolution){
      const heading=row(el('h2','','本项目自动试用'),gap())
      if(evolution.unavailable)list.append(box('org-box wb-link-notice',el('h2','','自动偏好暂不可用'),muted('无法核对当前状态，请稍后刷新。')))
      else if(evolution.blocked)list.append(box('org-box',heading,muted('当前缓存或隐私设置不允许自动识别。')))
      else{
        heading.append(el('span','wb-tag '+(evolution.enabled?'wb-saved':'wb-skipped'),evolution.enabled?'已开启':'已关闭'))
        rail.append(box('org-box wb-pref-setting',heading,muted('只影响自动偏好。本人已确认的长期偏好保持不变。'),
          evolutionAction('settings',evolution.enabled?'disable':'enable')))
        const filters=box('wb-pref-filters')
        filters.setAttribute('role','group')
        filters.setAttribute('aria-label','按偏好状态筛选')
        for(const [key,label,count] of [['pending','待决定',items.length],['active','使用中',active.length],['inactive','未启用',inactive.length]]){
          const b=button(label+' '+count,()=>{
            preferenceList=key
            destination=null
            search.value=''
            draw()
            $('#workspace').scrollTop=0
            $('.wb-pref-filters [aria-pressed=true]').focus({preventScroll:true})
          })
          b.dataset.preferences=key
          b.setAttribute('aria-pressed',String(preferenceList===key))
          filters.append(b)
        }
        list.append(filters)
      }
    }
    if(destination&&!linked&&!query&&!evolution?.unavailable)list.append(
      box('org-box wb-link-notice',el('h2','','这项偏好已过期、已撤销或当前不可见'),muted('请核对本项目当前的偏好列表。')))
    if(preferenceList==='pending')rail.append(suggestions(list,items,query))
    else{
      const inUse=preferenceList==='active'
      const filtered=(inUse?active:inactive).filter(x=>(x.title+x.body).toLowerCase().includes(query))
      list.append(muted(inUse?'以下偏好适用于本项目。可先预览变更，再决定是否确认。':'这些偏好当前不在本项目使用。备选偏好不会提供给其他项目。'))
      if(!filtered.length)list.append(empty(query?'没有匹配的偏好':inUse?'暂无使用中的偏好':'暂无未启用的偏好',
        query?'清空搜索后可查看当前列表。':'可切换上方筛选查看其他偏好。'))
      if(filtered.includes(linked))list.append(evolutionCard(linked))
      for(const item of filtered)if(item!==linked)list.append(evolutionCard(item))
      rail.append(box('org-box',el('h2','','适用范围'),
        el('h3','','本项目试用'),muted('试用只在本项目生效，试用期满不会因沉默自动固定。'),
        el('h3','','同类共享与全局偏好'),muted('自动扩大范围需要不同项目的独立确认。排除本项目将暂停使用和贡献，其他项目的适用范围也可能缩小。')))
    }
    const privacyNote=box('org-box',el('h2','','依据与隐私'),
      muted(preferenceList==='pending'?'建议来自本项目的用户表达。历史复核与短期观察可能重叠，次数取较大值。建议中只保留主题和统计。':
        '跨项目比对不展示其他项目的名称或对话。撤销单项会停止所有项目使用这项自动偏好。'),
      muted('偏好只说明协作方式，不会授予工具权限。'),button('隐私与写入设置',privacy,'org-text','shield'))
    rail.append(privacyNote)
    return box('org-content org-columns wb-pref-layout',list,rail)
  }
  function draw(){
    const w=data.writeback
    search.disabled=page==='trends'
    search.placeholder=page==='preferences'?'搜索当前偏好列表':page==='trends'?'选择原因码可查看相关回执':page==='pending'?'搜索待复核标题、正文、依据或问题':'搜索原因码、客户端、状态或线索'
    const back=button('返回记忆库',()=>{group='all';search.value='';render()},'org-text','back')
    const tabs=box('org-tabs')
    for(const [key,text] of [['pending','待复核'],['preferences','个人偏好'],['all','近期回执'],['trends','原因与趋势']]){
      const b=button(text,()=>open(key))
      b.setAttribute('aria-current',String(key===page))
      if(key==='pending')b.append(el('span','org-count',String(w.inbox?.drafts??w.pending)))
      if(key==='preferences'&&w.preferences?.length)b.append(el('span','org-count',String(w.preferences.length)))
      tabs.append(b)
    }
    const head=box('org-head',row(el('h1','','写回诊断'),gap(),button('隐私与写入设置',privacy,'org-text','shield'),back),tabs)
    if(page==='trends'){
      $('#workspace').replaceChildren(box('org-wrap wb-wrap',head,box('org-content org-columns',trends(w),aside(w))))
      return
    }
    const query=search.value.trim().toLowerCase()
    if(page==='preferences'){
      $('#workspace').replaceChildren(box('org-wrap wb-wrap',head,preferencesView(w,query)))
      return
    }
    if(page==='pending'){
      $('#workspace').replaceChildren(box('org-wrap wb-wrap',head,box('org-content org-columns',pendingView(w,query),aside(w))))
      return
    }
    const list=box('org-list')
    const info=row(el('h2','','本项目回执'),gap())
    const pick=el('select','wb-select')
    pick.setAttribute('aria-label','按写回状态筛选')
    pick.append(new Option('全部状态',''))
    for(const [key,label] of Object.entries(statuses))pick.append(new Option(label,key))
    pick.value=filterBy
    pick.onchange=()=>{filterBy=pick.value;draw()}
    info.append(pick)
    const landing=destination!==null&&!filterBy&&!query?linkedCard(w,destination):null
    if(landing)list.append(landing.card)
    if(w.capabilities.codex!=='unverified'||w.recent.some(r=>r.client==='codex')||data.receipt.client==='codex'||
      w.capabilities.antigravity==='unverified')list.append(healthCard())
    list.append(info,muted('最近 24 小时 · '+(w.failuresUnavailable?'异常统计不可用':
      '轮次检查拦截 '+(w.hookFailures??0)+' 次 · MCP 工具异常 '+(w.mcpFailures??0)+' 次')+'。需要人工处理的内容请看「待复核」。'))
    if(w.failuresUnavailable||w.turnsUnavailable)list.append(muted('部分回执存储不可用，以下列表可能不完整。请检查本机目录权限与占用情况。'))
    let count=landing?.r?1:0
    const folded={interrupted:[],unknown:[]}
    for(const r of w.recent){
      if(r===landing?.r)continue
      const status=turnStatus(r)
      if(!query&&!filterBy&&folded[status]&&quiet(r)){folded[status].push(r);continue}
      const items=r.items
      const partial=!!r.isolation?.saved
      if(filterBy==='partial'&&!partial||filterBy==='isolated'&&!r.isolation)continue
      if(filterBy&&!['partial','isolated'].includes(filterBy)&&filterBy!==status&&!items.some(x=>itemStatus(x)===filterBy))continue
      const topic=topicFor(r)
      const values=[clients[r.client],categories[r.category],topic?.summary,statuses[status],activityNotes[status],r.help?.reason,
        r.refusal?'AM_'+r.refusal:r.inputBlocked&&'输入检查 AM_'+r.inputBlocked,
        partial&&statuses.partial,isolationText(r.isolation),status==='unknown'&&('状态未知 '+(r.closed?'结果未确认':'未收到收尾通知')),
        ...(r.failures??[]).flatMap(f=>['AM_'+f.help.code,f.help.reason]),...items.flatMap(x=>
         [targetName(x.target),statuses[itemStatus(x)],x.inbox==='covered'&&x.review.entry.title,labels[x.reason],x.code&&'AM_'+x.code,x.help?.reason,x.limit&&'AM_'+x.limit,x.limitHelp?.reason,scopes[x.scopeChoice],
          ...x.steps?.map(h=>'AM_'+h.code)??[],x.isolated?isolationCause(x):data.versions.find(v=>v.id===x.version)?.title])]
      if(!values.join(' ').toLowerCase().includes(query))continue
      list.append(eventCard(r,topic,items))
      count++
    }
    for(const [status,rows] of Object.entries(folded)){
      if(!rows.length)continue
      const title=status==='interrupted'?'中断且无写回记录':statuses[status]
      const group=el('details','org-box wb-quiet',el('summary','',title+' · '+rows.length+' 条，无需逐条审核'))
      if(status==='unknown')group.append(muted('以下会话缺少收尾通知或写回结果，也没有待审核的候选。仅凭这些回执无法判断是否保存。'))
      group.append(...rows.map(r=>eventCard(r,topicFor(r),r.items)))
      list.append(group)
      count+=rows.length
    }
    if(!count)list.append(empty(query||filterBy?'没有匹配的记录':'暂无会话回执',
      query||filterBy?'可以换个关键词或清除筛选。':'客户端完成项目任务后，这里会显示回执和复核结果。'))
    $('#workspace').replaceChildren(box('org-wrap wb-wrap',head,box('org-content org-columns',list,aside(w))))
  }
  return {open,render:draw,rules,privacy}
})()
