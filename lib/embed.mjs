import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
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

// BERT case-preserving basic tokenization + longest-first WordPiece.
// Special tokens in user text are treated as punctuation, never injected verbatim.
export function tokenizer(vocab) {
  const ids=new Map(vocab.split(/\r?\n/).map((s,i)=>[s,i]))
  const cls=ids.get('[CLS]'),sep=ids.get('[SEP]'),unk=ids.get('[UNK]')
  requireThat(cls===101 && sep===102 && unk===100,'词表与模型不匹配')
  return (text,max=384)=>{
    const out=[cls]
    const parts=text.normalize('NFC').match(/\p{Script=Han}|[\p{P}\p{S}]|[^\p{Script=Han}\p{P}\p{S}\p{C}\s]+/gu)??[]
    for(const word of parts) {
      if(out.length>=max-1) break
      if(ids.has(word)){out.push(ids.get(word)); continue}
      const chars=Array.from(word)
      const pieces=[]
      if(chars.length<=100){
        let offset=0
        while(offset<chars.length) {
          let end=chars.length
          for(;end>offset;end--){
            const candidate=(offset?'##':'')+chars.slice(offset,end).join('')
            if(ids.has(candidate)){pieces.push(ids.get(candidate));break}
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
async function load(dir) {
  requireThat(process.platform==='win32' && process.arch==='x64','此离线推理包适配 Windows x64')
  for (const [name,digest] of Object.entries(pinned)) {
    const file=trustedPath(dir,name)
    requireThat(hash(fs.readFileSync(file))===digest,'本地模型或运行库校验失败')
  }
  const encode=tokenizer(fs.readFileSync(path.join(dir,'vocab.txt'),'utf8'))
  process.env.ORT_DISABLE_TELEMETRY='1'
  const ort=createRequire(path.join(dir,'runtime.cjs'))('./node_modules/onnxruntime-node/dist/index.js')
  const session=await ort.InferenceSession.create(path.join(dir,'model.onnx'),{
    executionProviders:['cpu'],intraOpNumThreads:2,interOpNumThreads:1,logSeverityLevel:3,
    extra:{session:{'intra_op.allow_spinning':'0','inter_op.allow_spinning':'0'}}
  })
  return async text=>{
    const ids=encode(text), shape=[1,ids.length]
    const tensor=x=>new ort.Tensor('int64',x,shape)
    const inputs={input_ids:tensor(BigInt64Array.from(ids,BigInt)),
      attention_mask:tensor(new BigInt64Array(ids.length).fill(1n)),
      token_type_ids:tensor(new BigInt64Array(ids.length))}
    const output=await session.run(inputs)
    try {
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
}
const sessions=new Map()
export async function getEncoder(dir=runtimeDefault) {
  if(!sessions.has(dir)) sessions.set(dir,load(dir).catch(e=>{sessions.delete(dir);throw e}))
  return sessions.get(dir)
}
