import {
  fetchSinglePlatformUrl,
  type GeneratedTestCase,
  type PlatformSource,
} from "@exam/shared";
import type { ParsedQuestion, ParsedTestCase } from "./question-parser";

export type { PlatformSource };
export type PlatformImportStatus =
  | "Successfully Imported"
  | "Partially Imported"
  | "Manual Details Required"
  | "Failed"
  | "Invalid URL";

export interface PlatformImportItem {
  url: string;
  platform: PlatformSource;
  status: PlatformImportStatus;
  message: string;
  oracleValidated?: boolean;
  question?: ParsedQuestion & {
    sourceUrl?: string;
    sourcePlatform?: PlatformSource;
    detailedCases?: GeneratedTestCase[];
  };
}

export async function fetchPlatformQuestions(
  platform: PlatformSource,
  urls: string[]
): Promise<PlatformImportItem[]> {
  const cleanUrls = urls.map((u) => u.trim()).filter(Boolean);
  const results: PlatformImportItem[] = [];

  for (let i = 0; i < cleanUrls.length; i++) {
    const r = await fetchSinglePlatformUrl(cleanUrls[i], platform);
    const mappedStatus: PlatformImportStatus =
      r.status === "Ready for Approval"
        ? "Successfully Imported"
        : r.status === "Needs Manual Validation"
        ? "Manual Details Required"
        : r.status;

    if (!r.question) {
      results.push({ url: r.url, platform: r.platform, status: mappedStatus, message: r.message, oracleValidated: r.oracleValidated });
      continue;
    }

    const testCases: ParsedTestCase[] = r.question.testCases.map((c) => ({
      input: c.input,
      expectedOutput: c.expectedOutput,
      isSample: c.isSample,
      isHidden: c.isHidden,
      weight: c.weight,
      groupName: c.source,
      explanation: c.explanation,
    }));

    results.push({
      url: r.url,
      platform: r.platform,
      status: mappedStatus,
      message: r.message,
      oracleValidated: r.oracleValidated,
      question: {
        tempId: `plat-${r.platform}-${i}-${Date.now()}`,
        number: i + 1,
        title: r.question.title,
        type: "CODING",
        subject: r.question.subject,
        topic: r.question.topic,
        difficulty: r.question.difficulty,
        marks: 10,
        statement: r.question.statement,
        constraints: r.question.constraints,
        ioFormat: r.question.ioFormat,
        allowedLanguages: ["python", "java", "c", "cpp", "javascript"],
        testCases,
        detailedCases: r.question.testCases,
        mcqOptions: [],
        approved: mappedStatus === "Successfully Imported",
        warnings: mappedStatus === "Successfully Imported" ? [] : [r.message],
        sourceUrl: r.url,
        sourcePlatform: r.platform,
      },
    });
  }
  return results;
}
