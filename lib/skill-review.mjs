import fs from 'node:fs'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {home,requireThat,trustedPath} from './base.mjs'
import {workerChanges} from './skill-worker.mjs'

const assets=new Map([
  ['/', ['skill-review.html','text/html']],
  ['/skill-review', ['skill-review.html','text/html']],
  ['/skill-review.css', ['skill-review.css','text/css']],
  ['/skill-review.js', ['skill-review.js','text/javascript']]
])

async function body(req){
  requireThat(req.headers['content-type']==='application/json','仅接受 JSON')
  let data=''
  for await(const chunk of req){
    requireThat(data.length+chunk.length<=128,'请求过长')
    data+=chunk.toString('latin1')
  }
  const input=JSON.parse(data)
  requireThat(input&&typeof input==='object'&&!Array.isArray(input),'请求无效')
  return input
}

// One immutable question or process change per loopback origin. The chat
// capability may open the OS browser but never receives a decision token.
export async function skillReview({project,skill,question,action,worker,approve,decline,launch}){
  requireThat([approve,decline,launch].every(f=>typeof f==='function'),'未配置本机确认服务')
  const control=action!==undefined
  if(control)requireThat(workerChanges.includes(action)&&question===undefined,'请核对工作进程操作')
  const content=control?{project,skill,action}:{project,skill,question}
  requireThat(Object.values(content).every(s=>typeof s==='string'&&s.trim()&&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}]/u.test(s)),'请提供可见的委派文字')
  if(!control&&worker===true)content.worker=true
  const opener=randomBytes(24).toString('hex'),token=randomBytes(32).toString('hex')
  const expiresAt=Date.now()+10*60*1000
  let origin,lastOpen=0,viewed=false,finished=false
  const ended=()=>finished||Date.now()>=expiresAt
  const server=createServer({headersTimeout:5000,requestTimeout:10000},async(req,res)=>{
    const send=(status,data={},mime='application/json')=>{
      res.writeHead(status,{
        'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin',
        'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'
      })
      res.end(mime==='application/json'?JSON.stringify(data):data)
    }
    try{
      const post=req.method==='POST'
      if('http://'+req.headers.host!==origin||(post||req.headers.origin!==undefined)&&req.headers.origin!==origin)return send(403)
      const resource=assets.get(req.url)
      if(req.method==='GET'&&resource)return send(200,fs.readFileSync(trustedPath(home,'ui/'+resource[0])),resource[1])
      const open=post&&req.url==='/api/open',read=req.method==='GET'&&req.url==='/api/state'
      if(!open&&!read&&!(post&&req.url==='/api/decision'))return send(404)
      if(req.headers.authorization!=='Bearer '+(open?opener:token))return send(403)
      const input=post?await body(req):null
      // Check after reading the entire body. Neither a slow sender nor two
      // simultaneous decisions may outlive or consume the same approval.
      if(ended())return send(410)
      if(open){
        if(Object.keys(input).length)return send(400)
        if(Date.now()-lastOpen<2500)return send(429)
        lastOpen=Date.now()
        try{await launch(origin+'/#'+token)}catch{return send(503)}
        return send(200,{opened:true})
      }
      if(read){
        viewed=true
        return send(200,{...content,expiresAt})
      }
      if(!viewed)return send(403)
      if(Object.keys(input).length!==1||!['approve','decline'].includes(input.decision))return send(400)
      finished=true
      // Consume before rechecking project permissions in the supplied callback.
      // Even a failed recheck is terminal. Never echo its error to the browser.
      try{if(input.decision==='approve')approve();else decline()}catch{return send(409)}
      return send(200,{decision:input.decision})
    }catch{return send(400)}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  server.unref()
  origin='http://127.0.0.1:'+server.address().port
  function close(){
    finished=true
    clearTimeout(timer)
    if(server.listening)server.close()
  }
  const timer=setTimeout(close,expiresAt-Date.now()).unref()
  return {link:origin+'/skill-review#'+opener,close}
}
