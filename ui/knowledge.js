'use strict'
let focusNote=''
const compactGraph=matchMedia('(max-width:680px)')
compactGraph.addEventListener('change',()=>{
  if(document.body.classList.contains('organizing')&&document.querySelector('#graphFocus'))organizer.open('graph')
})
function knowledge({div,row,gap,sub,tag,muted,run,input,open,relationNames,actors}){
  const ns='http://www.w3.org/2000/svg'
  function svg(name,attrs={},text){
    const node=document.createElementNS(ns,name)
    for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v)
    if(text)node.textContent=text
    return node
  }
  function visit(id){
    if(!data.notes.some(x=>x.id===id))return toast('笔记已变化，请刷新')
    selected=id
    group='long'
    search.value=filter.value=''
    document.body.classList.add('reading')
    render()
    $('#items [aria-current=true]')?.scrollIntoView({block:'nearest'})
  }
  function focus(id){
    focusNote=id
    open('graph')
    $('#graphFocus')?.focus({preventScroll:true})
  }
  function selector(nodes,id,label){
    const box=el('select','org-select')
    box.setAttribute('aria-label',label)
    for(const n of nodes)box.append(new Option((n.obsolete?'失效 · ':'')+n.title+' · '+n.date,n.id))
    if(id)box.value=id
    return box
  }
  function relate(nodes,id){
    const valid=nodes.filter(x=>!x.obsolete)
    const source=selector(valid,id,'起点'),target=selector(valid,valid.find(x=>x.id!==id)?.id,'终点')
    const relation=el('select','org-select')
    for(const [key,label] of Object.entries(relationNames))relation.append(new Option(label,key))
    const controls=[muted('从第一条指向第二条。关系只保存在本项目的整理库里。'),
      el('label','','起点',source),el('label','','关系',relation),el('label','','终点',target)]
    const next=()=>run('relate',{src:source.value,dst:target.value,relation:relation.value},show)
    const show=()=>modal('添加关系',controls,[cancel(),button('预览关系',next,'primary')])
    show()
  }
  function diagram(center,edges,byId){
    const width=736,height=352
    const art=svg('svg',{viewBox:'0 0 '+width+' '+height,'aria-label':'所选笔记和相邻关系',role:'group'})
    const defs=svg('defs'),marker=svg('marker',{id:'tip',viewBox:'0 0 8 8',refX:7,refY:4,markerWidth:6,markerHeight:6,orient:'auto'})
    marker.append(svg('path',{d:'M0 0L8 4L0 8Z',fill:'#527c6a'}))
    defs.append(marker);art.append(defs)
    function node(n,x,y,main=false){
      const g=svg('g',{transform:'translate('+x+' '+y+')',class:'map-node'+(main?' focus-node':''),
        role:'button',tabindex:0,'aria-label':(main?'打开':'定位')+n.title})
      const title=n.title.length>11?n.title.slice(0,10)+'…':n.title
      g.append(svg('title',{},n.title),svg('rect',{x:-96,y:-35,rx:12,width:192,height:70}),
        svg('text',{x:-82,y:-9,class:'map-kind'},(n.obsolete?'已失效':kinds[n.kind])+'  ·  '+n.date),
        svg('text',{x:-82,y:15,class:'map-title'},title))
      const go=()=>main?visit(n.noteId):focus(n.id)
      g.onclick=go
      g.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();go()}}
      art.append(g)
    }
    const left=edges.filter(e=>e.dst===center.id).slice(0,3)
    const right=edges.filter(e=>e.src===center.id).slice(0,3)
    if(compactGraph.matches){
      const total=left.length+right.length,cy=left.length*94+56
      art.setAttribute('viewBox','0 0 320 '+(total*94+112))
      const column=(items,sign)=>items.forEach((e,i)=>{
        const ny=cy+sign*(i+1)*94,x=sign<0?109:211,shift=sign<0?244:76
        const ey=cy+sign*43,h=shift-sign*i*9
        const curve=sign<0?'M'+(x+96)+' '+ny+' H'+h+' V'+ey+' H214 V'+(cy-36):
          'M106 '+(cy+36)+' V'+ey+' H'+h+' V'+ny+' H'+(x-99)
        art.append(svg('path',{d:curve,fill:'none',stroke:'#739681','stroke-width':1.8,'marker-end':'url(#tip)'}),
          svg('text',{x:sign<0?278:42,y:ny+4,'text-anchor':'middle',class:'map-edge'},relationNames[e.relation]))
        node(byId.get(sign<0?e.src:e.dst),x,ny)
      })
      column(left,-1);column(right,1);node(center,160,cy,true)
      return div('org-map',art)
    }
    const cx=left.length&&right.length?368:left.length?548:right.length?188:368
    function side(list,sign){
      const nx=sign===1?626:110
      list.forEach((edge,i)=>{
        const y=176+(i-(list.length-1)/2)*106
        const outer=nx-sign*99,inner=cx+sign*99,mid=(outer+inner)/2
        const curve=sign===1?'M'+inner+' 176 C'+mid+' 176 '+mid+' '+y+' '+outer+' '+y:
          'M'+outer+' '+y+' C'+mid+' '+y+' '+mid+' 176 '+inner+' 176'
        const ly=(y+176)/2
        art.append(svg('path',{d:curve,fill:'none',stroke:'#739681','stroke-width':1.7,'marker-end':'url(#tip)'}),
          svg('rect',{x:mid-25,y:ly-10,width:50,height:20,rx:5,fill:'#f5f8f3'}),
          svg('text',{x:mid,y:ly+4,'text-anchor':'middle',class:'map-edge'},relationNames[edge.relation]))
        node(byId.get(sign===1?edge.dst:edge.src),nx,y)
      })
    }
    side(left,-1);side(right,1);node(center,cx,176,true)
    if(!edges.length)art.append(svg('text',{x:368,y:249,'text-anchor':'middle',class:'map-kind'},'这条笔记尚无关联'))
    return div('org-map',art)
  }
  function graph(s){
    const {nodes,edges}=s.graph
    if(!nodes.length)return empty('暂无可关联的长期笔记','添加有依据的项目笔记后，可在这里查看关系。')
    const byId=new Map(nodes.map(x=>[x.id,x]))
    const count=id=>edges.filter(e=>e.dst===id||e.src===id).length
    const chosen=byId.get(focusNote)??nodes.reduce((a,b)=>count(b.id)>count(a.id)?b:a)
    focusNote=chosen.id
    const linked=edges.filter(e=>e.src===chosen.id||e.dst===chosen.id)
    const add=button('添加关系',()=>relate(nodes,chosen.id),'outline','link')
    add.disabled=nodes.filter(n=>!n.obsolete).length<2
    const select=selector(nodes,chosen.id,'选择焦点笔记')
    select.id='graphFocus'
    select.onchange=()=>focus(select.value)
    const canvas=div('org-box org-list',row(sub(nodes.length+' 条笔记 · '+edges.length+' 条关系'),gap(),add),
      select,diagram(chosen,linked,byId),muted('箭头从起点指向终点。点击邻近节点切换焦点，点击深绿色节点打开笔记。每侧最多展示三条关系。'))
    const list=div('org-box org-list',el('h3','','全部相邻关系 · '+linked.length))
    for(const {src,dst,relation,derived} of linked){
      const a=byId.get(src),b=byId.get(dst)
      const link=button('',()=>focus(src===chosen.id?dst:src),'map-link')
      link.append(el('span','',a.title),tag(relationNames[relation]+' →'),el('span','',b.title))
      const del=button('移除',()=>run('unlink',{src,dst,relation}),'org-text')
      list.append(div('map-row',link,derived?sub('来自历史'):del))
    }
    if(!linked.length)list.append(muted('可以手动添加关系，也可以在审核页确认来自模型的建议。'))
    const timeline=div('org-box',sub('决策演变'))
    const decisions=nodes.filter(x=>x.kind==='decisions').sort((a,b)=>b.date.localeCompare(a.date))
    if(!decisions.length)timeline.append(muted('暂无决策记录。'))
    for(const n of decisions){
      const step=button('',()=>focus(n.id),'map-step')
      step.setAttribute('aria-current',String(n.id===chosen.id))
      step.append(sub(n.date+' · '+(n.obsolete?'已失效':n.flags.map(f=>states[f]).join('、'))),el('b','',n.title))
      timeline.append(step)
    }
    const note=data.notes.find(x=>x.id===chosen.noteId)
    const tools=div('org-box org-control',sub(kinds[chosen.kind]+' · '+chosen.date),el('h3','',chosen.title),
      muted((note?.body||'').slice(0,240)),button('查看原文',()=>visit(chosen.noteId),'outline','long'))
    return div('org-columns sensitive',div('org-list',canvas,list),div('org-rail',tools,timeline))
  }

  function handoff(){
    const box=div('org-list sensitive',muted('正在核对项目依据…'))
    const headings={progress:'完成事项',decisions:'决策与约定',issues:'问题与修复',risks:'风险与推测',next:'下一步'}
    attempt(async()=>{
      const draft=await api(input({action:'handoff'}))
      if(!box.isConnected)return
      const copy=button('复制交接草案',async()=>{
        try{await navigator.clipboard.writeText(draft.markdown);toast('已复制交接草案')}
        catch{
          const text=el('textarea')
          text.readOnly=true;text.value=draft.markdown;text.rows=13
          modal('选择并复制交接草案',[text],[cancel()])
          text.select()
        }
      },'outline','stage')
      box.replaceChildren(row(el('h2','','阶段交接草案'),gap(),copy),
        muted((draft.actor==='rules'?'由当前有效笔记生成':actors[draft.actor]+' · '+stamp(draft.at)+' · 模型建议待复核')+
          '。未写入长期笔记。可点击来源核对事实、适用条件和依据文件。'))
      const grid=div('handoff-grid')
      for(const [k,label] of Object.entries(headings)){
        const lines=draft.sections[k]
        const part=div('org-box',row(icon(k==='issues'?'mistakes':k==='risks'?'shield':k==='next'?'project':k),el('h3','',label)))
        if(!lines.length)part.append(muted('暂无依据'))
        for(const line of lines){
          const ref=div('org-refs')
          for(const r of line.refs){
            ref.append(button(r.file,()=>visit(r.noteId),'org-text','link'))
            for(const f of r.refs)ref.append(sub(f))
          }
          const detail=div('handoff-line')
          if(line.model)detail.append(tag('模型建议 · 待复核','promote'))
          detail.append(el('p','',line.text),ref)
          part.append(detail)
        }
        grid.append(part)
      }
      box.append(grid)
    })
    return box
  }
  return {graph,handoff}
}
