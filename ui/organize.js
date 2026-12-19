'use strict'
const organizer=(()=>{
  const panels={pending:'待审核',history:'来源复核',graph:'知识图谱',handoff:'阶段交接',versions:'版本记录',schedule:'整理设置'}
  const engines={manual:'仅手动',session:'现有客户端',independent:'独立模型'}
  const actors={codex:'Codex',antigravity:'Antigravity',provider:'独立模型',rules:'本机规则',manager:'管理台',cli:'命令行'}
  const names={merge:'合并',conflict:'可能冲突',supersede:'替代',link:'关联',promote:'长期候选',append:'新增',edit:'编辑',delete:'删除',undo:'回滚'}
  const reasons={tick:'周期检查',interval:'定期间隔',threshold:'达到条数',expiry:'临近到期',milestone:'里程碑',weekly:'定期深度检查',queue:'手动排队',deep:'全面检查',local:'本机扫描'}
  const queueStates={idle:'空闲',busy:'整理中',queued:'等待领取',cooldown:'稍后重试',budget:'今日额度已用完',waiting:'等待空闲',review:'待审核已满'}
  const relationNames={supports:'支持',depends:'依赖',resolves:'解决',causes:'导致',contradicts:'与之冲突',supersedes:'替代',related:'关联'}
  const input=request=>({op:'organize',request:JSON.stringify(request)})
  const run=(action,extra={},back)=>review(input({action,...extra}),back)
  const div=(cls,...kids)=>el('div',cls,...kids)
  const muted=text=>el('p','org-muted',text)
  const sub=text=>el('small','org-caption',text)
  const line=(left,right)=>div('org-line',el('span','',left),el('b','',right))
  const tag=(label,cls='')=>el('span','org-tag '+cls,label)
  const row=(...kids)=>div('org-flex',...kids)
  const gap=()=>el('span','spacer')
  const matches=(...values)=>values.join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
  let page='pending',historyFilter='review'
  function open(tab){
    if(tab==='history'&&page!=='history'&&data.organize.aging?.length){
      const aging=data.organize.aging
      historyFilter=aging.some(x=>x.action==='review')?'review':aging.some(x=>x.action==='archive')?'archive':'all'
    }
    page=tab
    search.value=''
    render()
    $('#workspace').scrollTop=0
  }
  function overview(s){
    const {settings:p,queue:q,used}=s,queued=q.status!=='idle'
    const primary=button(queued?'取消排队':'加入队列',()=>run(queued?'cancel':'queue'),queued?'outline':'primary',queued?'x':'organize')
    primary.disabled=!queued&&!s.changes
    const deep=button('全面检查',()=>run('deep'),'outline')
    deep.disabled=queued||!s.total
    const waiting=q.status==='busy'?actors[q.actor]+' 领取 · '+stamp(q.until)+' 到期':
      q.status==='waiting'?stamp(q.until)+' 后检查空闲状态':q.status==='review'?'请先处理待审核建议。':
      q.status==='cooldown'?stamp(q.retryAt)+' 后重试':queued?(reasons[q.reason]||'整理任务')+' · 还剩 '+q.remaining+' 条':
      s.lastAt?'上次完成于 '+stamp(s.lastAt):'尚未运行模型整理'
    const summary=div('org-box org-summary',row(sub('本项目队列'),gap(),tag(queueStates[q.status],'state')),
      row(el('strong','org-value',String(s.changes)),el('span','org-muted','条待整理')),muted(waiting),row(primary,deep))
    const info=p.mode==='independent'?'需在终端单独启动执行器。模型只会提交待审核建议。':
      '排队后，在下一轮允许写回的项目任务中邀请客户端。未连接时任务会保留。'
    summary.append(muted(info))
    const format=n=>n.toLocaleString('zh-CN')
    const meter=el('progress')
    meter.max=p.dailyTokens
    meter.value=used.tokens
    meter.setAttribute('aria-label','今日估算用量')
    const usage=div('org-box',row(sub('今日用量'),gap(),button('设置',()=>open('schedule'),'org-text','rules')),
      line('执行方式',engines[p.mode]),line('模型批次',used.calls+' / '+p.dailyCalls),
      line('估算用量',format(used.tokens)+' / '+format(p.dailyTokens)),meter,muted('按项目独立计数，本机午夜重置。'))
    const rail=div('org-rail',summary,usage)
    if(s.log.length){
      const log=div('org-box',sub('最近活动'))
      for(const x of s.log.slice(0,4)){
        const action={accept:'已采纳',reject:'已忽略',relate:'添加关系',unlink:'移除关系',completed:'新增 '+(x.count||0)+' 条建议',retry:'等待重试'}[x.status]
        log.append(div('org-event',row(el('b','',actors[x.actor]||'本机'),gap(),sub(stamp(x.at))),
          muted([reasons[x.reason]||names[x.reason],action].filter(Boolean).join(' · '))))
      }
      rail.append(log)
    }
    return rail
  }
  function nominate(item){
    const note={},controls=[el('p','','该话题未经核实。请自行补充结论、验证办法与项目依据，保存为长期推测。')]
    for(const [key,label,max] of [['title','标题',64],['summary','推测',420],['verify','核实方法',180],['source','依据名称',120],['ref','项目内相对文件路径',220]]){
      const field=el(key==='summary'?'textarea':'input')
      if(key==='summary')field.rows=4
      else field.type='text'
      field.maxLength=max
      note[key]=field
      controls.push(el('label','',label,field))
    }
    const next=()=>run('accept',{id:item.id,note:Object.fromEntries(Object.entries(note).map(([k,v])=>[k,v.value]))},show)
    const show=()=>modal('补充项目依据',controls,[cancel(),button('预览推测',next,'primary')])
    show()
  }
  function evidence(r){
    const card=div('org-source',sub([r.date,kinds[r.kind]||'临时话题',...r.flags.map(f=>states[f])].join('  ·  ')),
      el('h4','',r.title),el('p','',r.text))
    if(r.concerns?.length)card.append(sub(r.concerns.map(k=>data.organize.history.reasons[k]).join(' · ')))
    if(r.expires)card.append(sub(stamp(r.expires)+' 到期'))
    return card
  }
  function priorityDetails({score,factors},reason){
    const details=el('details','org-score',el('summary','','复核优先级 '+score+' / 100 · 查看依据'))
    if(reason)details.append(muted(reason))
    for(const {reason,points} of factors??[])details.append(line(reason,points>0?'+'+points:String(points)))
    return details
  }
  function draftCard(item,ratings){
    const id=item.id
    const aim={merge:'预览合并',supersede:'预览替代',link:'预览关系',conflict:'标记冲突',promote:'补充依据'}
    const accept=()=>item.type==='promote'?nominate(item):run('accept',{id})
    const meta=row(tag(names[item.type],item.type),sub(actors[item.actor]+' · '+stamp(item.at)),gap())
    const title=item.title||({link:'建议添加「'+relationNames[item.relation]+'」关系',conflict:'两条记录可能冲突',supersede:'第一条可能已替代第二条',promote:'提名为长期推测'})[item.type]
    const content=div('org-box draft sensitive',meta,el('h3','',title),
      muted(item.reason||'本条建议仅保存话题编号。临时话题到期或删除后，候选自动失效。'),
      div('org-pair',...item.evidence.map(evidence)),
      row(button('忽略',()=>run('reject',{id}),'org-text'),gap(),button(aim[item.type],accept,'outline','chevron')))
    if(item.priority){
      const {source,reason}=item.priority
      const title=item.evidence.find(x=>x.id===source)?.title
      content.querySelector('.org-pair').before(priorityDetails(ratings.get(source)??item.priority,reason+(title?'本项取自「'+title+'」。':'')))
    }
    return content
  }
  function pending(s){
    const list=s.drafts.filter(x=>matches(names[x.type],x.title,x.reason,...x.evidence.flatMap(r=>[r.title,r.text])))
    const local=button('本机扫描',()=>run('suggest'),'outline','search')
    const left=div('org-list',row(el('h2','',list.length?'待审核建议 · '+list.length:'待审核建议'),gap(),local))
    if(list.length){
      const ratings=new Map(s.aging.map(r=>[r.id,r]))
      left.append(...list.map(item=>draftCard(item,ratings)))
    }
    else if(search.value)left.append(empty('没有匹配的建议','换一个标题或关键词试试。'))
    else left.append(div('org-welcome',icon('organize'),el('h3','','目前没有待审核建议'),
      muted('本机扫描可以发现疑似重复和冲突。加入队列后，也可以让当前项目的客户端分批整理。'),
      button('查看整理设置',()=>open('schedule'),'outline','rules')))
    left.append(muted('所有建议都需要先预览再确认。未审核的内容不会进入长期笔记。'))
    return div('org-columns',left,overview(s))
  }
  const adviceNames={review:'需复核',archive:'建议归档',keep:'建议保留'}
  function history(s){
    search.placeholder='搜索标题、复核原因或建议'
    const {items,total,checked,reasons,staleDays}=s.history
    const issues=new Map(items.map(x=>[x.id,x]))
    const nodes=new Map(s.graph.nodes.map(x=>[x.id,x]))
    const notes=new Map(data.notes.map(x=>[x.id,x]))
    const scan=button('本机核对来源',()=>run('inspect'),'outline','search')
    scan.disabled=!total
    const left=div('org-list',row(el('h2','','长期笔记复核'),gap(),scan))
    const scope='已检查 '+checked+' / '+total+' 条。旧笔记以首次检查为基准。进展和问题超过 '+staleDays+' 天会提示复核。'
    const filters=div('org-aging-filters')
    filters.setAttribute('role','group')
    filters.setAttribute('aria-label','按复核建议筛选')
    for(const [key,label] of [['review','待复核'],['archive','建议归档'],['all','全部']]){
      const count=s.aging.filter(x=>key==='all'||x.action===key).length
      const b=button(label+' '+count,()=>{
        historyFilter=key
        open('history')
        $('.org-aging-filters [aria-pressed=true]').focus({preventScroll:true})
      })
      b.setAttribute('aria-pressed',String(historyFilter===key))
      filters.append(b)
    }
    left.append(filters,muted(scope+' 按优先级从高到低排列，评分不会自动归档或删除。'))
    let count=0
    for(const rating of s.aging){
      if(historyFilter!=='all'&&rating.action!==historyFilter)continue
      const item=nodes.get(rating.id),issue=issues.get(rating.id)
      const labels=(issue?.concerns??[]).map(k=>reasons[k])
      const advice=adviceNames[rating.action]
      if(!matches(item.title,kinds[item.kind],advice,rating.advice,...labels,...rating.factors.map(x=>x.reason)))continue
      const current=notes.get(item.noteId)
      const card=div('org-box draft sensitive',row(tag(advice),...labels.map(text=>tag(text,'conflict'))),
        el('h3','',item.title),sub([kinds[item.kind],item.date,rating.checked?'检查于 '+stamp(rating.checked):'尚未核对'].join(' · ')),
        el('p','org-advice',rating.advice),priorityDetails(rating))
      if(current)card.append(el('details','org-inspect',el('summary','','核对笔记和引用'),el('p','',current.body)))
      const replacement=notes.get(nodes.get(rating.replacement)?.noteId)
      if(replacement)card.append(el('details','org-inspect',el('summary','','与新版「'+replacement.title+'」对照'),el('p','',replacement.body)))
      const actions=row(sub(current?current.file+'#L'+current.line:''),gap())
      if(issue?.canAcknowledge)actions.append(button('已核对，更新基准',()=>run('acknowledge',{id:item.id}),'outline'))
      actions.append(button('查看关系',()=>{focusNote=item.id;open('graph')},'org-text'))
      card.append(actions)
      left.append(card)
      count++
    }
    if(!count)left.append(div('org-welcome',icon('search'),el('h3','',search.value?'没有匹配的记录':historyFilter==='archive'?'暂无归档建议':'当前没有复核提示'),
      muted('每次手动核对最多 48 条，优先检查最久未查看的笔记。文件变动只会提示复核。')))
    const help=div('org-box',el('h2','','复核方式'),
      muted(s.settings.mode==='manual'?'当前仅手动检查。':'整理时按 '+s.settings.intervalHours+' 小时间隔检查，每次最多 12 条。'),
      muted('来源缺失或不可读时，请先检查引用。修改基准前请核对新版依据仍能支持原结论。'),
      muted('本机比对不调用模型，不修改笔记。已标记的冲突和替代关系可在知识图谱中查看。'))
    const guide=div('org-box org-control',el('h2','','如何看分数'),
      muted('复核分越高，越值得先看。每隔 7 天增加 1 分，最多 25 分。所有分项相加后限于 0 至 100 分。'),
      muted('已有依赖或交接引用的内容、决策与故障经验优先保留。出现争议时优先核对。系统不统计搜索次数。'),
      muted('归档建议仅限至少 50 分、已有更新记录替代的普通进展。双方须在 24 小时内核对过来源，且没有冲突或待审变更。'))
    return div('org-columns',left,div('org-rail',guide,help))
  }
  function version(v){
    attempt(async()=>{
      const diff=await api({op:'version',id:v.id})
      const body=[muted(v.file+' · '+stamp(v.at)+' · '+actors[v.actor])]
      for(const [title,items,cls] of [['更改前',diff.removed,'before'],['更改后',diff.added,'after']]){
        body.push(el('h3','',title),el('pre','diff '+cls,items.join('\n\n')||'无对应小节'))
      }
      const show=()=>modal((names[v.op]||'修改')+' · '+v.title,body,
        [cancel(),button('预览回滚',()=>review({op:'undo',id:v.id},show),'primary','back')])
      show()
    })
  }
  function versions(){
    const box=div('org-list')
    const purge=button('清空历史',()=>review({op:'purgeHistory'}),'org-text','trash')
    purge.disabled=!data.versions.length
    box.append(row(el('h2','','版本记录'),gap(),purge),muted('这里记录通过 AgentMemory 保存的变更。回滚会新增一个版本，保留后续无关小节。删除笔记后，历史中的副本仍保留到手动清空。'))
    const list=data.versions.filter(v=>matches(v.title,v.file,names[v.op],actors[v.actor]))
    if(!list.length)box.append(empty('暂无匹配的版本',data.historyError||'保存或编辑一条长期笔记后，可在这里查看变更。'))
    const timeline=div('org-timeline sensitive')
    for(const v of list){
      const item=button('',()=>version(v),'org-revision')
      item.append(tag(names[v.op]||'修改',v.op),div('org-title',el('b','',v.title),sub(v.file+'   ·   '+actors[v.actor]+'   ·   '+stamp(v.at))),gap(),icon('chevron'))
      timeline.append(item)
    }
    box.append(timeline)
    return box
  }

  function schedule(s){
    const values=s.settings,fields={}
    const select=el('select')
    select.append(...Object.entries(engines).filter(([k])=>k!=='independent'||s.provider).map(([k,v])=>new Option(v,k)))
    select.value=values.mode
    fields.mode=select
    const desc=muted('')
    function number(key,label,min,max){
      const field=el('input')
      Object.assign(field,{type:'number',value:values[key],min,max,required:true})
      fields[key]=field
      return el('label','org-input',label,field)
    }
    function option(key,label){
      const input=el('input')
      input.type='checkbox'
      input.checked=values[key]
      fields[key]=input
      return el('label','org-check',input,label)
    }
    const action=button('预览设置',()=>{
      if(!Object.values(fields).every(f=>f.reportValidity()))return
      const payload=Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,
        f.type==='checkbox'?f.checked:f.type==='number'?f.valueAsNumber:f.value]))
      run('settings',{values:payload})
    },'primary')
    const controls=div('org-list',
      row(el('h2','','整理设置'),gap(),tag('仅当前项目')),
      div('org-box org-control',el('label','org-input','执行方式',select),desc),
      div('org-box org-control',el('h3','','触发条件'),muted('仅在资料有变化时检查。以下任一条件满足且达到空闲时间，即可排队。手动排队会跳过等待。'),
        div('org-fields',number('intervalHours','常规间隔（小时）',1,720),number('threshold','累计新增或修改（条）',1,500),
          number('deepDays','深度检查间隔（天）',1,90),number('idleMinutes','空闲时间（分钟）',0,1440)),
        option('milestones','已验证的里程碑可提前触发'),
        option('includeTopics','允许当前客户端整理标准缓存的话题和脱敏实验摘要'),
        muted('仅整理话题和状态。加密库、聊天原文与个人偏好始终排除。'),
        number('expiryDays','到期前触发（天，0 为关闭）',0,30)),
      div('org-box org-control',el('h3','','每日上限'),div('org-fields',number('dailyCalls','模型批次（次）',1,100),
        number('dailyTokens','估算用量（Token）',4096,1000000)),
        muted('在领取时按资料字节量和预留回复估算。失败也占用额度，实际计费以所用模型为准。')),
      row(gap(),button('重置修改',()=>open('schedule'),'outline'),action))
    const update=()=>{
      desc.textContent=select.value==='session'?'利用已打开的客户端，在符合条件的项目任务中邀请一次。不启动额外的模型服务。':
        select.value==='independent'?'使用已确认的模型端点。需自行启动执行器，关闭后保留工作进度。':
        '只在手动排队后邀请客户端。定时条件暂不生效。'
      fields.includeTopics.disabled=select.value==='independent'
      if(fields.includeTopics.disabled)fields.includeTopics.checked=false
      fields.expiryDays.disabled=!fields.includeTopics.checked
    }
    select.onchange=fields.includeTopics.onchange=update
    update()
    const help=div('org-rail',div('org-box org-control',sub('模型连接'),
      el('h3','',s.provider?s.provider.model:'沿用当前会话'),
      muted(s.provider?s.provider.endpoint:'Codex 或 Antigravity 接收当前项目的资料摘录。'),
      muted('独立模型默认关闭。只能在本机终端配置和确认地址，网页不接收密钥。')),
      div('org-box org-control',sub('处理范围'),muted('整理进度、领取凭据和每日上限按项目隔离。两个客户端同时在线时，同一批资料只分配给其中一个。')))
    if(s.antigravity!=='absent'){
      const compatibility=div('org-box org-control',sub('Antigravity'),muted({
        upgrade:'检测到四工具配置。可单独添加整理工具，保留已有钩子和审批。',
        ready:'当前项目已配置整理工具。升级后请重新连接客户端。',
        custom:'配置有自定义项或暂时无法读取。请自行核对 memory_organize 是否可用。'
      }[s.antigravity]))
      if(s.antigravity==='upgrade')compatibility.append(button('添加整理工具',()=>run('antigravity'),'outline','organize'))
      help.prepend(compatibility)
    }
    if(s.provider)help.append(div('org-box org-control',sub('在安装目录单次运行'),
      el('code','code','node cli.mjs organize run '+s.provider.pin+' -p '+data.project),
      muted('使用 worker 代替 run 可在终端持续运行，按 Ctrl+C 停止。')))
    return div('org-columns',controls,help)
  }
  function draw(){
    const s=data.organize
    const menu=button('返回记忆库',()=>{group='all';search.value='';render()},'org-text','back')
    const strip=div('org-tabs')
    for(const [k,label] of Object.entries(panels)){
      const tab=button(label,()=>open(k))
      tab.setAttribute('aria-current',String(k===page))
      if(k==='history'&&s.aging){
        const count=s.aging.filter(x=>x.action!=='keep').length
        if(count)tab.append(el('span','org-count',String(count)))
      }
      if(k==='pending'&&s.drafts?.length)tab.append(el('span','org-count',String(s.drafts.length)))
      strip.append(tab)
    }
    const head=div('org-head',row(el('h1','','整理与回顾'),gap(),menu),strip)
    search.disabled=!['pending','history','versions'].includes(page)
    if(search.disabled)search.placeholder='搜索建议和版本记录'
    const view=knowledge({div,row,gap,sub,tag,muted,run,input,open,relationNames,actors})
    const box=s.error&&page!=='versions'?empty('暂时无法打开整理库',s.error):({pending,history,versions,schedule,...view})[page](s)
    $('#workspace').replaceChildren(div('org-wrap',head,div('org-content',box)))
  }
  return {open,render:draw,version}
})()
