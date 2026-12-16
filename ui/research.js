'use strict'
// Views are built from the current project's filtered summaries. No
// browser storage, raw transcripts, experiment uploads or network calls.
const researchPanel=(()=>{
  const state={reported:'结果待核实',tentative:'推测待验证',running:'进行中',planned:'待执行',failed:'尝试失败'}
  const box=(cls,...kids)=>el('div',cls,...kids)
  const flex=(...kids)=>box('org-flex',...kids)
  const spacer=()=>el('span','spacer')
  const quiet=text=>el('p','org-muted',text)
  const chip=(label,cls='')=>el('span','lab-tag '+cls,label)
  let page='history',series='',left='',right='',focus='',shown=24

  function runs(){
    const seen=new Set(),list=[]
    for(const r of data.recent){
      const s=r.study
      if(!s||seen.has(s.record))continue
      seen.add(s.record)
      const title=(r.summary.split(' · ')[1]||'研究任务').split('、')
        .filter(x=>!['一组','下一步','开始','如何','再来','进行','什么','是否','继续','为什么','研究参数'].includes(x))
        .slice(0,4).join(' · ')||'参数实验'
      for(const [i,run] of (s.runs??[s]).entries()){
        const steps=run.steps.length?run.steps:s.steps
        list.push({key:s.record+'-'+i,series:s.series,r,s,title:run.label?title+' · '+run.label:title,
          steps,parameters:run.parameters,findings:run.findings,status:run.status})
      }
    }
    return list.sort((a,b)=>b.r.at-a.r.at)
  }
  function open(record){
    group='research'
    search.value=''
    page='history'
    left=right=series=''
    focus=record||''
    shown=24
    nav.classList.remove('expanded')
    document.body.classList.remove('reading')
    render()
    if(!record)$('#workspace').scrollTop=0
  }
  function choices(title,options,value,change){
    const select=el('select','org-select lab-select')
    select.setAttribute('aria-label',title)
    for(const [id,name] of options)select.append(new Option(name,id))
    select.value=value
    select.onchange=()=>change(select.value)
    return select
  }
  function see(r){
    group=r.layer
    selected=r.id
    search.value=filter.value=''
    render()
    document.body.classList.add('reading')
    $('#items [aria-current=true]')?.scrollIntoView({block:'nearest'})
  }
  const showState=run=>chip(state[run.status],'lab-'+run.status)
  const tokens=list=>box('lab-values',...list.map(v=>el('code','',highlight(v))))
  function detail(run){
    const {r,s,parameters,findings,steps}=run
    const grid=el('dl','lab-grid')
    const line=(title,value)=>grid.append(el('dt','',title),el('dd','',value))
    if(s.requested.length)line('拟用参数',tokens(s.requested))
    if(s.plan.length)line('计划方法',s.plan.join(' → '))
    if(parameters.length)line('报告参数',tokens(parameters))
    if(steps.length)line('实验过程',highlight(steps.join(' → ')))
    if(findings.length)line('观察与结论',el('strong','lab-finding',highlight(findings.join('、'))))
    if(s.suggested.length)line('建议试用',tokens(s.suggested))
    return grid
  }
  const label=run=>(run.parameters.slice(0,2).join(' / ')||state[run.status])+' · '+stamp(run.r.at)+' · '+run.title
  function setCompare(a,b){
    left=a.key;right=b.key;page='compare'
    draw()
    $('#workspace').scrollTop=0
  }
  function historyView(list){
    const root=box('lab-history')
    for(const run of list.slice(0,shown)){
      const {r,s}=run
      const meta=flex(el('time','lab-time',stamp(r.at)),chip(clients[r.client]),chip(layers[r.layer]),spacer(),showState(run))
      const title=flex(el('h2','',highlight(run.title)))
      if(r.work?.step)title.append(el('small','lab-step','第 '+r.work.step+' 步'))
      const actions=flex(quiet(stamp(r.expires)+' 到期'),spacer(),button('查看来源',()=>see(r),'org-text','link'))
      if(list.length>1){
        const other=list.find(x=>x.key!==run.key&&x.series===s.series)??list.find(x=>x.key!==run.key)
        actions.append(button('对比参数',()=>setCompare(run,other),'outline','columns'))
      }
      root.append(box('lab-point',box('lab-card org-box',meta,title,detail(run),actions)))
    }
    if(list.length>shown)root.append(button('再显示 '+Math.min(24,list.length-shown)+' 组',()=>{shown+=24;draw()},'outline'))
    return root
  }
  const parameterMap=values=>{
    const all=new Map()
    for(const pair of values){
      const [,k,v]=pair.match(/^([^=≈<>≤≥≠]+)([=≈<>≤≥≠].*)$/u)??[null,'其他',pair]
      if(!all.has(k))all.set(k,[])
      all.get(k).push(v.replace(/^=/u,''))
    }
    return all
  }
  function comparison(list){
    const a=list.find(x=>x.key===left)??list[0]
    const b=list.find(x=>x.key===right&&x!==a)??list.find(x=>x.series===a.series&&x!==a)??list.find(x=>x!==a)
    if(!b)return empty('至少需要两组记录','放宽搜索条件，或等待下一组实验结果。')
    left=a.key;right=b.key
    const form=box('lab-picks')
    for(const [which,run,other] of [['实验 A',a,b],['实验 B',b,a]]){
      const select=choices(which,list.map(x=>[x.key,label(x)]),run.key,id=>{
        const value=list.find(x=>x.key===id)
        const second=value===other?run:other
        if(run===a)setCompare(value,second)
        else setCompare(second,value)
      })
      form.append(el('label','lab-picker',flex(el('b','',which),showState(run)),select,
        el('small','',clients[run.r.client]+' · '+layers[run.r.layer]+' · '+stamp(run.r.at))))
    }
    const head=el('thead','',el('tr','',...['比较项','实验 A','实验 B'].map(x=>el('th','',x))))
    const body=el('tbody'),table=el('table','lab-table',head,body)
    let changes=0
    const add=(title,x,y,code=false)=>{
      const one=x?.join('、')||'—',two=y?.join('、')||'—'
      const changed=code&&one!==two
      if(changed)changes++
      const field=v=>el('td',code?'lab-val':'',highlight(v))
      const key=el('th','',title)
      key.scope='row'
      if(changed)key.append(el('span','lab-change','不同'))
      body.append(el('tr',changed?'lab-diff':'',key,field(one),field(two)))
    }
    const first=parameterMap(a.parameters),second=parameterMap(b.parameters)
    for(const k of new Set([...first.keys(),...second.keys()]))add(k,first.get(k),second.get(k),true)
    if(a.s.requested.length||b.s.requested.length)add('拟用参数',a.s.requested,b.s.requested)
    if(a.s.plan.length||b.s.plan.length)add('计划方法',a.s.plan,b.s.plan)
    add('实验过程',a.steps,b.steps)
    add('观察与结论',a.findings,b.findings)
    if(a.s.suggested.length||b.s.suggested.length)add('建议试用',a.s.suggested,b.s.suggested)
    if(a.series!==b.series)form.append(quiet('来自不同研究任务，请先核对实验条件和单位。'))
    return box('lab-comparison',form,box('org-box lab-panel',
      flex(el('h2','','参数与结果'),spacer(),chip(changes+' 项参数有差异','lab-reported')),table,
      quiet('横线表示未提取到相应字段。不同的数值或单位会标出，请回到项目文件核实。')))
  }

  function draw(){
    const all=runs()
    const focused=focus&&all.find(x=>x.s.record===focus)
    if(focused){
      series=focused.series
      shown=Math.max(24,all.filter(x=>x.series===series).indexOf(focused)+1)
    }
    const topics=new Map()
    for(const x of all)topics.set(x.series,x.title+' · '+stamp(x.r.at))
    if(!topics.has(series))series=''
    const q=search.value.trim().toLowerCase()
    const list=all.filter(x=>(!series||x.series===series)&&[x.title,...x.parameters,...x.steps,...x.findings,
      ...x.s.requested,...x.s.plan,...x.s.suggested,clients[x.r.client],state[x.status]].join(' ').toLowerCase().includes(q))
    search.disabled=false
    search.placeholder='搜索参数、方法或实验结果'
    const back=button('返回记忆库',()=>{group='all';search.value='';render()},'org-text','back')
    const tabs=box('org-tabs')
    for(const [id,title] of [['history','实验历史'],['compare','参数对比']]){
      const b=button(title,()=>{page=id;draw();$('#workspace').scrollTop=0})
      b.setAttribute('aria-current',String(page===id))
      tabs.append(b)
    }
    const head=box('org-head',flex(el('h1','','实验记录'),el('span','org-count',all.length+' 组'),spacer(),back),tabs)
    const content=box('org-content lab-body')
    if(all.length){
      const select=choices('研究任务',[['','全部研究任务'],...topics],series,id=>{series=id;shown=24;draw()})
      content.append(box('lab-filter',select,quiet('匹配 '+list.length+' 组 · 临时摘要均需复核')))
    }
    if(!all.length){
      const msg=data.cache.error|| (data.cache.mode==='strict'?'严格模式不保存实验摘要。可在缓存设置中切换。':
        '研究项目收到实验参数或研究结果后会在这里显示。旧话题无法恢复未保留的数值。')
      content.append(empty('还没有实验记录',msg,button('缓存设置',settings,'outline','shield')))
    }else if(!list.length){
      content.append(empty('没有匹配的实验','试试另一个参数或实验方法。',button('清除筛选',()=>{search.value='';series='';draw()},'outline')))
    }else content.append(page==='history'?historyView(list):comparison(list))
    $('#workspace').replaceChildren(box('org-wrap lab-wrap',head,content))
    if(focused){
      const mark=content.querySelectorAll('.lab-card')[list.indexOf(focused)]
      if(mark){
        mark.classList.add('lab-focus')
        mark.scrollIntoView({block:'center'})
      }
    }
    focus=''
  }
  return {draw,open,runs}
})()
