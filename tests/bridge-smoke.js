const BASE='https://examforge-browser-lab.onrender.com', NS='examforge-browser-runner-v1';
const cases=[
 ['python','import sys\ndef main():\n n=int(input()); a=list(map(int,input().split())); q=int(input()); p=[0]\n for x in a:p.append(p[-1]+x)\n for _ in range(q):\n  l,r=map(int,input().split());print(p[r]-p[l-1])\nif __name__=="__main__":main()', '5\n10 20 30 40 50\n3\n1 3\n2 5\n4 4','60\n140\n40'],
 ['c','#include <stdio.h>\nint main(){int a,b;scanf("%d%d",&a,&b);printf("%d\\n",a+b);return 0;}','2\n3','5'],
 ['cpp','#include <iostream>\nusing namespace std;int main(){int a,b;cin>>a>>b;cout<<a+b<<endl;return 0;}','2\n3','5'],
 ['java','import java.util.Scanner;public class Main{public static void main(String[]args){Scanner s=new Scanner(System.in);System.out.println(s.nextInt()+s.nextInt());}}','2\n3','5'],
 ['javascript','const fs=require("fs");const a=fs.readFileSync(0,"utf8").trim().split(/\\s+/).map(Number);console.log(a[0]+a[1]);','2\n3','5'],
 ['sql','SELECT SUM(mark) FROM marks;','','5','CREATE TABLE marks(mark INTEGER);','INSERT INTO marks VALUES(2),(3);']
];
function run(t) {
 return new Promise(resolve=>{
  const f=document.createElement('iframe'); f.hidden=true; f.sandbox='allow-scripts allow-same-origin'; f.src=BASE+'/bridge.html';
  const id=crypto.randomUUID();let timer;
  const end=r=>{clearTimeout(timer);removeEventListener('message',listen);f.remove();resolve(r);};
  const post=o=>f.contentWindow.postMessage({namespace:NS,id,...o},BASE);
  function listen(e){if(e.origin!==BASE||e.source!==f.contentWindow||e.data?.id!==id||e.data.namespace!==NS)return;const m=e.data;
   if(m.type==='ready')post({type:'run',language:t[0],code:t[1],cases:[{input:t[2]}],schema:t[4],seed:t[5],timeLimitMs:3000});
   if(m.type==='error')end({error:m.error}); if(m.type==='result')end(m.results[0]);
  }
  addEventListener('message',listen);f.onload=()=>post({type:'hello'});timer=setTimeout(()=>end({error:'Timeout'}),280000);document.body.append(f);
 });
}
document.getElementById('start').onclick=async()=>{
 const btn=document.getElementById('start'),log=document.getElementById('log');btn.disabled=true;log.textContent='';let passed=0;
 for(const t of cases){log.textContent+=t[0]+': ';const r=await run(t);const ok=!r.error&&r.stdout?.trim()===t[3];passed+=Number(ok);log.textContent+=(ok?'PASS':'FAIL')+' '+(r.error||r.stdout)+'\n';}
 log.textContent+=passed+'/'+cases.length+' passed.';btn.disabled=false;
};
