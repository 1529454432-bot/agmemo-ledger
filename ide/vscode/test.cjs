// Loaded only by --extensionTestsPath against an isolated editor profile.
const vscode=require('vscode')
const fs=require('node:fs')
const assert=require('node:assert/strict')
exports.run=async()=>{
  const ext=vscode.extensions.getExtension('local-agent-memory.agent-memory-view')
  assert.ok(ext)
  for(let i=0;i<150&&!ext.isActive;i++)await new Promise(r=>setTimeout(r,100))
  assert.ok(ext.isActive,'extension did not activate automatically')
  const result=ext.exports.snapshot()
  assert.ok(result.loaded&&result.goals>0&&result.progress>0,'goals or progress missing')
  await vscode.commands.executeCommand('agentMemory.show')
  fs.writeFileSync(process.env.AM_EDITOR_RECEIPT,JSON.stringify({...result,version:vscode.version,auto:true}),{flag:'wx'})
}
