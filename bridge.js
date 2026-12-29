/* Cross-origin browser runner. Only visible case data; no exam credentials or hidden tests. */
const ORIGINS=new Set(['https://examforge-browser-lab.onrender.com','https://exam-forge-alpha.vercel.app','http://localhost:3000','http://127.0.0.1:3000']);
const WORKERS={python:'pythonWorker.js',c:'cppWorker.js',cpp:'cppWorker.js',java:'javaRunner.js',javascript:'javascriptWorker.js',sql:'sqlWorker.js'};
const NS='examforge-browser-runner-v1';
let active=null;
function send(origin,id,type,extra={}){parent.postMessage({namespace:NS,id,type,...extra},origin);}
function one(data,input,onProgress,token){
  return new Promise(resolve=>{
    const worker=new Worker(WORKERS[data.language]);
    let timer,started=0,settled=false;
    const finish=result=>{if(settled)return;settled=true;clearTimeout(timer);worker.terminate();token.stop=null;resolve(result);};
    token.stop=()=>finish({error:'Execution cancelled',duration:0});
    const timeout=(ms,error)=>{clearTimeout(timer);timer=setTimeout(()=>finish({error,duration:started?performance.now()-started:0}),ms);};
    timeout(180000,'Browser runtime download timed out.');
    worker.onmessage=({data:m})=>{
      if(m.type==='progress')onProgress(m.detail||'Loading browser runtime…');
      if(m.type==='ready'){onProgress('Preparing program…');timeout(90000,'Compilation timed out.');worker.postMessage({type:'run',code:data.code,input,schema:data.schema,seed:data.seed});}
      if(m.type==='compiling')onProgress(m.detail||'Compiling…');
      if(m.type==='executing'){started=performance.now();onProgress('Running on your device…');timeout(Math.min(3000,Math.max(100,Number(data.timeLimitMs)||3000)),'Time Limit Exceeded');}
      if(m.type==='initError')finish({error:m.error,duration:0,unavailable:true});
      if(m.type==='result')finish(m);
    };
    worker.onerror=e=>finish({error:e.message||'Browser runtime failed',duration:0,unavailable:true});
    worker.postMessage({type:'init'});
  });
}
addEventListener('message',async e=>{
  if(e.source!==parent||!ORIGINS.has(e.origin)||e.data?.namespace!==NS)return;
  const d=e.data,id=d.id;
  if(typeof id!=='string'||id.length>80)return;
  if(d.type==='hello'){send(e.origin,id,'ready');return;}
  if(d.type==='cancel'){if(active?.id===id){active.cancelled=true;active.stop?.();}return;}
  if(d.type!=='run'||!Object.hasOwn(WORKERS,d.language)||typeof d.code!=='string'||d.code.length>120000||!Array.isArray(d.cases)||!d.cases.length||d.cases.length>50||d.cases.some(c=>typeof c.input!=='string'||c.input.length>500000))return;
  if(active){send(e.origin,id,'error',{error:'Browser runner is busy'});return;}
  const token={id,cancelled:false,stop:null};active=token;
  try {
    const results=[];
    for(let i=0;i<d.cases.length&&!token.cancelled;i++){
      const notify=stage=>send(e.origin,id,'progress',{stage:`Case ${i+1}/${d.cases.length}: ${stage}`});
      const result=await one(d,d.cases[i].input,notify,token);
      results.push(result);
      if(result.unavailable)break;
    }
    if(!token.cancelled)send(e.origin,id,'result',{results});
  }catch(e2){send(e.origin,id,'error',{error:String(e2?.message||e2)});}
  finally{if(active===token)active=null;}
});
// Cache only runtime resources (no source code or stdin is transmitted over HTTP).
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
