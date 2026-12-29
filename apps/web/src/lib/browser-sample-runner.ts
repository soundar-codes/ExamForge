import { assembleExecutionCode, type SupportedLanguage } from "@exam/shared";

const RUNNER_ORIGIN = "https://examforge-browser-lab.onrender.com";
const NAMESPACE = "examforge-browser-runner-v1";
type Sample = { input: string; expectedOutput?: string };
type RuntimeResult = { stdout?: string; stderr?: string; error?: string; duration?: number; truncated?: boolean; unavailable?: boolean };
type Request = {
  language: SupportedLanguage; code: string; questionId: string; cases: Sample[];
  template?: { headCode: string; tailCode: string }; timeLimitMs?: number;
  checkerMode?: string; floatTolerance?: number; schema?: string | null; seed?: string | null; sqlOrderSensitive?: boolean;
};

function normalized(text: string) { return text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trimEnd(); }
function tokens(text: string) { return text.trim().split(/\s+/).filter(Boolean); }
export function compareVisibleOutput(actual: string, expected: string, options: Pick<Request, "language"|"checkerMode"|"floatTolerance"|"sqlOrderSensitive">) {
  if (options.language === "sql") {
    const rows = (s: string) => s.replace(/\r\n?/g, "\n").trim().split("\n").filter(Boolean).map(r => r.split(r.includes("\t") ? "\t" : r.includes("|") ? "|" : r.includes(",") ? "," : "\t").map(s => s.trim()).join("\t"));
    const a = rows(actual), b = rows(expected);
    if (!options.sqlOrderSensitive) { a.sort(); b.sort(); }
    return a.length === b.length && a.every((row,i)=>row===b[i]);
  }
  if (options.checkerMode === "exact") return normalized(actual) === normalized(expected);
  const a = tokens(actual), b = tokens(expected);
  return a.length === b.length && a.every((v,i)=>{
    if(options.checkerMode === "float_tolerance" && v !== "" && b[i] !== "" && Number.isFinite(Number(v)) && Number.isFinite(Number(b[i]))) return Math.abs(Number(v)-Number(b[i])) <= (options.floatTolerance ?? 1e-6);
    return v===b[i];
  });
}
export function browserSampleRun(req: Request, progress: (s: string) => void, signal: AbortSignal): Promise<Record<string, unknown>> {
  // The sandboxed iframe is on a separate origin; student programs never run
  // in the authenticated ExamForge document or receive hidden test data.
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Isolated browser execution";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.referrerPolicy = "no-referrer";
    frame.src = RUNNER_ORIGIN + "/bridge.html";
    const id = crypto.randomUUID();
    let settled = false, started = false;
    let watchdog: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(watchdog);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", abort);
      frame.remove();
    };
    const fail = (message: string) => { if (settled) return; settled=true; cleanup(); reject(new Error(message)); };
    const arm = (ms: number) => { clearTimeout(watchdog); watchdog=setTimeout(()=>fail("Browser execution timed out. Retry or use a supported language."), ms); };
    const post = (extra: Record<string, unknown>) => frame.contentWindow?.postMessage({namespace:NAMESPACE,id,...extra}, RUNNER_ORIGIN);
    const abort = () => { post({type:"cancel"}); fail("Execution cancelled."); };
    const receive = (event: MessageEvent) => {
      if (event.origin !== RUNNER_ORIGIN || event.source !== frame.contentWindow || event.data?.namespace !== NAMESPACE || event.data.id !== id) return;
      const m = event.data;
      if(m.type==="ready"&&!started){
        started=true;
        let code=assembleExecutionCode(req.language,req.code,req.template);
        if(req.language==="cpp")code=code.replace(/^\s*#include\s*<bits\/stdc\+\+\.h>\s*$/gm,"#include <iostream>\n#include <stdio.h>\n#include <math.h>");
        arm(280_000);
        post({type:"run",language:req.language,code,cases:req.cases.map(c=>({input:c.input})),schema:req.schema,seed:req.seed,timeLimitMs:req.timeLimitMs});
      } else if(m.type==="progress") {arm(280_000); progress(String(m.stage||"Running in browser…"));}
      else if(m.type==="error") fail(String(m.error||"Browser runner failed."));
      else if(m.type==="result"&&Array.isArray(m.results)) {
        if(m.results.some((r:RuntimeResult)=>r.unavailable)){fail(String(m.results.find((r:RuntimeResult)=>r.unavailable)?.error||"Browser runtime unavailable."));return;}
        const results = (m.results as RuntimeResult[]).map((r,i)=>{
          const test=req.cases[i];
          const verdict = r.error ? (/Time Limit Exceeded/i.test(r.error) ? "Time Limit Exceeded" : "Runtime Error") : r.truncated ? "Output Limit Exceeded" : test.expectedOutput===undefined || compareVisibleOutput(r.stdout||"",test.expectedOutput,req) ? "Accepted":"Wrong Answer";
          return {caseNumber:i+1,isHidden:false,verdict,input:test.input,expectedOutput:test.expectedOutput,actualOutput:r.stdout||"",stderr:[r.stderr,r.error].filter(Boolean).join("\n"),runtimeMs:Math.round(r.duration||0),errorCategory:r.error?"Browser runner":undefined};
        });
        if(results.length!==req.cases.length){fail("Not all sample cases completed.");return;}
        settled=true; cleanup(); resolve({questionId:req.questionId,type:"RUN",browserPreview:true,results,passedTests:results.filter(r=>r.verdict==="Accepted").length,totalTests:results.length});
      }
    };
    window.addEventListener("message", receive);
    signal.addEventListener("abort", abort, {once:true});
    if(signal.aborted){abort();return;}
    frame.onload=()=>post({type:"hello"});
    frame.onerror=()=>fail("Could not load browser runner.");
    arm(25_000);
    document.body.appendChild(frame);
  });
}
