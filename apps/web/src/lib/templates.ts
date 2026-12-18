import { prisma } from "@exam/db";
import { renderTemplate, DEFAULT_STARTER_TEMPLATES } from "@exam/shared";

export async function resolveTemplateForQuestion(
  examId: string,
  questionId: string,
  language: string,
  functionName?: string | null
) {
  const [qTpl, eTpl, gTpl] = await Promise.all([
    prisma.codeTemplate.findFirst({ where: { scope: "QUESTION", questionId, language } }),
    prisma.codeTemplate.findFirst({ where: { scope: "EXAM", examId, language } }),
    prisma.codeTemplate.findFirst({ where: { scope: "GLOBAL", language } }),
  ]);

  const tpl = qTpl || eTpl || gTpl;
  if (!tpl) {
    return DEFAULT_STARTER_TEMPLATES[language] || { headCode: "", bodyCode: "", tailCode: "" };
  }
  return renderTemplate(tpl, { function_name: functionName || "solve" });
}
