// Private entry point. No CLI, stdio, network or project registry interface.
import {home} from './base.mjs'
import {openModel} from './embed.mjs'
import {channel,listen,idleMs} from './pool.mjs'

try {
  await listen(channel(home),()=>openModel(),idleMs())
} catch(e){
  // Another client can win a concurrent cold start. Never print request data.
  if(e.code!=='EADDRINUSE')process.exitCode=1
}
