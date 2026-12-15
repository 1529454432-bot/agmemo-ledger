// Optional documentation build. Run with sharp available to Node.
// The committed GIF is sufficient for tests, packaging and normal use.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const sharp = require('sharp')
const root = path.resolve(__dirname, '..')
const report = JSON.parse(execFileSync(process.execPath, ['scripts/demo.mjs', '--json'], {
  cwd: root, encoding: 'utf8', windowsHide: true
}))
const {simulatedClients:[left,right],project,other,source,rule,query,preview,notesAtPreview,commit,duplicate,notesAfter,location,otherMatches}=report
assert.ok(report.offline && project==='notebook' && other==='calendar' && source==='README.md')
assert.equal(rule, 'Keep the original date and tags when exporting notes.')
assert.match(location, /^memory\/decisions\.md#L\d+$/)
const W=1080, H=538
const ink='#102e30', teal='#006d5d', pale='#daf0e7', faded='#4d6865', muted='#d7e4dc'
const bg='#f6f7f1', sunny='#ffcc77'
const r=(x,y,w,h,color,radius=12)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+color+'" rx="'+radius+'"/>'
const dot=(x,y,a,fill)=>'<circle cx="'+x+'" cy="'+y+'" r="'+a+'" fill="'+fill+'"/>'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const tx=(x,y,txt,size=20,c=ink,bold=false,fixed=false,anchor='start')=>
  '<text font-family="'+(fixed?'Consolas,monospace':'Segoe UI,Arial,sans-serif')+'" font-size="'+size+'" fill="'+c+'" x="'+x+'" y="'+y+'" font-weight="'+(bold?700:400)+'" text-anchor="'+anchor+'">'+esc(txt)+'</text>'
const steps=[
  [left, project, 'Preview', 'Check the source', 'memory_record', 'Evidence', source, 'Proposed note', preview, notesAtPreview+' notes changed'],
  [left, project, 'Confirm', 'Write once', 'memory_record', 'Same request twice', 'confirm + retry', 'Saved note', commit, notesAfter+' note  /  '+duplicate+' blocked'],
  [right,project, 'Recall', 'Switch clients', 'memory_search', 'Query', '"'+query+'"', 'Matched note', 'found', location],
  [right,other, 'Isolate', 'Switch projects', 'memory_search', 'Same query', '"'+query+'"', 'Matched notes', 'isolated', otherMatches+' matches in '+other]
]
function scene(active,progress=1){
  const [client,workspace,,,tool,label,value,heading,status,result]=steps[active]
  const lines=[
    '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'">',
    r(0,0,W,H,bg,0),r(36,28,48,48,teal,13),
    '<path fill="none" stroke="white" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" d="M48 46l12-6 12 6-12 6z M48 53l12 6 12-6M48 60l12 6 12-6"/>',
    tx(100,63,'AgentMemory',30,ink,true),r(777,32,266,39,'#e5ece3',20),dot(802,52,5,teal),
    tx(818,59,'OFFLINE MCP SIMULATION',16,teal,true),
    tx(38,139,'One note, two clients.',36,ink,true),
    tx(38,171,'Trace an export rule to its source.',20,faded),
    r(64,224,3,224,muted,1),r(64,222,3,74*active,teal,1),
  ]
  steps.forEach(([,,title,detail],i)=>{
    const y=228+i*74
    if(i===active) lines.push(r(35,y-31,350,62,pale,15))
    lines.push(dot(65,y,19,i===active?teal:i<active?ink:'#e0e9e0'),
      tx(65,y+7,i+1,19,i<=active?'white':faded,true,false,'middle'),
      tx(100,y+7,title,22,i===active?teal:ink,true),tx(221,y+6,detail,18,faded))
  })
  lines.push(r(424,103,620,396,ink,24),dot(457,143,6,sunny),
    tx(474,151,client,23,'white',true),tx(1010,151,workspace,22,'#a0e4cc',true,true,'end'),
    r(455,173,555,1,'#345355',0),
    tx(456,215,tool,25,'#aff2d8',true,true),tx(456,251,label,18,'#bfd5cf'),
    tx(1009,251,value,20,'white',false,true,'end'),
    r(453,272,559,130,'#203f41',14),tx(474,305,heading,17,'#b6d6cc',true),
    tx(474,343,active===3?'No notebook results appear here.':rule.split(' when ')[0],25,'white',true),
    tx(474,377,active===3?'Each project has a separate index.':'when '+rule.split(' when ')[1],22,'#deebe6'),
    r(455,425,132,42,sunny,12),tx(521,453,status,20,ink,true,true,'middle'),
    tx(607,453,result,21,'white',false,true),
    r(448,491,572,3,'#345355',2),r(448,491,572*(active+progress)/4,3,'#95e4c1',2),'</svg>')
  return Buffer.from(lines.join(''))
}
async function render(){
  const frames=[],delay=[]
  // Hold every step long enough to read. Only the progress line changes during a step.
  for(let n=0;n<steps.length;n++){
    for(let k=1;k<=6;k++){
      frames.push(await sharp(scene(n,k/6)).removeAlpha().toColourspace('srgb').raw().toBuffer())
      delay.push(500)
    }
  }
  const gif=await sharp(Buffer.concat(frames),{raw:{width:W,height:H*frames.length,channels:3,pageHeight:H}})
    .gif({loop:0,delay,colours:192,dither:0,effort:8}).toBuffer()
  const meta=await sharp(gif,{animated:true}).metadata()
  assert.equal(meta.pages,frames.length)
  assert.equal(meta.pageHeight,H)
  assert.ok(gif.length<2*1024*1024)
  const out=path.join(root,'docs','assets','handoff.gif')
  fs.mkdirSync(path.dirname(out),{recursive:true})
  fs.writeFileSync(out,gif)
  console.log(JSON.stringify({pages:meta.pages,bytes:gif.length,sha256:createHash('sha256').update(gif).digest('hex')}))
}
render().catch(error=>{console.error(error.message);process.exitCode=1})
