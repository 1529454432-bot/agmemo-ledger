// Scope is only a constraint. A destination, a question, or permission to
// keep a summary is never evidence of independent work or a user preference.
const raw='(?:原文|原始(?:数据|材料|资料|内容|对话|文本|聊天记录)|对话原文|聊天原文)'
const forbid='(?:不(?:会|要|得|允许|能|可)?|禁止|严禁|请勿|勿|别)'
const repository='(?:写入|进入|上传[到至]?|提交[到至]?|保存[到至]|放入|放进)(?:公开|远程)?(?:代码仓库|仓库|代码库|版本库|GitHub)'
const external='(?:外部(?:模型|服务|平台)|云端|第三方(?:模型|服务|平台)?)'
const store='(?:保存|保留|缓存|存储|记录|留存|存档)'
const exact=rule=>new RegExp('^(?:请|也|并|但|并且|本次|这次|本轮|这轮|默认){0,2}(?:'+rule+')$','iu')
const object=(noun,verb)=>'(?:'+noun+forbid+verb+'|'+forbid+'(?:把|将)?'+noun+verb+'|'+forbid+verb+noun+')'
const repo=exact(object(raw,repository)+'(?:或(?:另)?(?:发|发给|发送给)外部(?:模型|服务))?|'+
  forbid+'(?:写入|上传到|提交到)(?:公开|远程)(?:代码库|仓库|版本库)')
const account=exact('不(?:会)?(?:使用|调用)(?:其他|其它|另(?:外)?)(?:[一二两三四五六七八九十0-9]+个)?(?:账号|账户)')
const model=exact(forbid+'(?:调用|使用|连接)'+external)
const transmit=exact(forbid+'(?:(?:对外|向外)(?:发送|共享|提供|转发)?|外发|外传|上传)'+raw+'?|'+
  object(raw,'(?:发给|传给|发送到|发送给|上传到|保存到|写入)'+external)+'|'+raw+forbid+'(?:外发|外传)|'+
  forbid+'向'+external+'(?:提交|发送|提供|上传)(?:项目信息|文档|数据|资料|材料|'+raw+')?')
const noRaw=exact(object(raw,store)+'|'+raw+'仅用于本次核对')
const summary=exact('(?:请|可以?|只允许|仅允许|允许|仅可|只可|只|仅)(?:在?(?:本地|本机|本项目))?'+
  '(?:保留|保存|记录|写入|留存)(?:的内容限)?(?:本项目)?(?:脱敏后?的?|已验证的|核实后的|可核实的?)?(?:结论|摘要|结果)')
const objectName='(?:这条|本条|这项|这份|该条|本次|这些)?(?:记录|记忆|结果|偏好|内容|信息|数据)?'
const sharing=exact(forbid+'(?:跨项目|向其他项目|与其他项目|对其他项目)?(?:共享|分享|复用|开放)'+objectName+'|'+
  forbid+'(?:把|将)?'+objectName+'(?:加入|写入|进入|存入|收录到|同步到|升级为)(?:全局|跨项目|共享)(?:记忆|偏好|记忆库)?|'+
  forbid+'(?:把|将)?'+objectName+'(?:共享给|发给|同步到|分享给|提供给)其他项目|'+
  forbid+'在其[他它]项目(?:中|内)?(?:使用|保存|共享|可见)|'+
  forbid+'(?:让)?其[他它]项目(?:使用|查看|共享|看到)|本项目之外不可见|'+
  '(?:仅|只)(?:能|允许|限)?(?:(?:保留|保存|记录)在|在)(?:本|当前|这个)项目(?:中|内)?(?:保留|保存|记录|使用|生效|共享|可见)?|'+
  '(?:仅|只)(?:限|允许)本项目(?:使用|保存|可见|保留)?|(?:仅|只有)本项目(?:可以?|能)?(?:查看|使用|可见)|'+
  '(?:'+raw+')?(?:仅|只)在(?:本地|本机)(?:保存|保留|记录|使用)')
const both=exact('(?:外部模型|对外发送)(?:与|和|及)(?:跨项目)?共享(?:均|都)?(?:关闭|禁用)|'+forbid+'共享(?:和|及)对外发送')
const externalEn=/^(?:please )?(?:do not|don['’]?t|never) (?:send|upload|share) (?:the )?(?:original|raw) (?:text|data|message|conversation) (?:externally|to (?:a |an )?(?:third party|external (?:model|service)))$/iu
const shareEn=/^(?:please )?(?:do not|don['’]?t|never) share (?:across projects|with other projects)$/iu

// Only exact notices after a structured question qualify. They come from
// the question author, not the user. Restrictions in answers are separate.
export function handlingNotice(value){
  const s=value.replace(/[ \t]/gu,'')
  return repo.test(s)||account.test(s)||model.test(s)||transmit.test(s)
}

// Protect compact, non-imperative denials as well as the usual "不要…".
// Treat unscoped limits as hard opt-outs, even if a later clause permits
// some other action.
const optOut='(?:不(?:会|想|要|许|能|可|希望|允许|得)?|禁止|严禁|别|勿)'
const local='(?:本地|本机|项目|磁盘|硬盘|这里)'
export const localDenial=new RegExp(optOut+'(?:'+[
  '(?:(?:在|往)'+local+'[中里内上]?)?(?:进行|做|作|留下?)?(?:任何)?(?:保存|留存|存储|记录|记住|缓存|存档|归档|落盘|持久化|写回|写入|留痕)',
  '(?:建立|生成|创建|保留|更新|加入|形成|新增|留下)(?:任何|新的?)?(?:长期|短期|项目|本地|本轮)?(?:记忆|笔记|记录|偏好)',
  '(?:进行|做)?(?:本地|本机)(?:存储|保存|记录)',
  '保留(?:任何|原始|原文|资料|内容|对话|聊天|数据|本次|本轮|这[些段次轮份])',
  '(?:把|将)?(?:'+raw+')?存(?:下来|[到在入]'+local+')',
  '在'+local+'[中里内上]?(?:保留|存|记)'
].join('|')+')','u')
export const operationDenial=/(?:不(?:要|允许|可|能)?|禁止|别|请勿)(?:再|直接|去)?(?:改(?:代码|动|文件|配置)|编辑|执行|写代码|操作文件|使用(?:其[他它]|另(?:外)?)(?:[一二两三四五六七八九十0-9]+个)?(?:账号|账户))/u
// Less precise forms can only tighten handling. Do not erase a clause
// with an unrecognized subject, a mixed instruction or a quoted example.
const restrictedDestination=/(?:不|(?:不(?:许|可|能|要|准|得|允许|希望)|禁止|严禁|别|勿)[^。,;!\n?]{0,24})(?:共享|分享|外传|外发|传出|对外|跨项目|上传|发送|发给|发往|发到|传给|用于训练|(?:同步到|写入|提供给|向|在|用于|让)(?:第三方|外部|其[他它]项目|全局))|\b(?:don['’]?t|do not|never|avoid)\s+(?:\w+\s+){0,4}(?:share|upload|send|publish)\b/iu

// Split at actual clause boundaries, never match arbitrary text before or
// after a destination. Inspect all remaining clauses with the hard guards.
// Only bounded, fixed-purpose booleans may leave the intent layer.
export function scopedPrivacy(text){
  const limits={}
  let allowSummary=false
  const independent=text.split(/([。,;!.\n])/u).map(value=>{
    if(value.length<2)return value
    if(value.length>200){
      if(restrictedDestination.test(value))limits.destinationUnclear=true
      return value
    }
    const s=value.replace(/[ \t]/gu,'')
    if(both.test(s))limits.shareLimited=limits.externalLimited=true
    else if(repo.test(s))limits.repositoryLimited=true
    else if(model.test(s)||transmit.test(s)||externalEn.test(value.trim()))limits.externalLimited=true
    else if(sharing.test(s)||shareEn.test(value.trim()))limits.shareLimited=true
    else if(noRaw.test(s))limits.rawLimited=true
    else if(summary.test(s)){
      allowSummary=true
      if(/本机|本地|本项目/u.test(s))limits.shareLimited=true
      if(/只|仅|内容限/u.test(s))limits.summaryLimited=true
    }
    else{
      if(restrictedDestination.test(s)||restrictedDestination.test(value))limits.destinationUnclear=true
      return value
    }
    return '□'
  }).join('')
  if(!Object.keys(limits).length)return
  return {independent,deny:limits.destinationUnclear||limits.rawLimited&&!allowSummary,
    privacy:{noRaw:true,noShare:true,noExternal:true,...limits}}
}
