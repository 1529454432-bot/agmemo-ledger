#!/usr/bin/env node
// Run just the original privacy scenarios. Never print child output, file
// contents, paths or thrown errors. The report goes to stdout only.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'

const checks=[
  ['preference-review','project review link cannot read private details'],
  ['skill-scope','updating an approved guide is a local two-step change'],
  ['source-range','an explicit confidentiality label covers the whole report']
]
function locate(lines,prefix){
  const hits=[]
  for(const [i,line] of lines.entries()){
    const title=/^test\((['"])(.+?)\1,/u.exec(line)?.[2]
    if(title?.startsWith(prefix))hits.push({title,first:i+1})
  }
  assert.equal(hits.length,1)
  const [{title,first}]=hits
  const last=lines.findIndex((line,i)=>i>=first&&/^\}\);?\s*$/u.test(line))+1
  assert.ok(last>first&&last-first<200)
  return {title,first,last}
}
function anchor({lines,first,last},pattern){
  const matches=lines.flatMap((line,i)=>i+1>=first&&i+1<=last&&pattern.test(line)?[i+1]:[])
  assert.equal(matches.length,1)
  return matches[0]
}
function run(home,files){
  const env={...process.env}
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_OPTIONS
  const pattern='^(?:'+files.map(f=>f.title.replace(/[.*+?^$()|[\]{}\\]/gu,'\\$&')).join('|')+')$'
  const test=spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern',pattern,...files.map(f=>f.name)],
    {cwd:home,env,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,windowsHide:true,stdio:['ignore','pipe','pipe']})
  assert.equal(test.status,0)
  const tap=test.stdout.split(/\r?\n/u)
  const passed=tap.flatMap(line=>/^ok \d+ - /u.test(line)?[line.replace(/^ok \d+ - /u,'')]:[])
  assert.deepEqual(passed.sort(),files.map(f=>f.title).sort())
  for(const stat of ['tests 3','pass 3','fail 0','cancelled 0','skipped 0','todo 0'])assert.ok(tap.includes('# '+stat))
}
let stage='加载核验组件'
try{
  const {home,hash,trustedPath,sensitive}=await import('../lib/base.mjs')
  const {evidencePreview}=await import('../lib/evidence.mjs')
  stage='定位原始场景并核对来源'
  const read=name=>fs.readFileSync(trustedPath(home,name))
  const files=checks.map(([key,prefix])=>{
    const name='tests/'+key+'.test.mjs',bytes=read(name)
    const lines=new TextDecoder('utf-8',{fatal:true}).decode(bytes).split(/\r?\n/u)
    return {name,lines,digest:hash(bytes),...locate(lines,prefix)}
  })
  stage='执行三个指定用例并核对通过数量'
  run(home,files)
  stage='验证全文和选段的隐私边界'
  const project={root:home}
  const denied={code:'SENSITIVE_RECORD'}
  function verify(file,first,last,expected){
    const ref=file.name+'#L'+first+'-L'+last
    const preview=evidencePreview(project,ref)
    const selected=file.lines.slice(first-1,last).join('\n')
    if(expected==='eligible'){
      assert.equal(preview.text,selected)
      assert.ok(preview.fingerprint&&!preview.truncated)
    }else{
      assert.deepEqual(preview,denied)
      assert.equal(sensitive(file.lines.slice(first-2,last+1).join('\n')),expected==='direct')
    }
    return first+'–'+last
  }
  const [prefs,skills,labels]=files
  for(const file of files)assert.deepEqual(evidencePreview(project,file.name),denied)
  const prefDirect=verify(prefs,prefs.first,anchor(prefs,/turn\(['"]strict1['"]/u),'direct')
  const prefSafe=verify(prefs,anchor(prefs,/await apply\(.+['"]dismiss['"]/u)+1,prefs.last,'eligible')
  const auth=anchor({...skills,...locate(skills.lines,'skill access links are single use')},/authorization\s*:/iu)
  const skillDirect=verify(skills,auth,auth+1,'direct')
  const skillSafe=verify(skills,skills.first,skills.last,'eligible')
  const end=labels.last+(labels.lines[labels.last]===''?1:0)
  const remote=verify(labels,labels.first,end,'document')
  stage='核对用例文件在执行期间保持不变'
  for(const file of files)assert.equal(hash(read(file.name)),file.digest)
  console.log([
    '# 来源隐私回归验收',
    '',
    '临时项目中独立执行 3 项指定用例。通过 3 项，失败 0 项，跳过 0 项。下列指纹按完整测试文件的原始字节计算。',
    '',
    '## 个人偏好复核',
    '',
    '实测复核入口不能读取私有项目状态。忽略建议后列表清空，切换严格模式后移除剩余建议。',
    '',
    '- 第 '+prefDirect+' 行直接含模拟鉴权表达式，返回 SENSITIVE_RECORD。第 '+prefSafe+' 行可核对，范围外的完整模拟表达式没有影响该选段。',
    '- SHA-256 '+prefs.digest,
    '',
    '## 文字技能更新与回滚',
    '',
    '实测文字技能更新保留原排除项，回滚后单独停用的项目保持停用。后接入项目继承当前默认范围，模拟推荐器共调用一次。',
    '',
    '- 第 '+skillDirect+' 行直接含模拟鉴权表达式，返回 SENSITIVE_RECORD。第 '+skillSafe+' 行可核对，预览与所选原文一致。',
    '- SHA-256 '+skills.digest,
    '',
    '## 文档标记与独立来源',
    '',
    '实测中英文保密标记放在报告末尾时，整份报告和首行选段均被拦截。独立公开来源仍可核对，公开说明对照样例通过。',
    '',
    '- 第 '+remote+' 行及紧邻行未直接命中敏感检查。文件其他位置含混合敏感反例，整份来源检查返回 SENSITIVE_RECORD。',
    '- SHA-256 '+labels.digest,
    '',
    '以上三份完整测试文件均不允许直接引用。结果仅覆盖合成场景和来源判定，不代表已保存项目记忆。'
  ].join('\n'))
}catch{
  console.log('# 来源隐私回归验收\n\n核验未完成。失败阶段为「'+stage+'」。不采用本轮结果。')
  process.exitCode=1
}
