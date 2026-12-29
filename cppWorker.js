importScripts('./workerCommon.js');
let jscppHandler;
setup(async () => {
  send('progress', {detail: 'Downloading JSCPP interpreter…'});
  const bridge = self.onmessage;
  importScripts('https://felixhao28.github.io/JSCPP/dist/JSCPP.es5.min.js');
  jscppHandler = self.onmessage;
  self.onmessage = bridge;
  if (typeof jscppHandler !== 'function' || jscppHandler === bridge) throw Error('JSCPP worker failed to initialize.');
}, async ({code, input}, output) => {
  send('executing');
  const start = performance.now(), original = self.postMessage;
  let reply;
  // The published JSCPP bundle exposes its own worker protocol.
  try {
    self.postMessage = m => {
      if(m.type==='stdio.write') output.out(m.data);
      else if(m.id==='lab') reply=m;
    };
    jscppHandler({data:['lab','run',code,input,{}]});
  } finally { self.postMessage = original; }
  const duration=performance.now()-start;
  if (!reply) return {duration,error:'JSCPP returned no execution result.'};
  if (reply.err) return {duration,error:reply.msg||'JSCPP execution failed.'};
  return {duration,exitCode:reply.data,error:reply.data?'Program exited with code '+reply.data:undefined};
});
