// A passive local view. Never invoke a shell, import workspace code, follow a
// Markdown link, connect to the network or traverse a multi-root workspace.
const fs=require('node:fs')
const path=require('node:path')

function regular(file,directory=false) {
  const st=fs.lstatSync(file)
  if(st.isSymbolicLink()||(directory?!st.isDirectory():!st.isFile()||st.nlink!==1||st.size>1048576))throw Error('invalid source')
}
function outline(folder) {
  try{
    if(!folder||!path.isAbsolute(folder))return []
    const root=fs.realpathSync.native(folder)
    if(root===path.parse(root).root)return []
    const dir=path.join(root,'memory')
    regular(dir,true)
    return [['project','目标'],['progress','进度']].map(([kind,label])=>{
      const file=path.join(dir,kind+'.md')
      regular(file)
      if(path.relative(root,fs.realpathSync.native(file))!==path.join('memory',kind+'.md'))throw Error('unexpected source')
      const text=new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(file))
      if(/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/u.test(text))throw Error('invalid source')
      const entries=[]
      for(const [line,s] of text.split(/\r?\n/).entries()){
        const match=/^## +(\d{4}-\d{2}-\d{2}) +· +(.{1,180})$/u.exec(s)
        if(match){
          const [,date,title]=match
          entries.push({file,line,date,title,hidden:title.includes('【失效】')})
        }else if(entries.length&&s.includes('【失效】'))entries.at(-1).hidden=true
      }
      return {kind,label,file,entries:entries.filter(x=>!x.hidden).slice(0,100)}
    })
  }catch{return []}
}
module.exports={outline}
