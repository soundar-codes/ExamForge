'use strict';
const specs=[
  {name:'Python',worker:'pythonWorker.js',good:'import sys\nprint(sum(map(int,sys.stdin.read().split())))',bad:'if:',loop:'while True: pass'},
  {name:'C',worker:'cppWorker.js',good:'#include <stdio.h>\nint main(){int a,b;scanf("%d%d",&a,&b);printf("%d\\n",a+b);return 0;}',bad:'int main( {',loop:'int main(){while(1){}return 0;}'},
  {name:'C++',worker:'cppWorker.js',good:'#include <iostream>\nusing namespace std;int main(){int a,b;cin>>a>>b;cout<<a+b<<endl;return 0;}',bad:'int main( {',loop:'int main(){while(true){}return 0;}'},
  {name:'Java',worker:'javaRunner.js',good:'import java.util.Scanner;public class Main{public static void main(String[] args){Scanner s=new Scanner(System.in);System.out.println(s.nextInt()+s.nextInt());}}',bad:'public class Main { invalid }',loop:'public class Main{public static void main(String[] args){while(true){}}}'}
];
function test(spec,code,input){
  return new Promise(resolve=>{
    const w=new Worker('../'+spec.worker);let timer;
    const end=r=>{clearTimeout(timer);w.terminate();resolve(r);};
    const deadline=(ms,error)=>{clearTimeout(timer);timer=setTimeout(()=>end({error}),ms);};
    deadline(180000,'Runtime initialization timed out');
    w.onmessage=({data:m})=>{
      if(m.type==='ready'){deadline(90000,'Compilation timed out');w.postMessage({type:'run',code,input});}
      if(m.type==='executing')deadline(3000,'Time Limit Exceeded');
      if(m.type==='result'||m.type==='initError')end(m);
    };
    w.onerror=e=>end({error:e.message||'Worker error'});
    w.postMessage({type:'init'});
  });
}
document.getElementById('start').onclick=async()=>{
  const btn=document.getElementById('start'),log=document.getElementById('log');btn.disabled=true;log.textContent='';
  let passed=0,total=0;
  for(const spec of specs){
    for(const [name,code,input,check] of [
      ['stdin/stdout',spec.good,'  2\n3  ',r=>!r.error&&r.stdout?.trim()==='5'],
      ['syntax error',spec.bad,'',r=>Boolean(r.error)&&r.error!=='Time Limit Exceeded'&&!r.error.includes('timed out')],
      ['infinite loop',spec.loop,'',r=>r.error==='Time Limit Exceeded']
    ]){
      log.textContent+=spec.name+' '+name+'… ';const r=await test(spec,code,input);const ok=check(r);total++;if(ok)passed++;
      log.textContent+=(ok?'PASS':'FAIL')+' '+(r.error||r.stdout||'').slice(0,180)+'\n';
    }
  }
  log.textContent+='\n'+passed+'/'+total+' passed.';btn.disabled=false;
};
