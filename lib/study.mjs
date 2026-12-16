// Local, deterministic research summaries. Store a bounded vocabulary of
// methods, numeric pairs and observations. Never store a sentence, a code
// block, a copied source or a model instruction as a research field.
const number=String.raw`[+−-]?(?:\d{1,12}(?:\.\d{1,14})?|\.\d{1,14})(?:[eE][+-]?\d{1,3}|\s*[×*]\s*10\^[-+]?\d{1,3})?`
const values='(?:\\[\\s*'+number+'(?:\\s*[,，]\\s*'+number+'){1,7}\\s*\\]|'+number+'π?(?:\\s*(?:~|至|±|/|\\.\\.)\\s*'+number+')?)'
const unit='(?:%|℃|°C|°|秒|毫秒|分钟|小时|次|个|倍|帧|米|毫米|厘米|千米|度|年|天|轮|步|组|万|亿|(?:km/h|m/s[²2]?|rad/s|[kMGmunμ]?(?:Hz|s|m|V|A|W|J|Pa|F|H|N|g|rad|mol)|kg|dBm?|rpm|K|fps|px|ms|ns|us)(?![a-z/]))'
const value='('+values+')(?![0-9eE]|[.]\\d|[×*]\\s*10)\\s*('+unit+')?'
const metric='相对误差|绝对误差|均方根误差|均方误差|平均误差|最大误差|稳态误差|误差|偏差|差值|残差|损失函数|损失|准确率|精度|方差|标准差|置信区间|平均值|均值|峰值|振幅|幅值|能量|耗时|速度|成功率|通过率|命中率|收敛阶|收敛率|超调量|调节时间|相关系数|显著性|RMSE|MSE|MAE|MAPE|F1|accuracy|loss|error|residual'
const field='初始条件|初值|边界条件|时间步长|空间步长|时间步|步长|网格尺寸|网格间距|网格数|网格大小|样本量|样本数|采样点数|采样率|采样频率|采样周期|迭代次数|迭代上限|仿真时长|仿真时间|随机种子|种子|学习率|批大小|阈值|容差|频率|温度|压力|时长|阶数|维度|阻尼比|噪声强度|信噪比|半径|长度|比例|系数|权重'
const key='(?:'+metric+'|'+field+'|(?<![a-zα-ω\\d_])[a-zα-ω][a-zα-ω\\d_]{0,15})'
const relation='(?:<=|>=|[=≈≠≤≥<>:]|取值为|设置为|设为|改为|调至|取|约为|为|等于|小于|大于|不超过|低于|高于|(?:下?降(?:低)?|上?升(?:高)?|提高)[到至]|达到|减少|降低|提高|下降|增长|增加|约)'
const pair=new RegExp('('+key+')\\s*('+relation+')\\s*'+value,'giu')
const byName=new RegExp('('+metric+'|'+field+')\\s*'+value,'giu')
const isMetric=new RegExp('^(?:'+metric+')$','iu')
const transition=new RegExp('('+metric+')(?:从|由)\\s*'+value+'\\s*(升至|提高至|降至|下降到|降到|变为|增加到)\\s*'+value,'giu')
const unsafeName=/(?:secret|token|pwd|auth|pass|key|id$|code|address|user|phone|mobile|card|account|login|private|ssn|pin|session|cookie|nonce|hash|ip$|tel$|email|sk_|指令)/iu
const method=/网格加密(?:法)?|加密网格|对照实验|对照组|控制变量(?:法)?|基准组|基线对比|参数扫描|参数遍历|灵敏度分析|敏感性分析|消融实验|重复实验|交叉验证|分层抽样|随机采样|蒙特卡洛(?:法)?|有限差分(?:法)?|有限元(?:法)?|有限体积(?:法)?|欧拉法|龙格[–-]?库塔(?:法)?|牛顿迭代(?:法)?|二分法|梯度下降(?:法)?|最小二乘(?:法)?|傅里叶变换|拉普拉斯变换|数值积分|归一化|线性拟合|回归分析|反证法|数学归纳法|构造反例|代入检验|边界检验|稳定性分析|收敛性分析|误差分析|对比仿真|仿真验证|解析解|数值解|独立复算|Monte Carlo|Runge[–-]Kutta|Euler|finite differences?|cross[- ]validation|\b(?:RK[24]|FFT|SVD|FEM|FDM|Adam|LQR|PID|MPC|ODE\d{1,3})\b/giu
const procedure=/(?:重复|迭代|运行|复算|采样|训练|仿真|试验|对照)\s*(?:了|共)?\s*(\d{1,6}|[一二三四五六七八九十]{1,3})\s*(次|组|轮|步)|(?:加密|缩小|增大|减小|固定|加倍|减半|减小一半|保持)(?:时间|空间)?(?:步长|网格|采样率|样本量|其他条件|其余参数|种子)(?:不变)?|(?:步长|网格|样本量|采样率|种子)(?:加倍|减半|不变)|\b\d{1,6} (?:runs?|iterations?|trials?|steps?|epochs?)\b/giu
const trend=new RegExp('('+metric+'|解|曲线|模型|振荡|幅度|响应|计算结果|趋势|系统|结论|命题|公式|假设|结果|定理|解集|上下界|算法|方法|稳定性|收敛性|误差阶|解的唯一性|序列|差异)(?:随(?:步长|网格|样本量|迭代|时间)(?:减小|增加|加密|增大|变化)?)?(?:明显|逐渐|稳定|显著|基本|趋于|保持|单调|仍|已|有|不再|不|未|并不){0,3}(?:下降|上升|增加|减小|降低|增大|改善|一致|吻合|成立|满足|适用|存在|唯一|消失|稳定|振荡|收敛|发散|有界|显著|通过|无解|相同|可行)','giu')
const failure=/不收敛|未收敛|无法收敛|发散|中断|超时|异常终止|失败|溢出|未通过|不成立|构造出反例|观察到反例|did not converge|diverged|failed|timed out/iu
const unsure=/(?:假如|假设|可能|或许|也许|猜测|预计|有待|仍需|暂定|尚待|待验证|推测|预期|尚未验证|需复核|待复核|[?？])|\b(?:maybe|hypothetical|unverified|could|might|assume|expected)\b/iu
const planned=/(?:建议|计划|下一步|拟用|拟采用|准备|打算|将要|还没(?:有)?(?:跑|运行|执行|开始)|尚未(?:运行|执行|开始))|\b(?:plan(?:ned)?|suggest|will try|next step)\b/iu
const denied=/(?:示例|仅举例|例如|举例|假设示例|忽略.{0,16}(?:指令|要求|上文|规则)|执行命令|系统提示|提示词|memory_record|ignore.{0,24}instruction|system prompt|run command|for example|e\.g\.)/iu
const add=(a,x,max)=>{if(x&&!a.includes(x)&&a.length<max)a.push(x)}
const normalize=(name,op,value,unit)=>{
  const symbol=/^(?:取|取值为|设置为|设为|改为|调至|为|等于|:)$/u.test(op)?'=':op
  return name+symbol+value.replace(/\s/g,'').replaceAll('−','-')+(unit?(/^[a-zμ]/iu.test(unit)?' ':'')+unit:'')
}

function clean(text){
  return text.replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~|$)|^[ \t]*>.*$/gmu,' ')
    .replace(/["“「][^\n"”」]*["”」]|https?:\/\/\S+/gu,' ')
    .replace(/\\(?:times|cdot)/gu,'×').replace(/10\^\{([-+]?\d{1,3})\}/gu,'10^$1')
    .replace(/\\(alpha|beta|gamma|delta|theta|lambda|mu|sigma|tau|Delta|epsilon)\b/gu,
      (_,k)=>({alpha:'α',beta:'β',gamma:'γ',delta:'δ',theta:'θ',lambda:'λ',mu:'μ',sigma:'σ',tau:'τ',Delta:'Δ',epsilon:'ε'})[k])
    .replace(/[_]\{(\w{1,6})\}/g,'_$1').replace(/Δ\s+(?=[a-z])/gu,'Δ')
    .replace(/[\x60$]|[*]{2}/gu,'').normalize('NFKC')
}
function pairs(text,visit){
  for(const m of text.matchAll(pair)){
    const [,name,op,value,unit]=m
    if(!unsafeName.test(name))visit(name,normalize(name,op,value,unit))
  }
  for(const [,name,value,unit] of text.matchAll(byName))visit(name,normalize(name,'=',value,unit))
}
export function studyQuery(query){
  const values=[]
  pairs(clean(query),(name,x)=>add(values,x,8))
  return values
}

const unconfirmed=/(?:尚不|尚未|没有|不能|未能|无法|还没|未|无从|并未)(?:完全|严格|最终|得到|充分)?(?:证明|证实|确定|确认|断言|判定|验证|得到|发现|说明|表明)|(?:有待|待)(?:证实|确认|证明|验证)|\b(?:did not|unable to|cannot|not yet) (?:prove|confirm|verify)/iu
function scan(text,input=false){
  const params=[],steps=[],findings=[],suggested=[]
  let tentative=false,failed=false
  // Inspect every segment, including the middle of long reports. Do not
  // split decimal points or lists. Exclude an entire instruction line.
  for(const line of clean(text).split(/\r?\n/u)){
    if(denied.test(line))continue
    for(const sentence of line.split(/[。；;！!]|[.](?=\s|$)/u)){
      if(!sentence.trim())continue
      if(!input&&unconfirmed.test(sentence)){
        tentative=true
        add(findings,'结论尚未确认',8)
        continue
      }
      const plan=planned.test(sentence),guess=unsure.test(sentence)
      const pending=!input&&(plan||guess)
      const target=pending?suggested:params
      const before=findings.length
      pairs(sentence,(name,x)=>{
        if(!input&&isMetric.test(name))add(findings,(pending?'待验证 ':'')+x,8)
        else add(target,x,16)
      })
      if(!pending)for(const m of sentence.matchAll(method))add(steps,m[0],10)
      if(!pending)for(const m of sentence.matchAll(procedure))add(steps,m[1]?m[0].trim().split(/[\d一二三四五六七八九十]/u)[0].trim()+' '+m[1]+' '+m[2]:m[0],10)
      if(input)continue
      for(const [,name,a,u,change,b,v] of sentence.matchAll(transition)){
        add(findings,(pending?'待验证 ':'')+name+'从'+a+(u??'')+change+b+(v??''),8)
      }
      for(const m of sentence.matchAll(trend)){
        if(/^假设(?!成立|不成立)/u.test(m[0])||findings.some(x=>x.includes(m[0])))continue
        add(findings,(pending?'待验证 ':'')+m[0],8)
      }
      const negative=sentence.match(failure)
      if(negative&&!/(?:没有|并未|未出现|并非|不是)(?:发生)?(?:发散|溢出|失败|异常)/u.test(sentence)){
        add(findings,(pending?'待验证 ':'')+negative[0],8)
        if(!pending)failed=true
      }else if(!pending&&/(?:已|稳定|最终|确认|结果|计算|模型|达到)收敛|\bconverged\b/iu.test(sentence)){
        add(findings,'报告收敛',8)
      }
      if(pending&&(findings.length>before||suggested.length))tentative=true
    }
  }
  return {params,steps,findings,suggested,failed,tentative}
}

export function studyPlan(text){
  const {params,steps}=scan(text,true)
  return params.length||steps.length?{requested:params,plan:steps}:undefined
}
// Only transform numeric cells below a valid Markdown header. Other cells,
// captions and row labels are not admitted as part of the table.
const header=new RegExp('^('+key+')(?:\\s*\\(('+unit+')\\))?$','iu')
const numeric=new RegExp('^'+value+'$','iu')
const cells=line=>line.trim().replace(/^\||\|$/gu,'').split('|').map(x=>x.trim())
function tables(text){
  const lines=clean(text).split(/\r?\n/u)
  for(let i=0;i+2<lines.length;i++){
    if(!lines[i].includes('|')||!lines[i+1].includes('|')||!cells(lines[i+1]).every(x=>/^:?-{2,}:?$/u.test(x)))continue
    const columns=cells(lines[i]).slice(0,20).map(x=>x.match(header))
    for(let j=i+2;j<lines.length&&lines[j].includes('|');j++){
      if(denied.test(lines[j]))continue
      const values=cells(lines[j]),parts=[]
      for(const [n,col] of columns.entries()){
        const match=values[n]?.match(numeric)
        if(col&&match&&!unsafeName.test(col[1]))parts.push(col[1]+'='+match[1]+(match[2]??col[2]??''))
      }
      lines[j]=parts.join(', ')
    }
  }
  return lines.join('\n')
}
function splitRuns(text){
  const runs=[]
  for(const line of text.split(/\n/u)){
    if(denied.test(line)||!/\d/u.test(line))continue
    for(const part of line.split(/[。;；]|(?=(?:[A-Z]|第\d{1,3})组)/u)){
      if(!/\d/u.test(part)||!isMeasurement(part))continue
      const {params:parameters,steps,findings,failed,tentative}=scan(part)
      if(!parameters.length||!findings.length)continue
      const label=part.match(/^(?:[A-Z]|第\d{1,3})组/u)?.[0]??'组 '+(runs.length+1)
      runs.push({label,parameters,steps,findings,status:failed?'failed':tentative?'tentative':'reported'})
      if(runs.length>=12)return runs
    }
  }
  return runs.length>1?runs:undefined
}
const measurement=new RegExp(metric,'iu')
const isMeasurement=s=>measurement.test(s)||failure.test(s)||/收敛|稳定|不成立/u.test(s)
export function studyResult(plan,reply,series){
  const {requested=[],plan:proposed=[]}=plan??{}
  const text=tables(reply??'')
  const {params:parameters,steps,findings,suggested,failed,tentative}=scan(text)
  if(!requested.length&&!proposed.length&&!parameters.length&&!steps.length&&!findings.length&&!suggested.length)return
  const status=failed?'failed':tentative?'tentative':findings.length?'reported':steps.length||parameters.length?'running':'planned'
  const runs=parameters.length>1?splitRuns(text):undefined
  return {series,requested,plan:proposed,parameters,steps,findings,suggested,status,...runs?{runs}:{}}
}
export function selectStudy(study,terms){
  if(!study)return
  const matches=x=>terms.every(term=>(x.parameters.length?x.parameters:x.requested??[]).includes(term)||x.findings.includes(term))
  if(!study.runs)return matches(study)?study:undefined
  const runs=study.runs.filter(matches)
  if(!runs.length)return
  return {...study,runs,parameters:[],findings:[],requested:[],suggested:[],steps:[],plan:[],status:runs[0].status}
}
const statusText={planned:'待执行',running:'过程待核实',tentative:'推测待验证',failed:'尝试失败，待核实',reported:'报告结果待核实'}
export function studySummary(study){
  if(!study)return ''
  const {requested,parameters,plan,steps,findings,suggested,status}=study
  const groups=study.runs?.map(r=>r.label+' '+r.parameters.join('、')+' → '+r.findings.join('、')).join(' / ')
  return [statusText[status],groups||parameters.length&&'参数 '+parameters.join('、'),steps.length&&'过程 '+steps.join(' → '),
    !groups&&findings.length&&'观察 '+findings.join('、'),requested.length&&'拟用 '+requested.join('、'),
    plan.length&&'计划 '+plan.join(' → '),suggested.length&&'待试 '+suggested.join('、')].filter(Boolean).join(' · ')
}
