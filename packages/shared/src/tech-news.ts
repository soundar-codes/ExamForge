export const TECH_CATEGORIES = [
  "Artificial Intelligence and Machine Learning",
  "Generative AI and LLMs",
  "Cybersecurity and Ethical Hacking",
  "Programming Languages and Frameworks",
  "Software Engineering and Development",
  "Data Science and Analytics",
  "Cloud Computing and DevOps",
  "Computer Networks",
  "Database Technologies",
  "Open-Source Projects",
  "Tech Company and Industry Updates",
  "Internships, Hackathons and Student Opportunities",
] as const;

export type TechCategory = (typeof TECH_CATEGORIES)[number];

export interface RssSource {
  name: string;
  url: string;
  defaultCategory: TechCategory;
}

export const RSS_SOURCES: RssSource[] = [
  { name: "GitHub Blog", url: "https://github.blog/feed/", defaultCategory: "Open-Source Projects" },
  { name: "AWS News Blog", url: "https://aws.amazon.com/blogs/aws/feed/", defaultCategory: "Cloud Computing and DevOps" },
  { name: "Google Cloud Blog", url: "https://cloudblog.withgoogle.com/rss/", defaultCategory: "Cloud Computing and DevOps" },
  { name: "NVIDIA Developer", url: "https://developer.nvidia.com/blog/feed/", defaultCategory: "Artificial Intelligence and Machine Learning" },
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", defaultCategory: "Generative AI and LLMs" },
  { name: "Microsoft DevBlogs", url: "https://devblogs.microsoft.com/landing/feed/", defaultCategory: "Software Engineering and Development" },
  { name: "Google Developers", url: "https://developers.googleblog.com/feeds/posts/default?alt=rss", defaultCategory: "Programming Languages and Frameworks" },
];

export interface ParsedTechNewsItem {
  title: string;
  url: string;
  summary: string;
  category: TechCategory;
  sourceName: string;
  publishedAt: Date;
  thumbnailUrl: string | null;
  whyItMatters: string;
  studentLearning: {
    concepts: string;
    skills: string;
    projectIdea: string;
    interviewRelevance: string;
    careerRelevance: string;
  };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

function extractSafeUrl(raw: string): string | null {
  const cleaned = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
  try {
    const u = new URL(cleaned);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch {
    // ignore
  }
  return null;
}

function extractThumbnail(block: string): string | null {
  const mediaMatch = block.match(/<(?:media:content|media:thumbnail|enclosure)[^>]+url=["']([^"']+)["']/i);
  if (mediaMatch) {
    const u = extractSafeUrl(mediaMatch[1]);
    if (u) return u;
  }
  const imgMatch = block.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) {
    const u = extractSafeUrl(imgMatch[1]);
    if (u) return u;
  }
  return null;
}

function classifyArticle(title: string, summary: string, fallback: TechCategory): TechCategory {
  const text = `${title} ${summary}`.toLowerCase();
  if (/\b(llm|gpt|generative ai|diffusion|transformer|foundation model|copilot|gemini|claude)\b/.test(text)) {
    return "Generative AI and LLMs";
  }
  if (/\b(machine learning|neural|deep learning|ai model|pytorch|tensorflow|cuda|inference)\b/.test(text)) {
    return "Artificial Intelligence and Machine Learning";
  }
  if (/\b(security|vulnerability|cve|zero-day|encryption|owasp|nist|auth|cyber|pentest|malware)\b/.test(text)) {
    return "Cybersecurity and Ethical Hacking";
  }
  if (/\b(postgres|mysql|sqlite|database|sql|nosql|redis|vector db|query optimization|index)\b/.test(text)) {
    return "Database Technologies";
  }
  if (/\b(kubernetes|docker|cloud|aws|azure|gcp|serverless|devops|ci\/cd|terraform)\b/.test(text)) {
    return "Cloud Computing and DevOps";
  }
  if (/\b(network|http\/3|tcp|dns|bgp|tls|latency|router|websocket|grpc)\b/.test(text)) {
    return "Computer Networks";
  }
  if (/\b(python|rust|typescript|java|c\+\+|go|react|next\.js|compiler|runtime|framework)\b/.test(text)) {
    return "Programming Languages and Frameworks";
  }
  if (/\b(open source|open-source|github|repository|maintainer|apache|linux)\b/.test(text)) {
    return "Open-Source Projects";
  }
  if (/\b(data science|analytics|spark|warehouse|pandas|etl|visualization)\b/.test(text)) {
    return "Data Science and Analytics";
  }
  if (/\b(internship|hackathon|fellowship|student|scholarship|competition)\b/.test(text)) {
    return "Internships, Hackathons and Student Opportunities";
  }
  return fallback;
}

function buildStudentInsights(category: TechCategory): {
  whyItMatters: string;
  studentLearning: ParsedTechNewsItem["studentLearning"];
} {
  const map: Record<TechCategory, { why: string; concepts: string; skills: string; project: string; interview: string; career: string }> = {
    "Artificial Intelligence and Machine Learning": {
      why: "Helps CS students connect ML theory to real production model training, inference optimization, and evaluation pipelines.",
      concepts: "Model generalization, latency-accuracy trade-offs, hardware acceleration",
      skills: "PyTorch, tensor optimization, model benchmarking",
      project: "Build an inference latency benchmark comparing quantized vs FP16 models",
      interview: "Explain bias-variance, gradient stability, and serving bottlenecks",
      career: "ML Engineer, AI Systems Engineer",
    },
    "Generative AI and LLMs": {
      why: "Modern software engineering increasingly integrates LLM APIs, retrieval-augmented generation, and agentic workflows.",
      concepts: "Tokenization, context windows, RAG, tool calling, prompt injection",
      skills: "Structured outputs, evaluation harnesses, vector indexing",
      project: "Create a citation-grounded Q&A assistant over technical documentation",
      interview: "Discuss hallucination mitigation, chunking strategies, and eval metrics",
      career: "Applied AI Engineer, LLM Platform Developer",
    },
    "Cybersecurity and Ethical Hacking": {
      why: "Security-first engineering is mandatory for exams, web platforms, and enterprise backend roles.",
      concepts: "Least privilege, threat modeling, CVEs, authentication hardening",
      skills: "OWASP Top 10 auditing, secure headers, sandboxing",
      project: "Audit an API for IDOR, SSRF, and broken access control with automated tests",
      interview: "Explain CSRF vs XSS, JWT rotation, and defense-in-depth",
      career: "Security Engineer, AppSec Analyst, Penetration Tester",
    },
    "Programming Languages and Frameworks": {
      why: "Staying current on language runtimes and type systems improves code reliability and interview readiness.",
      concepts: "Memory safety, static typing, concurrency primitives, compiler passes",
      skills: "Idiomatic TypeScript, Java, C++, Python performance profiling",
      project: "Refactor a CPU-bound parser and measure throughput improvements",
      interview: "Compare garbage collection vs manual memory management and async runtimes",
      career: "Software Development Engineer, Compiler/Runtime Engineer",
    },
    "Software Engineering and Development": {
      why: "Production engineering requires testing, observability, CI/CD, and maintainable architecture beyond syntax.",
      concepts: "Modular design, idempotency, structured logging, automated testing",
      skills: "Git workflows, integration testing, API contract design",
      project: "Add end-to-end Playwright + API contract checks to a full-stack app",
      interview: "Describe debugging production incidents and designing resilient APIs",
      career: "Full-Stack Engineer, Backend Engineer",
    },
    "Data Science and Analytics": {
      why: "Data-driven engineering powers product analytics, anomaly detection, and decision systems.",
      concepts: "Statistical significance, cohort analysis, feature engineering",
      skills: "SQL window functions, Python pandas/Polars, data cleaning",
      project: "Build an exam performance & item-difficulty analytics pipeline",
      interview: "Explain precision/recall, A/B test pitfalls, and SQL aggregations",
      career: "Data Scientist, Analytics Engineer",
    },
    "Cloud Computing and DevOps": {
      why: "Understanding containers, orchestration, and cloud networking is essential for deploying scalable systems.",
      concepts: "Containers, reverse proxies, autoscaling, health checks, zero-downtime deploys",
      skills: "Docker, Nginx, Linux process management, infrastructure as code",
      project: "Containerize a multi-service app with health checks and Redis queues",
      interview: "Walk through load balancing, horizontal scaling, and failure recovery",
      career: "Cloud Engineer, DevOps / SRE",
    },
    "Computer Networks": {
      why: "Networking fundamentals govern API latency, WebSockets, TLS security, and distributed reliability.",
      concepts: "TCP/UDP, TLS handshake, HTTP/2 & HTTP/3, WebSockets, DNS",
      skills: "Packet inspection, connection pooling, timeout/backoff tuning",
      project: "Build a realtime WebSocket monitor with exponential reconnection backoff",
      interview: "What happens when you type a URL, TCP vs UDP, HTTP/2 vs HTTP/3",
      career: "Network Engineer, Distributed Systems Engineer",
    },
    "Database Technologies": {
      why: "Strengthens your understanding of indexing, transactions, concurrency control, and query planning.",
      concepts: "B-Tree indexes, ACID transactions, connection pooling, MVCC",
      skills: "PostgreSQL EXPLAIN ANALYZE, schema normalization, Redis caching",
      project: "Optimize a slow relational schema and measure p95 query latency before/after",
      interview: "Isolation levels, deadlocks, sharding vs read replicas",
      career: "Database Engineer, Backend Architect",
    },
    "Open-Source Projects": {
      why: "Open-source engineering blogs reveal how widely used tools are designed, maintained, and reviewed.",
      concepts: "Code review, semantic versioning, community RFCs, licensing",
      skills: "Reading unfamiliar codebases, writing reproducible bug reports & PRs",
      project: "Contribute a documentation fix, test case, or small bugfix to an OSS repo",
      interview: "Explaining collaborative workflows and real-world debugging stories",
      career: "Software Engineer, Developer Advocate, OSS Maintainer",
    },
    "Tech Company and Industry Updates": {
      why: "Tracks architectural shifts, hiring trends, and platform ecosystems shaping engineering roles.",
      concepts: "Platform economics, developer tooling, enterprise adoption",
      skills: "Technical communication, evaluating build-vs-buy trade-offs",
      project: "Write a short technical architecture brief comparing two competing stacks",
      interview: "System trade-offs and product-minded engineering discussions",
      career: "Software Engineer, Technical Product Engineer",
    },
    "Internships, Hackathons and Student Opportunities": {
      why: "Surfaces programs, competitions, and developer initiatives that accelerate student portfolios and placements.",
      concepts: "Rapid prototyping, teamwork, technical pitching",
      skills: "48-hour MVP scoping, clean README/demo preparation",
      project: "Ship a working hackathon prototype with live deployment and tests",
      interview: "Discussing project impact, bottlenecks solved, and ownership",
      career: "Software Engineering Intern, Campus Innovator",
    },
  };

  const info = map[category];
  return {
    whyItMatters: info.why,
    studentLearning: {
      concepts: info.concepts,
      skills: info.skills,
      projectIdea: info.project,
      interviewRelevance: info.interview,
      careerRelevance: info.career,
    },
  };
}

export function parseRssItems(xml: string, source: RssSource): ParsedTechNewsItem[] {
  const itemBlocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const parsed: ParsedTechNewsItem[] = [];

  for (const block of itemBlocks) {
    const rawTitle = extractTag(block, "title");
    const title = decodeXmlEntities(rawTitle).slice(0, 200);
    let rawLink = extractTag(block, "link");
    if (!rawLink) {
      const atomLink = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (atomLink) rawLink = atomLink[1];
    }
    const url = extractSafeUrl(rawLink);
    if (!title || !url) continue;

    const rawDesc =
      extractTag(block, "description") ||
      extractTag(block, "summary") ||
      extractTag(block, "content:encoded") ||
      extractTag(block, "content");
    const summary = decodeXmlEntities(rawDesc).slice(0, 320) || `Published by ${source.name}.`;

    const rawDate = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated");
    const dt = rawDate ? new Date(decodeXmlEntities(rawDate)) : new Date();
    const publishedAt = Number.isNaN(dt.getTime()) ? new Date() : dt;

    const category = classifyArticle(title, summary, source.defaultCategory);
    const thumbnailUrl = extractThumbnail(block);
    const insights = buildStudentInsights(category);

    parsed.push({
      title,
      url,
      summary,
      category,
      sourceName: source.name,
      publishedAt,
      thumbnailUrl,
      whyItMatters: insights.whyItMatters,
      studentLearning: insights.studentLearning,
    });
  }

  return parsed
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
    .slice(0, 12);
}

export async function fetchParsedTechNewsItems(): Promise<{
  items: ParsedTechNewsItem[];
  sourcesSucceeded: number;
  sourcesFailed: number;
  errors: string[];
}> {
  let sourcesSucceeded = 0;
  let sourcesFailed = 0;
  const errors: string[] = [];

  const results = await Promise.allSettled(
    RSS_SOURCES.map(async (src) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(src.url, {
          signal: controller.signal,
          headers: { "User-Agent": "ExamForge-TechIntelligence/1.0 (+https://examforge.local)" },
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`${src.name} HTTP ${res.status}`);
        const xml = await res.text();
        return parseRssItems(xml, src);
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const items: ParsedTechNewsItem[] = [];
  results.forEach((r, idx) => {
    if (r.status === "fulfilled" && r.value.length > 0) {
      sourcesSucceeded++;
      items.push(...r.value);
    } else {
      sourcesFailed++;
      const reason = r.status === "rejected" ? String(r.reason) : "no items";
      errors.push(`${RSS_SOURCES[idx].name}: ${reason}`);
    }
  });

  return { items, sourcesSucceeded, sourcesFailed, errors };
}
