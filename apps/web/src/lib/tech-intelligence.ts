import { prisma } from "@exam/db";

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

interface RssSource {
  name: string;
  url: string;
  defaultCategory: TechCategory;
}

const RSS_SOURCES: RssSource[] = [
  { name: "GitHub Blog", url: "https://github.blog/feed/", defaultCategory: "Open-Source Projects" },
  { name: "AWS News Blog", url: "https://aws.amazon.com/blogs/aws/feed/", defaultCategory: "Cloud Computing and DevOps" },
  { name: "Google Cloud Blog", url: "https://cloudblog.withgoogle.com/rss/", defaultCategory: "Cloud Computing and DevOps" },
  { name: "NVIDIA Developer", url: "https://developer.nvidia.com/blog/feed/", defaultCategory: "Artificial Intelligence and Machine Learning" },
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", defaultCategory: "Generative AI and LLMs" },
  { name: "Microsoft DevBlogs", url: "https://devblogs.microsoft.com/landing/feed/", defaultCategory: "Software Engineering and Development" },
  { name: "Google Developers", url: "https://developers.googleblog.com/feeds/posts/default?alt=rss", defaultCategory: "Programming Languages and Frameworks" },
];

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

function buildStudentInsights(category: TechCategory, title: string): {
  whyItMatters: string;
  studentLearning: {
    concepts: string;
    skills: string;
    projectIdea: string;
    interviewRelevance: string;
    careerRelevance: string;
  };
} {
  const map: Record<
    TechCategory,
    { why: string; concepts: string; skills: string; project: string; interview: string; career: string }
  > = {
    "Artificial Intelligence and Machine Learning": {
      why: `Helps CS students understand how "${title.slice(0, 60)}" advances real-world ML training, inference speed, and deployment pipelines.`,
      concepts: "Model inference latency, tensor optimization, evaluation metrics",
      skills: "Python, PyTorch, profiling GPU/CPU workloads",
      project: "Build a benchmarked classifier or local inference API with latency metrics",
      interview: "Trade-offs between model accuracy, memory footprint, and serving latency",
      career: "ML Engineer, Applied AI Scientist, MLOps Engineer",
    },
    "Generative AI and LLMs": {
      why: "Illustrates how modern LLM systems are architected, evaluated, and safely integrated into production software.",
      concepts: "Context windows, tool calling, RAG pipelines, prompt injection defense",
      skills: "Structured outputs, vector search, evaluation harnesses",
      project: "Create a citation-grounded Q&A assistant over technical documentation",
      interview: "Hallucination mitigation, chunking strategies, and token cost optimization",
      career: "AI Application Engineer, LLM Platform Engineer",
    },
    "Cybersecurity and Ethical Hacking": {
      why: "Highlights real-world threat vectors, defensive architecture, and secure coding practices expected in industry.",
      concepts: "Least privilege, input sanitization, threat modeling, CVEs",
      skills: "OWASP Top 10 auditing, TLS/JWT verification, sandbox isolation",
      project: "Build an automated HTTP security header & dependency vulnerability scanner",
      interview: "Preventing SQLi, XSS, CSRF, SSRF, and broken access control",
      career: "Security Engineer, AppSec Analyst, Penetration Tester",
    },
    "Programming Languages and Frameworks": {
      why: "Keeps your core language tooling, compiler features, and runtime performance knowledge up to date.",
      concepts: "Type systems, memory safety, async runtimes, compiler diagnostics",
      skills: "TypeScript, Python, C++17, Java 21+, profiling",
      project: "Implement a CLI tool or parser comparing performance across two runtimes",
      interview: "Memory management, concurrency models, and language trade-offs",
      career: "Software Development Engineer, Systems Engineer",
    },
    "Software Engineering and Development": {
      why: "Demonstrates how engineering teams ship reliable software with testing, observability, and clean architecture.",
      concepts: "CI/CD pipelines, idempotency, modular design, automated testing",
      skills: "Git workflows, integration testing, structured logging",
      project: "Add end-to-end Playwright + API contract tests to a full-stack project",
      interview: "System design, fault tolerance, and debugging production incidents",
      career: "Full-Stack Engineer, Backend Engineer",
    },
    "Data Science and Analytics": {
      why: "Shows how large-scale datasets are cleaned, queried, and turned into actionable product metrics.",
      concepts: "Data pipelines, aggregations, statistical significance",
      skills: "SQL window functions, Python pandas, data visualization",
      project: "Build an interactive analytics dashboard on public educational/tech datasets",
      interview: "SQL optimization, cohort analysis, handling skewed data",
      career: "Data Scientist, Data Engineer, Analytics Engineer",
    },
    "Cloud Computing and DevOps": {
      why: "Explains how modern applications scale reliably using cloud primitives, containers, and automation.",
      concepts: "Load balancing, autoscaling, IAM, zero-downtime deployments",
      skills: "Linux, Nginx, PM2/systemd, cloud networking, IaC",
      project: "Deploy a multi-service web app with reverse proxy, health checks, and backups",
      interview: "High availability, horizontal scaling, caching, and CDN architecture",
      career: "Cloud Engineer, DevOps / SRE",
    },
    "Computer Networks": {
      why: "Connects textbook networking protocols (TCP/TLS/DNS/HTTP) to real-world latency and reliability engineering.",
      concepts: "TLS handshake, WebSockets, congestion control, DNS caching",
      skills: "Wireshark/tcpdump diagnostics, HTTP caching headers, socket programming",
      project: "Build a realtime WebSocket chat/monitor with reconnection backoff",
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

function parseRssItems(xml: string, source: RssSource) {
  const itemBlocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const parsed: {
    title: string;
    url: string;
    summary: string;
    category: TechCategory;
    sourceName: string;
    publishedAt: Date;
    thumbnailUrl: string | null;
    whyItMatters: string;
    studentLearning: object;
  }[] = [];

  for (const block of itemBlocks.slice(0, 8)) {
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
    const insights = buildStudentInsights(category, title);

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
  return parsed;
}

export async function refreshTechNewsFromFeeds(): Promise<{
  inserted: number;
  updated: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  errors: string[];
}> {
  let inserted = 0;
  let updated = 0;
  let sourcesSucceeded = 0;
  let sourcesFailed = 0;
  const errors: string[] = [];

  const results = await Promise.allSettled(
    RSS_SOURCES.map(async (src) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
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

  const allItems: ReturnType<typeof parseRssItems> = [];
  results.forEach((r, idx) => {
    if (r.status === "fulfilled" && r.value.length > 0) {
      sourcesSucceeded++;
      allItems.push(...r.value);
    } else {
      sourcesFailed++;
      errors.push(`${RSS_SOURCES[idx].name}: ${r.status === "rejected" ? String(r.reason) : "no items"}`);
    }
  });

  const now = new Date();
  for (const item of allItems) {
    const existing = await prisma.techNews.findUnique({ where: { url: item.url }, select: { id: true } });
    if (existing) {
      await prisma.techNews.update({
        where: { id: existing.id },
        data: { fetchedAt: now },
      });
      updated++;
    } else {
      await prisma.techNews.create({
        data: {
          ...item,
          fetchedAt: now,
        },
      });
      inserted++;
    }
  }

  return { inserted, updated, sourcesSucceeded, sourcesFailed, errors };
}

export async function ensureFreshTechNewsIfStale(): Promise<{ degraded: boolean }> {
  const latest = await prisma.techNews.findFirst({
    orderBy: { fetchedAt: "desc" },
    select: { fetchedAt: true },
  });
  const ageMs = latest ? Date.now() - latest.fetchedAt.getTime() : Infinity;
  if (ageMs < 24 * 60 * 60 * 1000) {
    return { degraded: false };
  }
  // If cached articles already exist, refresh asynchronously (stale-while-revalidate) so page load never blocks
  if (latest) {
    void refreshTechNewsFromFeeds().catch(() => {});
    return { degraded: false };
  }
  try {
    const res = await refreshTechNewsFromFeeds();
    return { degraded: res.sourcesSucceeded === 0 };
  } catch {
    return { degraded: true };
  }
}

const CURATED_CS_LEARNING = [
  {
    category: "DSA",
    topic: "Two Pointers vs Sliding Window",
    explanation: "Use Two Pointers on sorted arrays to find pairs in O(N) time, and Sliding Window for contiguous subarrays/substrings with O(1) amortized state updates.",
    exampleCode: "int l = 0, sum = 0, best = 0;\nfor (int r = 0; r < n; r++) {\n  sum += a[r];\n  while (sum > k) sum -= a[l++];\n  best = max(best, r - l + 1);\n}",
    learnMoreUrl: "https://cp-algorithms.com/",
    dayIndex: 0,
  },
  {
    category: "SQL_DBMS",
    topic: "Composite B-Tree Index Leftmost Prefix Rule",
    explanation: "An index on (department, year_of_study, section) accelerates queries filtering on (department) or (department, year_of_study), but not (section) alone.",
    exampleCode: "CREATE INDEX idx_student_cohort ON students(department, year_of_study, section);\nEXPLAIN ANALYZE SELECT * FROM students WHERE department = 'CSE' AND year_of_study = 3;",
    learnMoreUrl: "https://www.postgresql.org/docs/current/indexes-multicolumn.html",
    dayIndex: 0,
  },
  {
    category: "OS",
    topic: "Processes vs Threads & Context Switching",
    explanation: "Processes have isolated virtual address spaces (protected by MMU), whereas threads in the same process share heap memory and incur lighter context switches.",
    exampleCode: "// Process isolation: separate page tables -> safer for sandboxing\n// Thread sharing: shared heap -> requires mutex/atomic synchronization",
    learnMoreUrl: "https://pages.cs.wisc.edu/~remzi/OSTEP/",
    dayIndex: 0,
  },
  {
    category: "NETWORKS",
    topic: "TCP 3-Way Handshake & TLS 1.3 Latency",
    explanation: "TCP establishes reliable transport via SYN -> SYN-ACK -> ACK (1 RTT). TLS 1.3 completes encrypted key exchange in 1 RTT (0-RTT on resumption).",
    exampleCode: "Client --[SYN + TLS ClientHello]--> Server\nClient <--[SYN-ACK + ServerHello + Cert]-- Server\nClient --[ACK + Encrypted Request]--> Server",
    learnMoreUrl: "https://hpbn.co/",
    dayIndex: 0,
  },
  {
    category: "PROGRAMMING",
    topic: "Fast I/O in C++ Competitive Coding",
    explanation: "Untying cin from stdio prevents buffer flushes on every input/output operation, speeding up large array reads by 5-10x.",
    exampleCode: "ios::sync_with_stdio(false);\ncin.tie(nullptr);\n// Always use '\\n' instead of endl inside loops",
    learnMoreUrl: "https://en.cppreference.com/w/cpp/io/ios_base/sync_with_stdio",
    dayIndex: 0,
  },
  {
    category: "CYBERSECURITY",
    topic: "Preventing SQL Injection with Parameterized Queries",
    explanation: "Never concatenate user input into SQL strings. Prepared statements separate SQL syntax from bound parameter values at the protocol level.",
    exampleCode: "// Safe (Prisma / pg parameterized):\nawait prisma.user.findUnique({ where: { email: userInput } });\n// Unsafe: `SELECT * FROM users WHERE email = '${userInput}'`",
    learnMoreUrl: "https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html",
    dayIndex: 0,
  },
  {
    category: "INTERVIEW",
    topic: "Idempotency in Payment & Exam Submission APIs",
    explanation: "An idempotent endpoint ensures retrying the same request (e.g. double-clicking Submit or network retry) produces the exact same final state without duplicate side effects.",
    exampleCode: "if (existingAttempt.isLocked) {\n  return { attempt: existingAttempt, alreadySubmitted: true };\n}",
    learnMoreUrl: "https://stripe.com/docs/api/idempotent_requests",
    dayIndex: 0,
  },
  {
    category: "DSA",
    topic: "Monotonic Stack for Next Greater Element",
    explanation: "Maintain a decreasing stack of indices; each element is pushed and popped at most once, solving Next Greater Element in O(N) instead of O(N^2).",
    exampleCode: "stack<int> st;\nfor (int i = 0; i < n; i++) {\n  while (!st.empty() && a[st.top()] < a[i]) { ans[st.top()] = a[i]; st.pop(); }\n  st.push(i);\n}",
    learnMoreUrl: "https://cp-algorithms.com/",
    dayIndex: 1,
  },
  {
    category: "SQL_DBMS",
    topic: "ACID Transactions & Atomic Counters",
    explanation: "Using atomic database increments prevents race conditions when two concurrent requests update the same counter simultaneously.",
    exampleCode: "UPDATE attempts SET violation_count = violation_count + 1 WHERE id = $1 RETURNING violation_count;",
    learnMoreUrl: "https://www.postgresql.org/docs/current/transaction-iso.html",
    dayIndex: 1,
  },
];

export async function ensureCuratedDailyLearningSeeded() {
  const count = await prisma.dailyLearningContent.count();
  if (count === 0) {
    await prisma.dailyLearningContent.createMany({ data: CURATED_CS_LEARNING });
  }
}
