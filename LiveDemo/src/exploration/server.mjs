import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../server.mjs';
import {GameplayDiagnostics} from '../diagnostics.mjs';
import {validatePolicy} from './policy.mjs';
import {explorationRuntime} from './adapter.mjs';

export function createExplorationServer({controlPort=3001,policy,...options}={}) {
  policy=validatePolicy(policy??JSON.parse(readFileSync(options.env?.COORD_EXPLORATION_POLICY??process.env.COORD_EXPLORATION_POLICY,'utf8')));
  const demo=createDemoServer(options), exploration=explorationRuntime(demo.game,policy);
  let actualPort=controlPort;
  const controlServer=createServer(async(req,res)=>{
    const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
    const origin=`http://127.0.0.1:${actualPort}`;
    if(req.headers.host!==`127.0.0.1:${actualPort}` || (req.headers.origin && req.headers.origin!==origin))return send(403,{error:'invalid_origin'});
    if(req.url!=='/api/game/exploration')return send(404,{error:'not_found'});
    try {
      if(req.method==='GET')return send(200,exploration.control('status'));
      if(req.method!=='POST')return send(405,{error:'method_not_allowed'});
      if(req.headers.origin!==origin)return send(403,{error:'invalid_origin'});
      let body='';
      for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>1024)return send(413,{error:'body_too_large'});}
      const request=JSON.parse(body);
      send(200,exploration.control(request.action,request.objective));
    }catch(error){send(400,{error:error.code??error.message});}
  });
  return {...demo,exploration,controlServer,
    async listen(){
      const port=await demo.listen();
      try {await new Promise((ok,no)=>{controlServer.once('error',no);controlServer.listen(controlPort,'127.0.0.1',ok);});}
      catch(error){exploration.close();await demo.close();throw error;}
      actualPort=controlServer.address().port;return port;
    },
    async close(){
      exploration.close();controlServer.closeAllConnections();
      await new Promise(done=>controlServer.close(done));await demo.close();
    },
  };
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const diagnostics=new GameplayDiagnostics({enabled:process.env.COORD_DIAGNOSTICS!=='0'});
  const demo=createExplorationServer({port:Number(process.env.PORT||3000),env:{...process.env,COORDINATOR_MODE:'unreal'},diagnostics});
  await demo.listen();
  console.log('GPT Live: http://127.0.0.1:3000 ; exploration control: http://127.0.0.1:3001/api/game/exploration');
  let stopping=false;
  const stop=async()=>{if(stopping)return;stopping=true;await demo.close();};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
