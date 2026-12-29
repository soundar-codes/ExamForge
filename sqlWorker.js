importScripts('./workerCommon.js');
const BASE='https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/';
let SQL;
const ddl=s=>String(s||'').replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi,'INTEGER PRIMARY KEY AUTOINCREMENT').replace(/\bSERIAL\b/gi,'INTEGER').replace(/\bVARCHAR\s*\(\d+\)/gi,'TEXT').replace(/\bBOOLEAN\b/gi,'INTEGER');
const cell=v=>v==null?'NULL':typeof v==='number'?String(Number(v.toFixed(6))):String(v).trim();
setup(async()=>{importScripts(BASE+'sql-wasm.js');SQL=await initSqlJs({locateFile:f=>BASE+f});},async({code,input,schema,seed},output)=>{
  send('executing'); const start=performance.now();
  const stripped=code.replace(/'([^']|'')*'/g,"''").replace(/"([^"]|"")*"/g,'""').replace(/--.*$/gm,'').replace(/\/\*[\s\S]*?\*\//g,'');
  if(/\b(DROP|DELETE|UPDATE|ALTER|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|CREATE|INSERT|REPLACE|GRANT|REVOKE)\b/i.test(stripped))throw Error('Only read-only SELECT queries are supported');
  const db=new SQL.Database();
  try {
    for(const s of [schema,seed,input])if(String(s||'').trim())db.run(ddl(s));
    db.run('PRAGMA query_only=ON');
    const st=db.prepare(code);let count=0;
    try {while(st.step()){if(++count>500)throw Error('SQL output limit exceeded');output.out(st.get().map(cell).join('\t')+'\n');}}finally{st.free();}
  }finally{db.close();}
  return {duration:performance.now()-start};
});
