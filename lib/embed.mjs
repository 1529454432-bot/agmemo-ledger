import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {home,hash,requireThat,trustedPath} from './base.mjs'

export const modelId='bge-small-zh-v1.5:int8:75c43b0:cls-v1'
export const dimension=512
const runtimeDefault=path.join(home,'runtime')
const pinned={
  'model.onnx':'15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc',
  'vocab.txt':'45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c',
  'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll':'beb6e1edba0e74c132453fe4df113da2ea2b99ef8ea7dfc25696a872efd11c45',
  'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node':'8d9f996ff7dcc60c4899aa87aa7abe07d806f9c314882f44a001d0fd8a23d16f'
}
export function dot(a,b) {
  let result=0
  for(let i=0;i<a.length;i++) result+=a[i]*b[i]
  return result
}

// Keep one vocabulary string and two small integer arrays per client. Building
// a Map of 21k split strings would leave a large JS heap in each stdio process.
function vocabulary(raw){
  const text=raw.replaceAll('\r\n','\n')+'\n'
  let count=0
  for(let i=0;i<text.length;i++)if(text[i]==='\n')count++
  const offsets=new Uint32Array(count+1)
  const slots=new Uint32Array(2**Math.ceil(Math.log2(2*count)))
  const mask=slots.length-1
  function bucket(s,start,end){
    let code=2166136261
    for(let i=start;i<end;i++)code=Math.imul(code^s.charCodeAt(i),16777619)
    return code&mask
  }
  for(let i=0;i<count;i++){
    const start=offsets[i],end=text.indexOf('\n',start)
    offsets[i+1]=end+1
    let index=bucket(text,start,end)
    while(slots[index])index=(index+1)&mask
    slots[index]=i+1
  }
  return word=>{
    let index=bucket(word,0,word.length)
    while(slots[index]){
      const id=slots[index]-1,start=offsets[id]
      if(offsets[id+1]-start===word.length+1&&text.startsWith(word,start))return id
      index=(index+1)&mask
    }
  }
}

// BERT case-preserving basic tokenization + longest-first WordPiece.
// Special tokens in user text are treated as punctuation, never injected verbatim.
export function tokenizer(vocab) {
  const lookup=vocabulary(vocab)
  const cls=lookup('[CLS]'),sep=lookup('[SEP]'),unk=lookup('[UNK]')
  requireThat(cls===101 && sep===102 && unk===100,'词表与模型不匹配')
  return (text,max=384)=>{
    const out=[cls]
    const parts=text.normalize('NFC').match(/\p{Script=Han}|[\p{P}\p{S}]|[^\p{Script=Han}\p{P}\p{S}\p{C}\s]+/gu)??[]
    for(const word of parts) {
      if(out.length>=max-1) break
      const exact=lookup(word)
      if(exact!==undefined){out.push(exact);continue}
      const chars=Array.from(word)
      const pieces=[]
      if(chars.length<=100){
        let offset=0
        while(offset<chars.length) {
          let end=chars.length
          for(;end>offset;end--){
            const candidate=(offset?'##':'')+chars.slice(offset,end).join('')
            const id=lookup(candidate)
            if(id!==undefined){pieces.push(id);break}
          }
          if(end===offset){pieces.length=0;break}
          offset=end
        }
      }
      out.push(...(pieces.length?pieces:[unk]))
    }
    out.length=Math.min(out.length,max-1)
    out.push(sep)
    return out
  }
}
export async function openModel(dir=runtimeDefault) {
  requireThat(process.platform==='win32' && process.arch==='x64','此离线推理包适配 Windows x64')
  const chunk=Buffer.alloc(256*1024)
  for (const [name,digest] of Object.entries(pinned)) {
    const file=trustedPath(dir,name)
    const sum=createHash('sha256')
    const fd=fs.openSync(file,'r')
    try {
      let n
      while((n=fs.readSync(fd,chunk)))sum.update(chunk.subarray(0,n))
    } finally {fs.closeSync(fd)}
    requireThat(sum.digest('hex')===digest,'本地模型或运行库校验失败')
  }
  process.env.ORT_DISABLE_TELEMETRY='1'
  const ort=createRequire(path.join(dir,'runtime.cjs'))('./node_modules/onnxruntime-node/dist/index.js')
  const session=await ort.InferenceSession.create(path.join(dir,'model.onnx'),{
    executionProviders:['cpu'],intraOpNumThreads:2,interOpNumThreads:1,logSeverityLevel:3,
    extra:{session:{'intra_op.allow_spinning':'0','inter_op.allow_spinning':'0'}}
  })
  async function run(ids){
    const shape=[1,ids.length]
    const tensor=x=>new ort.Tensor('int64',x,shape)
    const inputs={input_ids:tensor(BigInt64Array.from(ids,BigInt)),
      attention_mask:tensor(new BigInt64Array(ids.length).fill(1n)),
      token_type_ids:tensor(new BigInt64Array(ids.length))}
    let output={}
    try {
      output=await session.run(inputs)
      const state=output.last_hidden_state
      requireThat(state.dims.at(-1)===dimension,'向量维度异常')
      const vector=state.data.slice(0,dimension)
      const size=Math.sqrt(dot(vector,vector))
      requireThat(Number.isFinite(size) && size>0,'向量归一化失败')
      for(let i=0;i<vector.length;i++) vector[i]/=size
      return vector
    } finally {
      for(const t of [...Object.values(inputs),...Object.values(output)]) t.dispose()
    }
  }
  return {run,release:()=>session.release()}
}
const encoders=new Map()
export async function getEncoder(dir=runtimeDefault,p,archive=false) {
  requireThat(process.platform==='win32'&&process.arch==='x64','此离线推理包适配 Windows x64')
  dir=path.resolve(dir)
  for(const name of Object.keys(pinned))trustedPath(dir,name)
  const {clientChannel,idleMs,scope,sessionPool,shared}=await import('./pool.mjs')
  process.env.ORT_DISABLE_TELEMETRY='1'
  const id=scope(p,archive)
  const ms=idleMs()
  if(!encoders.has(dir)){
    const local=sessionPool(()=>openModel(dir),ms)
    let encode,endpoint,timer,retryAt=0
    const prepare=()=>{
      if(!encode){
        const vocab=fs.readFileSync(trustedPath(dir,'vocab.txt'))
        requireThat(hash(vocab)===pinned['vocab.txt'],'本地词表校验失败')
        encode=tokenizer(vocab.toString('utf8'))
      }
      clearTimeout(timer)
      timer=setTimeout(()=>{encode=endpoint=undefined},ms).unref()
    }
    const run=async(id,text)=>{
      prepare()
      const ids=encode(text)
      if(dir===runtimeDefault&&process.env.AGENT_MEMORY_SHARED_MODEL!=='0'&&Date.now()>=retryAt){
        try {
          endpoint??=clientChannel()
          return await shared(await endpoint,id,ids)
        } catch {
          // A restricted host can deny pipes, child processes or key storage.
          // Avoid paying for a failed startup for every row of a long reindex.
          endpoint=undefined
          retryAt=Date.now()+ms
        }
      }
      return local.run(ids)
    }
    encoders.set(dir,{prepare,run})
  }
  const encoder=encoders.get(dir)
  encoder.prepare()
  return text=>encoder.run(id,text)
}
