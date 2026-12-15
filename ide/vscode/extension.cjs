const vscode=require('vscode')
const path=require('node:path')
const {outline}=require('./outline.cjs')

function activate(context){
  const {workspace,window,commands}=vscode
  const events=new vscode.EventEmitter()
  const bar=window.createStatusBarItem('agentMemory',vscode.StatusBarAlignment.Left,2)
  bar.name='AgentMemory'
  bar.command='agentMemory.show'
  let groups=[],watcher,timer,folder
  const view=window.createTreeView('agentMemory.outline',{showCollapseAll:true,treeDataProvider:{
    onDidChangeTreeData:events.event,
    getChildren:element=>element?element.entries??[]:groups,
    getTreeItem:element=>{
      if(element.entries){
        const item=new vscode.TreeItem(element.label,vscode.TreeItemCollapsibleState.Expanded)
        item.description=String(element.entries.length)
        item.iconPath=new vscode.ThemeIcon(element.kind==='project'?'target':'tasklist')
        if(!element.entries.length)item.command={command:'vscode.open',title:'打开文档',arguments:[vscode.Uri.file(element.file)]}
        return item
      }
      const item=new vscode.TreeItem(element.title)
      item.description=element.date
      const pos=new vscode.Position(element.line,0)
      item.command={command:'vscode.open',title:'定位到来源',arguments:[vscode.Uri.file(element.file),{selection:new vscode.Range(pos,pos),preview:true}]}
      item.iconPath=new vscode.ThemeIcon('markdown')
      item.tooltip=path.basename(element.file)+' · '+(element.line+1)
      return item
    }
  }})
  function refresh(){
    groups=folder?outline(folder.uri.fsPath):[]
    if(groups.length){
      bar.text='$(book) 项目记忆  '+groups.map(g=>g.label+' '+g.entries.length).join(' · ')
      bar.tooltip='查看本地目标和进度，点击标题跳转到原文'
      bar.show()
    }else bar.hide()
    events.fire(undefined)
    return commands.executeCommand('setContext','agentMemory.hasContext',!!groups.length)
  }
  function init(){
    watcher?.dispose()
    const list=workspace.workspaceFolders??[]
    folder=!vscode.env.remoteName&&list.length===1&&list[0].uri.scheme==='file'?list[0]:null
    if(folder){
      const glob=new vscode.RelativePattern(folder,'memory/{project,progress}.md')
      watcher=workspace.createFileSystemWatcher(glob)
      const update=()=>{clearTimeout(timer);timer=setTimeout(refresh,160)}
      watcher.onDidCreate(update)
      watcher.onDidChange(update)
      watcher.onDidDelete(update)
    }
    return refresh()
  }
  context.subscriptions.push(view,events,bar,workspace.onDidChangeWorkspaceFolders(init),
    commands.registerCommand('agentMemory.refresh',refresh),
    commands.registerCommand('agentMemory.show',async()=>{
      await refresh()
      if(groups.length)await commands.executeCommand('agentMemory.outline.focus')
      else window.showInformationMessage('请打开一个含 memory/project.md 和 memory/progress.md 的本地项目。')
    }),{dispose:()=>{watcher?.dispose();clearTimeout(timer)}})
  init()
  // The diagnostic API exposes counts only. No notes or project paths.
  return {snapshot:()=>({loaded:groups.length===2,goals:groups[0]?.entries.length??0,progress:groups[1]?.entries.length??0})}
}
module.exports={activate}
