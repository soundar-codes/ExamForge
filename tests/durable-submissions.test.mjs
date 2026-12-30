import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { performance } from "node:perf_hooks";
const url = new URL(process.env.DATABASE_URL || "postgresql://invalid");
assert(process.env.EXAMFORGE_ISOLATED_TEST === "1" && url.hostname === "127.0.0.1" && url.pathname === "/examforge_test", "Use only an isolated fixture database");
const { prisma, Role, finalizeAttemptById } = await import("../packages/db/dist/index.js");
const { LANGUAGES, isSuspendedSecurityState, restoreReviewedSample } = await import("../packages/shared/dist/index.js");
const { z } = await import("../apps/web/node_modules/zod/index.js");
const { acceptedSubmissionMayGrade, shouldApplyGrade } = await import("../apps/worker/dist/execution/submission-policy.js");
const route = stripTypeScriptTypes(readFileSync(new URL("../apps/web/src/app/api/student/attempts/[attemptId]/submit-code/route.ts", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace(/^export const preferredRegion = .*;\n/gm, "").replace("export async function POST", "async function POST"));
const makeRoute = new Function("randomUUID", "NextResponse", "prisma", "Role", "finalizeAttemptById", "LANGUAGES", "isSuspendedSecurityState", "requireRole", "checkRateLimit", "publishRealtimeEvent", "z", route + "\nreturn POST;");
const raw = readFileSync(new URL("../apps/worker/src/index.ts", import.meta.url), "utf8");
const body = stripTypeScriptTypes(raw.slice(raw.indexOf("async function processJob("), raw.indexOf("async function main(")));
let invocations = 0;
const execService = { execute: async ({ cases }) => { invocations++; return { results: cases.map(c => ({ caseId: c.id, verdict: "Accepted", runtimeMs: 1, memoryMb: 8, actualOutput: c.expectedOutput })) }; } };
const grade = new Function("prisma", "restoreReviewedSample", "execService", "executeSqlCases", "pubClient", "publishRealtime", "acceptedSubmissionMayGrade", "shouldApplyGrade", body+"\nreturn processJob;")(prisma, restoreReviewedSample, execService, null, {set:async()=>{}}, async()=>{}, acceptedSubmissionMayGrade, shouldApplyGrade);
const uid = randomUUID();
try {
 const teacher = await prisma.user.create({data:{email:uid+"@teacher.invalid",passwordHash:"fixture",role:"TEACHER",fullName:"Fixture",teacher:{create:{}}},include:{teacher:true}});
 const exam = await prisma.exam.create({data:{title:"Fixture",createdByTeacherId:teacher.teacher.id,startTime:new Date(Date.now()-1800000),endTime:new Date(Date.now()+3600000),durationMinutes:60,isPractice:true,examMode:"CODING_ONLY",status:"LIVE",allowedLanguages:["cpp"]}});
 const question = await prisma.question.create({data:{type:"CODING",title:"Fixture",statement:"Output 42",createdByTeacherId:teacher.teacher.id,marks:10,allowedLanguages:["cpp"],testCases:{create:[{input:"",expectedOutput:"42",isHidden:false},{input:"",expectedOutput:"42",isHidden:true}]}}});
 await prisma.examQuestion.create({data:{examId:exam.id,questionId:question.id}});
 const students = [];
 for(let i=0;i<60;i++){
   const user=await prisma.user.create({data:{email:uid+i+"@student.invalid",passwordHash:"fixture",role:"STUDENT",fullName:"Fixture",student:{create:{}}},include:{student:true}});
   const attempt=await prisma.attempt.create({data:{examId:exam.id,studentId:user.student.id,startedAt:new Date(Date.now()-1860000),expiresAt:new Date(Date.now()+1740000),answers:{create:{questionId:question.id,maxScore:10}}}});
   const post=makeRoute(randomUUID,{json:Response.json.bind(Response)},prisma,Role,finalizeAttemptById,LANGUAGES,isSuspendedSecurityState,async()=>({user:{sub:user.id,studentId:user.student.id}}),()=>({allowed:true}),async()=>{},z);
   students.push({user,attempt,post});
 }
 const submit=async(s,code,requestId=randomUUID())=>{
   const start=performance.now();
   const res=await s.post(new Request("http://fixture.invalid",{method:"POST",body:JSON.stringify({questionId:question.id,language:"cpp",code,requestId})}),{params:Promise.resolve({attemptId:s.attempt.id})});
   return {status:res.status,...await res.json(),ms:performance.now()-start};
 };
 const c1="int main(){return 0;}", c2="int main(){return 1;}";
 const receipts=await Promise.all(students.map(s=>submit(s,c1)));
 assert(receipts.every(r=>r.status===202),JSON.stringify(receipts.filter(r=>r.status!==202)));
 const times=receipts.map(r=>r.ms).sort((a,b)=>a-b);
 console.log("60 durable receipts p95(ms)",Math.round(times[56]));
 assert.equal((await submit(students[0],c1)).jobId,receipts[0].jobId);
 assert.equal((await submit(students[0],c2)).status,409);
 const jobs=(rows,code)=>rows.map((r,i)=>({id:r.jobId,data:{type:"SUBMIT",submissionId:r.jobId,userId:students[i].user.id,attemptId:students[i].attempt.id,examId:exam.id,questionId:question.id,language:"cpp",code}}));
 async function batch(list){for(let i=0;i<list.length;i+=4)await Promise.all(list.slice(i,i+4).map(grade))}
 await batch(jobs(receipts,c1));
 const second=await Promise.all(students.map(s=>submit(s,c2)));
 assert(second.every(r=>r.status===202));
 for(let i=0;i<60;i+=4)await Promise.all(students.slice(i,i+4).map(s=>finalizeAttemptById(s.attempt.id,"MANUAL")));
 await batch(jobs(second,c2));
 const before=invocations; await grade(jobs(second,c2)[0]); assert.equal(invocations,before);
 assert.equal((await submit(students[0],c1)).status,409);
 const grades=await prisma.codeSubmission.findMany({where:{attempt:{examId:exam.id}},include:{caseResults:{include:{testCase:true}}}});
 assert.equal(grades.length,120);assert(grades.every(g=>g.isFinal&&g.score===10&&g.caseResults.every(r=>!r.testCase.isHidden||r.actualOutput===null)));
 const attempts=await prisma.attempt.findMany({where:{examId:exam.id}});assert(attempts.every(a=>a.isLocked&&a.totalScore===10));
 assert(!acceptedSubmissionMayGrade(new Date(Date.now()-1000),{expiresAt:new Date(Date.now()+1000),isLocked:true,submittedAt:new Date(),finalizationReason:"VIOLATIONS"}));
 assert(!shouldApplyGrade(1,2));
 console.log("PASS: 60 students, 120 durable grades including 60 after finalization; no duplicate execution and hidden output redacted");
} finally { await prisma.$disconnect(); }
