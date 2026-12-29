'use strict';
const $ = id => document.getElementById(id);
const languages = {
  python:{file:'main.py', mode:'python',worker:'pythonWorker.js',template:'import sys\na, b = map(int, sys.stdin.read().split())\nprint(a + b)\n'},
  c:{file:'main.c',mode:'c',worker:'cppWorker.js',template:'#include <stdio.h>\n\nint main() {\n    int a, b;\n    scanf("%d %d", &a, &b);\n    printf("%d\\n", a + b);\n    return 0;\n}\n'},
  cpp:{file:'main.cpp',mode:'cpp',worker:'cppWorker.js',template:'#include <iostream>\nusing namespace std;\n\nint main() {\n    int a, b;\n    cin >> a >> b;\n    cout << a + b << endl;\n    return 0;\n}\n'},
  java:{file:'Main.java',mode:'java',worker:'javaRunner.js',template:'import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        int a = sc.nextInt();\n        int b = sc.nextInt();\n        System.out.println(a + b);\n    }\n}\n'}
};
const drafts = Object.fromEntries(Object.entries(languages).map(([k,v])=>[k,v.template]));
let language = 'python', editor, worker = null, ready = false, busy = false, runToken = 0, activeReject = null, loadingReject = null;
let cacheText = 'Browser cache initializing.';
const cases = [{input:'2 3',expectedOutput:'5'}, {input:'-7 4',expectedOutput:'-3'}, {input:'0 0',expectedOutput:'0'}];
const getCode = () => editor ? editor.getValue() : $('fallback').value;
const setCode = value => editor ? editor.setValue(value) : ($('fallback').value=value);
function status(title, detail='', kind='', progress=null) {
  $('runtime').className='runtime '+kind;
  $('runtimeTitle').textContent=title; $('runtimeDetail').textContent=detail;
  $('progress').hidden=kind==='ready'||kind==='error';
  $('retry').hidden=kind!=='error';
  if (progress!==null) $('progress').value=progress; else $('progress').removeAttribute('value');
}
function buttons() {
  $('run').disabled=$('submit').disabled=busy||!ready;
  $('cancel').hidden=!busy;
  $('language').disabled=busy; $('reset').disabled=busy;
  $('addCase').disabled=busy;
  $('cases').querySelectorAll('textarea,button').forEach(e=>e.disabled=busy);
}
function destroy() {
  if (worker) worker.terminate();
  worker=null; ready=false;
  if(loadingReject){const stop=loadingReject;loadingReject=null;stop();}
}
function startWorker() {
  destroy(); buttons();
  status('Preparing '+$('language').selectedOptions[0].textContent+'…',cacheText);
  const w = new Worker(languages[language].worker);
  worker=w;
  return new Promise((resolve,reject) => {
    const t=setTimeout(()=>fail(Error('Runtime loading timed out. Check your network and retry.')),180000);
    const fail=e=>{clearTimeout(t);loadingReject=null;if(worker===w){destroy();status('Runtime unavailable',e.message,'error');buttons();}reject(e);};
    loadingReject=()=>{clearTimeout(t);reject(Error('Runtime loading cancelled.'));};
    w.onmessage=({data:m})=>{
      if(worker!==w) return;
      if(m.type==='progress') status('Loading runtime…',m.detail, '', m.total?m.loaded/m.total:null);
      if(m.type==='ready'){clearTimeout(t);loadingReject=null;ready=true;status('Runtime ready',cacheText,'ready');buttons();resolve(w);}
      if(m.type==='initError') fail(Error(m.error));
    };
    w.onerror=e=>fail(Error(e.message||'Worker failed to start.'));
    w.postMessage({type:'init'});
  });
}
function warm() { startWorker().catch(()=>null); }
function execute(code,input,token) {
  return new Promise(async (resolve,reject)=>{
    try {
      if(token!==runToken) throw Error('Stopped');
      let w=worker;
      if(!ready) w=await startWorker();
      if(token!==runToken) throw Error('Stopped');
      let timer, started=0;
      const cleanup=()=>{clearTimeout(timer); activeReject=null;};
      const finish=(r)=>{cleanup();destroy();resolve(r);};
      activeReject=()=>{cleanup();destroy();reject(Error('Stopped'));};
      const deadline=(ms,msg)=>{clearTimeout(timer);timer=setTimeout(()=>finish({stdout:'',stderr:'',error:msg,duration:started?performance.now()-started:0}),ms);};
      deadline(90000,'Compilation or initialization timed out.');
      w.onmessage=({data:m})=>{
        if(m.type==='compiling'){status('Preparing program…',m.detail);}
        if(m.type==='executing'){started=performance.now();status('Executing program…','Hard 3-second deadline is active.');deadline(3000,'Time Limit Exceeded');}
        if(m.type==='result'){if(started&&(performance.now()-started>3000||m.duration>3000))finish({stdout:'',stderr:'',error:'Time Limit Exceeded',duration:3000});else finish(m);}
      };
      w.onerror=e=>finish({stdout:'',stderr:'',error:e.message||'Runtime worker crashed.',duration:started?performance.now()-started:0});
      w.postMessage({type:'run',code,input,language});
    } catch(e){reject(e);}
  });
}
function element(tag,text,cls) {const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function renderCases(){
  $('cases').replaceChildren();
  cases.forEach((c,i)=>{
    const row=element('div',undefined,'case');
    row.append(element('strong',String(i+1).padStart(2,'0')));
    for(const [key,name] of [['input','Input'],['expectedOutput','Expected output']]){
      const label=element('label',name),field=element('textarea');field.value=c[key];field.spellcheck=false;
      field.addEventListener('input',()=>c[key]=field.value);label.append(field);row.append(label);
    }
    const remove=element('button','×','remove');remove.title='Remove test '+(i+1);remove.onclick=()=>{cases.splice(i,1);renderCases();};row.append(remove);
    $('cases').append(row);
  });
}
const normalize = s=>String(s??'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n').map(l=>l.replace(/[ \t]+$/,'')).join('\n').replace(/\n+$/,'');
function display(r){return [r.stdout,r.stderr,r.error,r.truncated?'Output limit exceeded (64 KiB).':''].filter(Boolean).join('\n')||'(no output)';}
function resultRow(r,c,i){
  const passed=!r.error&&!r.truncated&&normalize(r.stdout)===normalize(c.expectedOutput);
  const row=element('div',undefined,'result'), heading=element('div',undefined,'result-head');
  heading.append(element('strong','Test '+(i+1)+' · '+(passed?'Passed':'Failed'),passed?'pass':'fail'),element('span',(r.duration/1000).toFixed(3)+' s','muted'));
  row.append(heading);if(r.error)row.append(element('p',r.error,'fail'));
  const compare=element('div',undefined,'comparison');
  for(const [label,val] of [['Expected',c.expectedOutput],['Actual stdout',r.stdout??'']]){
    const box=element('div'),l=element('label',label),pre=element('pre',val||'(empty)');box.append(l,pre);compare.append(box);
  }
  row.append(compare);if(r.stderr)row.append(element('pre',r.stderr));
  $('results').append(row);return passed;
}
async function run(submit) {
  if(busy||!ready)return;
  if(submit&&!cases.length){$('output').textContent='Add at least one test case.';return;}
  busy=true;const token=++runToken;buttons();const code=getCode();
  $('runStatus').textContent='Running';$('output').textContent='Executing…';$('results').replaceChildren();
  try {
    if(!submit){const r=await execute(code,$('stdin').value,token);$('output').textContent=display(r);$('runStatus').textContent=r.error?'Error':r.truncated?'Output limit':(r.duration/1000).toFixed(3)+' s';}
    else {
      const snapshot=cases.map(c=>({...c}));let passed=0;
      for(let i=0;i<snapshot.length;i++){
        if(token!==runToken)throw Error('Stopped');
        $('runStatus').textContent='Test '+(i+1)+' / '+snapshot.length;
        const r=await execute(code,snapshot[i].input,token);if(resultRow(r,snapshot[i],i))passed++;
      }
      $('results').prepend(element('div',passed+' / '+snapshot.length+' tests passed','summary '+(passed===snapshot.length?'pass':'fail')));
      $('output').textContent=passed+' of '+snapshot.length+' tests passed.';$('runStatus').textContent='Complete';
    }
  } catch(e){$('output').textContent=e.message;$('runStatus').textContent='Stopped or unavailable';}
  finally{busy=false;buttons();warm();}
}
$('language').onchange=()=>{drafts[language]=getCode();language=$('language').value;$('filename').textContent=languages[language].file;setCode(drafts[language]);if(editor)monaco.editor.setModelLanguage(editor.getModel(),languages[language].mode);$('results').replaceChildren();$('output').textContent='Output will appear here.';warm();};
$('run').onclick=()=>run(false);$('submit').onclick=()=>run(true);
$('cancel').onclick=()=>{runToken++;if(activeReject)activeReject();else destroy();$('output').textContent='Stopped.';};
$('reset').onclick=()=>{if(confirm('Reset the current language to its starter solution?'))setCode(languages[language].template);};
$('addCase').onclick=()=>{cases.push({input:'',expectedOutput:''});renderCases();};
$('retry').onclick=warm;
renderCases();setCode(drafts[language]);buttons();
const MONACO='https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/';
if(window.require?.config){
  window.MonacoEnvironment={getWorkerUrl:()=>URL.createObjectURL(new Blob([`self.MonacoEnvironment={baseUrl:'${MONACO}'};importScripts('${MONACO}vs/base/worker/workerMain.js');`],{type:'text/javascript'}))};
  require.config({paths:{vs:MONACO+'vs'}});
  require(['vs/editor/editor.main'],()=>{
    const current=getCode();$('fallback').hidden=true;
    editor=monaco.editor.create($('editor'),{value:current,language:languages[language].mode,theme:'vs-dark',automaticLayout:true,minimap:{enabled:false},fontSize:14,scrollBeyondLastLine:false,tabSize:4});
    $('editorStatus').textContent='Monaco Editor';
  },()=>{$('editorStatus').textContent='Monaco unavailable — plain editor active';});
}else $('editorStatus').textContent='Monaco unavailable — plain editor active';
async function cacheInit(){
  if(!('serviceWorker' in navigator)){cacheText='Cache Storage unavailable; runtime may download again.';return;}
  try {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller) await new Promise(r=>{navigator.serviceWorker.addEventListener('controllerchange',r,{once:true});setTimeout(r,2500);});
    cacheText=navigator.serviceWorker.controller?'Runtime assets cached on this device when available.':'Cache not active yet; reload to enable.';
  }catch{cacheText='Browser cache could not be enabled; execution still works.';}
}
navigator.serviceWorker?.addEventListener('message',({data})=>{if(data?.type==='cached'){cacheText='Runtime assets saved in this device’s Cache Storage.';if(ready&&!busy)status('Runtime ready',cacheText,'ready');}});
cacheInit().finally(()=>{if(!worker&&!busy)warm();});
