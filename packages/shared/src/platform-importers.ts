import { extractProblemDetailsFromHtml, generateProblemHiddenTests, type GeneratedTestCase, type ValidationConfidenceStatus } from "./testcase-generator";

export type PlatformSource = "leetcode" | "codechef" | "hackerrank";
export type PlatformImportStatus =
  | "Ready for Approval"
  | "Partially Imported"
  | "Needs Manual Validation"
  | "Failed"
  | "Invalid URL";

export interface PlatformFetchedQuestion {
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  subject: string;
  topic: string;
  statement: string;
  constraints?: string;
  ioFormat?: string;
  oracleValidated: boolean;
  testCases: GeneratedTestCase[];
}

export interface PlatformSingleResult {
  url: string;
  platform: PlatformSource;
  status: PlatformImportStatus;
  validationStatus: ValidationConfidenceStatus;
  message: string;
  oracleValidated: boolean;
  oracleName?: string | null;
  question?: PlatformFetchedQuestion;
}

export function detectPlatformFromUrl(url: string, fallback: PlatformSource = "leetcode"): PlatformSource {
  const lower = url.toLowerCase();
  if (lower.includes("codechef.com")) return "codechef";
  if (lower.includes("hackerrank.com")) return "hackerrank";
  if (lower.includes("leetcode.com")) return "leetcode";
  return fallback;
}

function slugToTitle(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function buildResult(
  platform: PlatformSource,
  url: string,
  slug: string,
  title: string,
  diff: "Easy" | "Medium" | "Hard",
  topic: string,
  htmlContent?: string
): PlatformSingleResult {
  const extracted = htmlContent
    ? extractProblemDetailsFromHtml(htmlContent, url)
    : { statement: `Problem reference: ${url}\n\n(Paste authorized problem statement here before publishing.)`, samples: [] };

  const generated = generateProblemHiddenTests(`${slug} ${title}`);
  const testCases: GeneratedTestCase[] = [...extracted.samples, ...generated.cases];

  const ready = extracted.samples.length >= 1 && generated.cases.length >= 10 && generated.oracleValidated;
  const status: PlatformImportStatus = ready
    ? "Ready for Approval"
    : htmlContent && generated.oracleValidated
    ? "Partially Imported"
    : htmlContent
    ? "Needs Manual Validation"
    : "Needs Manual Validation";

  const message = ready
    ? `Extracted ${extracted.samples.length} sample(s) and generated ${generated.cases.length} oracle-validated ExamForge hidden tests.`
    : generated.oracleValidated
    ? `Generated ${generated.cases.length} oracle-validated hidden tests; sample cases require confirmation.`
    : `Extracted statement and ${extracted.samples.length} sample(s); no built-in oracle matched—manual reference validation required.`;

  return {
    url,
    platform,
    status,
    validationStatus: generated.validationStatus,
    message,
    oracleValidated: generated.oracleValidated,
    oracleName: generated.oracleName,
    question: {
      title,
      difficulty: diff,
      subject: "Algorithms",
      topic,
      statement: extracted.statement,
      constraints: extracted.constraints,
      ioFormat: extracted.ioFormat,
      oracleValidated: generated.oracleValidated,
      testCases,
    },
  };
}

async function fetchWithRetry(input: string, init: RequestInit, retries = 3): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(input, { ...init, signal: AbortSignal.timeout(8000) });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          const retryAfter = Number(res.headers.get("retry-after") || "0");
          const waitMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 800 * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
      }
    }
  }
  throw lastErr;
}

export async function fetchSinglePlatformUrl(url: string, preferredPlatform?: PlatformSource): Promise<PlatformSingleResult> {
  const cleanUrl = url.trim();
  const platform = detectPlatformFromUrl(cleanUrl, preferredPlatform || "leetcode");

  if (!/^https?:\/\//i.test(cleanUrl)) {
    return { url: cleanUrl, platform, status: "Invalid URL", validationStatus: "Unsupported Problem", message: "URL must start with http:// or https://", oracleValidated: false };
  }

  if (platform === "leetcode") {
    const m = cleanUrl.match(/^https?:\/\/(?:www\.)?leetcode\.com\/problems\/([a-z0-9-]+)\/?/i);
    if (!m) {
      return { url: cleanUrl, platform, status: "Invalid URL", validationStatus: "Unsupported Problem", message: "Expected https://leetcode.com/problems/<slug>/", oracleValidated: false };
    }
    const slug = m[1];
    try {
      const res = await fetchWithRetry("https://leetcode.com/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "ExamForge-Educator-Importer/1.0" },
        body: JSON.stringify({
          query: `query q($titleSlug: String!) { question(titleSlug: $titleSlug) { title difficulty isPaidOnly content topicTags { name } } }`,
          variables: { titleSlug: slug },
        }),
      });
      if (!res.ok) {
        return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Algorithms");
      }
      const json = (await res.json()) as {
        data?: { question?: { title?: string; difficulty?: string; isPaidOnly?: boolean; content?: string; topicTags?: { name: string }[] } };
      };
      const q = json.data?.question;
      if (!q?.title) {
        return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Algorithms");
      }
      if (q.isPaidOnly) {
        return {
          url: cleanUrl,
          platform,
          status: "Needs Manual Validation",
          validationStatus: "Needs Manual Validation",
          message: "Paid-only LeetCode problem; paywall respected. Supply authorized statement and test cases manually.",
          oracleValidated: false,
        };
      }
      const diff = q.difficulty === "Easy" || q.difficulty === "Hard" ? q.difficulty : "Medium";
      return buildResult(platform, cleanUrl, slug, q.title, diff, q.topicTags?.[0]?.name || "Algorithms", q.content);
    } catch {
      return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Algorithms");
    }
  }

  if (platform === "codechef") {
    const m = cleanUrl.match(/^https?:\/\/(?:www\.)?codechef\.com\/(?:[A-Za-z0-9_-]+\/)?problems\/([A-Za-z0-9_-]+)/i);
    if (!m) {
      return { url: cleanUrl, platform, status: "Invalid URL", validationStatus: "Unsupported Problem", message: "Expected https://www.codechef.com/problems/<CODE>", oracleValidated: false };
    }
    const code = m[1];
    try {
      const res = await fetchWithRetry(`https://www.codechef.com/api/contests/PRACTICE/problems/${encodeURIComponent(code)}`, {
        headers: { "User-Agent": "ExamForge-Educator-Importer/1.0" },
      });
      if (!res.ok) {
        return buildResult(platform, cleanUrl, code, slugToTitle(code), "Medium", "Algorithms");
      }
      const data = (await res.json()) as { problem_name?: string; body?: string; tags?: string[] };
      if (!data.problem_name) {
        return buildResult(platform, cleanUrl, code, slugToTitle(code), "Medium", "Algorithms");
      }
      return buildResult(platform, cleanUrl, code, data.problem_name, "Medium", data.tags?.[0] || "Algorithms", data.body);
    } catch {
      return buildResult(platform, cleanUrl, code, slugToTitle(code), "Medium", "Algorithms");
    }
  }

  if (platform === "hackerrank") {
    const m = cleanUrl.match(/^https?:\/\/(?:www\.)?hackerrank\.com\/challenges\/([a-z0-9_-]+)/i);
    if (!m) {
      return { url: cleanUrl, platform, status: "Invalid URL", validationStatus: "Unsupported Problem", message: "Expected https://www.hackerrank.com/challenges/<slug>", oracleValidated: false };
    }
    const slug = m[1];
    try {
      const res = await fetchWithRetry(`https://www.hackerrank.com/rest/contests/master/challenges/${encodeURIComponent(slug)}`, {
        headers: { "User-Agent": "ExamForge-Educator-Importer/1.0" },
      });
      if (!res.ok) {
        return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Problem Solving");
      }
      const json = (await res.json()) as {
        model?: { name?: string; body_html?: string; difficulty_name?: string; preview?: string };
      };
      const model = json.model;
      if (!model?.name) {
        return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Problem Solving");
      }
      const diffRaw = (model.difficulty_name || "").toLowerCase();
      const diff = diffRaw === "easy" ? "Easy" : diffRaw === "hard" ? "Hard" : "Medium";
      return buildResult(platform, cleanUrl, slug, model.name, diff, "Problem Solving", model.body_html || model.preview);
    } catch {
      return buildResult(platform, cleanUrl, slug, slugToTitle(slug), "Medium", "Problem Solving");
    }
  }

  return { url: cleanUrl, platform, status: "Failed", validationStatus: "Unsupported Problem", message: "Unsupported platform", oracleValidated: false };
}
