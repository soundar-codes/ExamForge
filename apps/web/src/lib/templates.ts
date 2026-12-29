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

// Load the three scopes once per start, independent of question and language counts.
export async function loadExamTemplates(examId: string, questionIds: string[]) {
  const rows = questionIds.length ? await prisma.codeTemplate.findMany({
    where: { OR: [
      { scope: "QUESTION", questionId: { in: questionIds } },
      { scope: "EXAM", examId },
      { scope: "GLOBAL" },
    ] },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  }) : [];
  const templates = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const key = JSON.stringify([row.scope === "QUESTION" ? row.questionId : row.scope, row.language]);
    if (!templates.has(key)) templates.set(key, row);
  }
  return (questionId: string, language: string, functionName?: string | null) => {
    const tpl = templates.get(JSON.stringify([questionId, language]))
      ?? templates.get(JSON.stringify(["EXAM", language]))
      ?? templates.get(JSON.stringify(["GLOBAL", language]));
    return tpl ? renderTemplate(tpl, { function_name: functionName || "solve" })
      : DEFAULT_STARTER_TEMPLATES[language] || { headCode: "", bodyCode: "", tailCode: "" };
  };
}
