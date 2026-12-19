#!/usr/bin/env node
// Build from a fixed source manifest. Never walk, glob or copy a working tree.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {home,trustedPath,requireThat,hash} from '../lib/base.mjs'
import {zip} from './zip.mjs'

const allowed=[
  'lib/intent-privacy.mjs','tests/intent-privacy.test.mjs','tests/privacy-flow.test.mjs','tests/source-privacy.test.mjs','scripts/check-privacy.mjs',
  'lib/preference-evolution.mjs','lib/preference-signal.mjs','tests/preference-evolution.test.mjs','tests/preference-signal.test.mjs','tests/local-only.test.mjs',
  'docs/privacy-and-preferences.md',
  'docs/assessment.md','docs/node-required.txt',
  'lib/evidence-score.mjs','tests/assessment-score.test.mjs','lib/similarity.mjs','tests/similarity.test.mjs',
  'lib/preference-score.mjs','tests/preference-score.test.mjs','lib/aging.mjs','tests/aging.test.mjs',
  'lib/preference-choice.mjs','tests/preference-choice.test.mjs','tests/preference-review.test.mjs',
  'lib/assessment-queue.mjs','lib/assessment-runner.mjs','tests/global-lifecycle.test.mjs','tests/assessment-series.test.mjs',
  'lib/skill-scope.mjs','tests/skill-scope.test.mjs','ui/skill-scope.js',
  'tests/skill-router.test.mjs',
  'lib/skill-lifecycle.mjs','tests/skill-lifecycle.test.mjs','lib/skill-worker.py','lib/skill-worker.mjs','tests/skill-worker.test.mjs',
  'lib/global-memory.mjs','lib/global-eval.mjs','tests/global-eval.test.mjs','tests/global-link.test.mjs','tests/global-memory.test.mjs',
  'lib/global-rating.mjs','lib/global-screen.mjs','tests/global-screen.test.mjs','tests/global-session.test.mjs',
  'lib/global-context.mjs','tests/global-context.test.mjs',
  'tests/automation.test.mjs','tests/review-inbox.test.mjs','tests/first-run.test.mjs',
  'tests/global-focus.test.mjs',
  'tests/global-assessment.test.mjs','tests/global-rating.test.mjs',
  'ui/global.js','ui/global.css','ui/migration.js','ui/migration.css',
  'lib/shared-scope.mjs','lib/shared-migration.mjs','tests/shared-scope.test.mjs','tests/shared-migration.test.mjs',
  'lib/global-browser.mjs','ui/open-review.css','ui/global-browser.js','tests/global-browser.test.mjs',
  'lib/source-range.mjs','tests/source-range.test.mjs','tests/range-storage.test.mjs','tests/item-isolation.test.mjs','tests/partial-receipt.test.mjs',
  'lib/skills.mjs','lib/delegate.mjs','lib/skill-bridge.mjs','lib/skill-review.mjs',
  'lib/skill-release.mjs','lib/skill-versions.mjs','tests/skill-release.test.mjs',
  'ui/skills.js','ui/skills.css','ui/skill-review.html','ui/skill-review.js','ui/skill-review.css',
  'tests/skills.test.mjs','tests/skill-review.test.mjs','tests/skill-bridge.test.mjs','tests/skill-config.test.mjs',
  'lib/local-paths.mjs','tests/path-input.test.mjs',
  'lib/hook-health.mjs','tests/hook-health.test.mjs',
  'lib/recover.mjs','tests/draft-review.test.mjs','tests/review-link.test.mjs','ui/open-review.html','ui/open-review.js',
  'lib/feedback.mjs','lib/preflight.mjs','tests/preflight.test.mjs','tests/batch-client.mjs','tests/admission-settings.test.mjs','tests/admission-eval.test.mjs',
  'lib/temporary.mjs','lib/study.mjs','tests/window.test.mjs','tests/research.test.mjs',
  'lib/outcomes.mjs','lib/writeback.mjs','tests/outcomes.test.mjs',
  'lib/writeback-admin.mjs','lib/evidence.mjs','tests/diagnosis.test.mjs','tests/continuity.test.mjs',
  'lib/outcome-audit.mjs','tests/admission.test.mjs',
  'lib/claims.mjs','tests/claims.test.mjs',
  'lib/history.mjs','tests/history.test.mjs',
  'lib/quality.mjs','tests/quality.test.mjs',
  'lib/ledger.mjs','tests/ledger.test.mjs',
  'lib/organize.mjs','tests/organize.test.mjs',
  'lib/review.mjs','tests/review.test.mjs',
  'lib/organizer-admin.mjs',
  'lib/session.mjs','tests/session.test.mjs',
  'lib/knowledge.mjs','tests/knowledge.test.mjs',
  'lib/provider.mjs','tests/provider.test.mjs',
  'ui/organize.js','ui/organize.css','ui/knowledge.js',
  'ui/writeback.js','ui/writeback.css',
  'ui/research.js','ui/research.css',
  'docs/organize.md','docs/writeback.md',
  '.gitattributes','.gitignore','LICENSE','NOTICE','README.md','README.zh-CN.md','CHANGELOG.md','CONTRIBUTING.md',
  '.github/workflows/ci.yml','.github/ISSUE_TEMPLATE/bug_report.md','.github/ISSUE_TEMPLATE/feature_request.md',
  '.github/PULL_REQUEST_TEMPLATE.md','Open-AgentMemory.cmd','THIRD_PARTY.md','SECURITY.md',
  'cli.mjs','mcp.mjs','antigravity.mjs','hooks.mjs','browse.mjs','acp.mjs','lib/acp.mjs','tests/acp.test.mjs',
  'lib/intent.mjs','lib/semantic-choice.mjs','lib/rejections.mjs','lib/recent.mjs','tests/cache.test.mjs','tests/encryption.test.mjs',
  'lib/manager.mjs','lib/demo-manager.mjs','ui/app.js','ui/index.html','ui/style.css','tests/manager.test.mjs',
  'ui/hub.html','ui/hub.css','ui/hub.js','tests/hub.test.mjs',
  'lib/base.mjs','lib/embed.mjs','lib/pool.mjs','lib/inference.mjs','lib/notes.mjs','lib/policy.mjs','lib/protocol.mjs','lib/record.mjs',
  'lib/search.mjs','lib/service.mjs','lib/setup.mjs','lib/store.mjs','lib/tokens.mjs','lib/turns.mjs',
  'scripts/runtime.ps1','scripts/demo.mjs','scripts/package.mjs','scripts/zip.mjs',
  'scripts/probe-acp.mjs','scripts/probe-editor.mjs','scripts/render-demo.cjs','scripts/check-release.mjs','scripts/check-upgrade.mjs',
  'tests/intent.test.mjs','tests/denial.test.mjs','tests/discovery.test.mjs','tests/codex.test.mjs',
  'lib/auto-onboard.mjs','tests/auto-onboard.test.mjs',
  'tests/helpers.mjs','tests/antigravity.test.mjs','tests/clients.test.mjs','tests/core.test.mjs',
  'tests/editor.test.mjs','tests/model.test.mjs','tests/pool.test.mjs','tests/setup.test.mjs','tests/writes.test.mjs','tests/package.test.mjs',
  'ide/vscode/package.json','ide/vscode/extension.cjs','ide/vscode/outline.cjs','ide/vscode/test.cjs','ide/vscode/README.md',
  'docs/portable.md','docs/preferences.md','docs/skills.md','docs/checklist.md','docs/try-gemini.md','docs/assets/architecture.svg','docs/assets/handoff.gif'
]
function read(name) {
  const file=trustedPath(home,name)
  if(name==='docs/assets/handoff.gif'){
    requireThat(fs.statSync(file).size<2*1024*1024,'Unusually large demo')
    const bytes=fs.readFileSync(file)
    requireThat(bytes.subarray(0,6).toString()==='GIF89a'&&
      hash(bytes)==='2bddfc0aae017898a1111e1c537dc736a0f9fe198fef177882e92ed246b81b3e','Review the rendered demo and its checksum')
    return bytes
  }
  requireThat(fs.statSync(file).size<262144,'拒绝打包超出预期大小的文件')
  return new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(file)).replaceAll('\r\n','\n')
}
export function sources(){
  const files=new Map(allowed.map(n=>[n,read(n)]))
  const pkg=JSON.parse(read('package.json'))
  requireThat(/^\d+\.\d+\.\d+$/.test(pkg.version),'版本格式错误')
  delete pkg.scripts.benchmark
  files.set('package.json',JSON.stringify(pkg,null,2)+'\n')
  for(const [name,content] of files){
    if(Buffer.isBuffer(content))continue
    requireThat(!/[\0]|\b[A-Za-z]:[\\/]|\/(?:home|Users)\/[A-Za-z0-9_-]+\/|github_pat_[a-zA-Z0-9_]{12,}|(?:sk-|ghp_)[a-zA-Z0-9_-]{18,}/u.test(content),'源文件隐私检查未通过 '+name)
    requireThat(!/^(?:data|runtime|clients|downloads|node_modules|memory|dist)\/|(?:^|\/)(?:projects\.local\.json|\.env|.+\.sqlite.*)$/u.test(name),'包含运行数据')
  }
  return files
}
export function vsix(files){
  const prefix='ide/vscode/'
  const plugin=JSON.parse(files.get(prefix+'package.json'))
  const {name,publisher,version}=plugin
  requireThat(version===JSON.parse(files.get('package.json')).version,'Extension version mismatch')
  for(const value of [name,publisher,version])requireThat(/^[a-z0-9.-]+$/.test(value),'扩展标识错误')
  const contentTypes='<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="txt" ContentType="text/plain"/><Default Extension="json" ContentType="application/json"/><Default Extension="md" ContentType="text/markdown"/>'+
    '<Default Extension="cjs" ContentType="application/javascript"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>\n'
  const manifest='<?xml version="1.0" encoding="utf-8"?>\n<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">'+
    '<Metadata><Identity Language="zh-CN" Id="'+name+'" Version="'+version+'" Publisher="'+publisher+'"/>'+
    '<DisplayName>AgentMemory · 项目记忆</DisplayName><Description xml:space="preserve">查看工作区的目标与进度</Description>'+
    '<License>extension/LICENSE.txt</License><Categories>Other</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.90.0"/>'+
    '<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/><Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>'+
    '</Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>'+
    '<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>'+
    '<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>'+
    '<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/></Assets></PackageManifest>\n'
  return zip([['[Content_Types].xml',contentTypes],['extension.vsixmanifest',manifest],
    ['extension/LICENSE.txt',files.get('LICENSE')],['extension/NOTICE.txt',files.get('NOTICE')],
    ...['package.json','README.md','extension.cjs','outline.cjs'].map(s=>['extension/'+s,files.get(prefix+s)])])
}
export function build(){
  const files=sources()
  const version=JSON.parse(files.get('package.json')).version
  const out=path.join(home,'dist')
  if(!fs.existsSync(out))fs.mkdirSync(out)
  trustedPath(home,'dist','directory')
  const artifacts=[['AgentMemory-'+version+'-source.zip',zip(files)],['agent-memory-view-'+version+'.vsix',vsix(files)]]
  const receipts=artifacts.map(([file,bytes])=>({file,bytes:bytes.length,sha256:hash(bytes)}))
  const sums=receipts.map(a=>a.sha256+'  '+a.file+'\n').join('')
  for(const [name,data] of [...artifacts,['SHA256SUMS.txt',sums]]){
    const target=path.join(out,name)
    if(fs.lstatSync(target,{throwIfNoEntry:false}))trustedPath(home,target)
    fs.writeFileSync(target,data)
    requireThat(hash(fs.readFileSync(target))===hash(data),'写出内容不符')
  }
  console.log(JSON.stringify({files:files.size,artifacts:receipts},null,2))
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))build()
