importScripts('./workerCommon.js');
setup(async () => {}, async ({code,input}, output) => {
  const stdin = String(input ?? '');
  const lines = stdin.split(/\r\n?|\n/);
  let cursor=0;
  const format = args => args.map(v=>typeof v==='string'?v:typeof v==='object'?JSON.stringify(v):String(v)).join(' ');
  const exit = Symbol('exit');
  const fs = {readFileSync(fd) {if(fd!==0 && fd!=='/dev/stdin') throw Error('Only stdin is available');return stdin;}};
  const require = name => {if(name==='fs'||name==='node:fs')return fs;throw Error('Module not supported in browser: '+name);};
  const process = {stdin:{}, stdout:{write:s=>output.out(s)},stderr:{write:s=>output.err(s)},exit(code=0){if(code)throw Error('Exit code '+code);throw exit;}};
  const log = (...args)=>output.out(format(args)+'\n');
  const console = {log,info:log,warn:(...args)=>output.err(format(args)+'\n'),error:(...args)=>output.err(format(args)+'\n')};
  send('executing'); const start=performance.now();
  try {await new Function('require','process','console','readline','print',code)(require,process,console,()=>lines[cursor++]??null,log);}
  catch(e){if(e!==exit)throw e;}
  return {duration:performance.now()-start};
});
