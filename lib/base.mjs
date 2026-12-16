import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

export const home = fileURLToPath(new URL('../', import.meta.url))
export const types = ['project','progress','decisions','mistakes','profile']
export const categoryNames=Object.freeze({general:'通用',research:'研究',software:'软件开发',learning:'学习',writing:'文档创作'})
export const writeDefaults=Object.freeze({maxEntries:3,taskMinutes:60,reviewOnly:Object.freeze([]),auditEnabled:false})
export function writeRules(values={},category='general'){
  requireThat(values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).every(k=>Object.hasOwn(writeDefaults,k)),
    '不支持此写回规则')
  const cfg={...writeDefaults,...category==='research'?{taskMinutes:1440}:{},...values}
  const {taskMinutes,maxEntries,reviewOnly,auditEnabled}=cfg
  requireThat(Number.isSafeInteger(taskMinutes)&&taskMinutes>=1&&taskMinutes<=1440,'任务有效期应为 1 到 1440 分钟')
  requireThat(Number.isSafeInteger(maxEntries)&&maxEntries>=1&&maxEntries<=5,'单轮保存上限应为 1 到 5 项')
  requireThat(typeof auditEnabled==='boolean'&&Array.isArray(reviewOnly)&&new Set(reviewOnly).size===reviewOnly.length&&
    reviewOnly.every(k=>['progress','mistakes'].includes(k)),'复核设置无效')
  return {...cfg,reviewOnly:reviewOnly.toSorted()}
}
export const labels = {verified:'已验证',request:'用户要求',hypothesis:'推测',limitation:'局限性',open:'未解决'}
export const hash = data => createHash('sha256').update(data).digest('hex')
export const norm = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
export const requireThat = (ok,msg) => { if (!ok) throw new Error(msg) }
export function day(d = new Date()) {
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const d = new Date(value+'T00:00:00Z')
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10) === value
}
export function within(dir,f) {
  const rel = path.relative(dir,f)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)
}
export function trustedPath(root,relative,kind='file') {
  const p=path.resolve(root,relative)
  requireThat(within(root,p),'文件路径越界')
  const s=fs.lstatSync(p,{throwIfNoEntry:false})
  requireThat(s && !s.isSymbolicLink() && (kind==='file' ? s.isFile() && s.nlink===1 : s.isDirectory()),'文件或目录不存在、为链接或类型不符')
  requireThat(within(root,fs.realpathSync.native(p)),'文件链接越界')
  return p
}
export function projects(base=home,{allowEmpty=false}={}) {
  if(allowEmpty&&!fs.lstatSync(path.join(base,'projects.local.json'),{throwIfNoEntry:false}))return []
  const file=trustedPath(base,'projects.local.json')
  const map=JSON.parse(fs.readFileSync(file,'utf8')).projects
  requireThat(map&&typeof map==='object'&&!Array.isArray(map)&&(allowEmpty||Object.keys(map).length>0),'缺少项目注册表')
  const out=[]
  for(const [id,cfg] of Object.entries(map)) {
    requireThat(/^[a-z][a-z0-9_-]{0,39}$/.test(id) && !/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(id),'项目 ID 无效')
    requireThat(path.isAbsolute(cfg.root),'项目根必须为绝对路径')
    const online=fs.existsSync(cfg.root)
    const root=online ? fs.realpathSync.native(cfg.root) : path.resolve(cfg.root)
    requireThat(root!==path.parse(root).root && (!online||fs.lstatSync(root).isDirectory()),'项目根无效')
    requireThat(!out.some(p=>within(root,p.root)||within(p.root,root)),'项目根重叠')
    const synonyms=(cfg.synonyms??[]).map(group=>group.map(norm).filter(t=>t.length>1))
    const category=typeof cfg.category==='string'&&Object.hasOwn(categoryNames,cfg.category)?cfg.category:'general'
    out.push({id,root,base:path.resolve(base),label:cfg.label??id,synonyms,category,
      ...cfg.writeback!==undefined?{writeback:writeRules(cfg.writeback,category)}:{}})
  }
  return out
}
export function selectProject(list,id,cwd=process.cwd()) {
  const actual=id ? null : fs.realpathSync.native(cwd)
  const p=list.find(p=>id ? p.id===id : within(p.root,actual))
  requireThat(p,'请选择已登记项目，或在对应项目目录中运行')
  return p
}
export function validateCwd(project,cwd) {
  requireThat(typeof cwd==='string' && path.isAbsolute(cwd) && within(project.root,fs.realpathSync.native(cwd)),'当前目录与绑定项目不一致')
}
export function sensitive(s) {
  return sensitiveContent(s)||/(?:\b[A-Z]:[\\/]|\\\\[^\s\\]+\\|\/(?:home|Users)\/)/iu.test(s.normalize('NFKC'))
}
// A path can be removed for a local summary. Other private content must
// reject the whole turn even if it appears inside the path being removed.
export function sensitiveContent(s) {
  const localKey=process.env.AGENT_MEMORY_CACHE_KEY
  if((localKey?.length===44&&s.includes(localKey))||/AGENT_MEMORY_CACHE_KEY["']?\s*[:=]\s*\S+/iu.test(s.normalize('NFKC')))return true
  return /(?:^|[^\p{L}\p{N}_]|[\p{Script=Han}])(?:password|passwd|api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|secret|authorization|密码|口令|密钥|令牌|私钥|账号)["']?\s*[:=：]\s*["']?\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\bBearer\s+[a-z0-9._~+/=-]{8,})|(?:sk[-_]|gh[pousr]_|github_pat_|AKIA|AIza|xox[baprs]-)[A-Za-z0-9_.-]{12,}|\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}|(?:https?:\/\/[^\s\/]+:[^\s\/]*@|[?&](?:sig|signature|auth|code|key|token|secret|x-amz-signature)=[^&\s]+)|(?<![\w.+-])[\w.+-]+@[\w-]+\.[a-z]{2,}/iu.test(s.normalize('NFKC'))
}
export function safeText(s) {
  requireThat(typeof s==='string' && !sensitive(s),'疑似敏感字段或本机路径，已停止处理，请先脱敏')
  requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/u.test(s),'文本含控制字符')
}
export function readSource(p) {
  requireThat(fs.statSync(p).size<=1024*1024,'单份记忆超过 1 MiB，请先整理归档')
  const text=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(p))
  safeText(text)
  return text
}
export function errorText(e) {
  if(e?.code || sensitive(String(e?.message))) return '本地操作失败，请检查权限、文件与索引状态。'
  return /^[\p{Script=Han}]/u.test(e?.message??'') ? e.message.slice(0,180) : '输入格式或本地配置有误。'
}
