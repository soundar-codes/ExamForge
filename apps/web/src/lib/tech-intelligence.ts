import { prisma } from "@exam/db";
import {
  TECH_CATEGORIES,
  fetchParsedTechNewsItems,
  type TechCategory,
} from "@exam/shared";
import { getRedis } from "@/lib/queue";

export { TECH_CATEGORIES, type TechCategory };

const REFRESH_META_KEY = "tech_news:refresh_meta";
const REFRESH_TTL_MS = 24 * 60 * 60 * 1000;

export interface TechNewsRefreshMeta {
  lastSuccessfulRefreshAt: string | null;
  lastAttemptAt: string;
  inserted: number;
  skippedExisting: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  errors: string[];
}

export async function getTechNewsRefreshMeta(): Promise<TechNewsRefreshMeta | null> {
  try {
    const raw = await getRedis().get(REFRESH_META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TechNewsRefreshMeta;
  } catch {
    return null;
  }
}

export async function refreshTechNewsFromFeeds(): Promise<{
  inserted: number;
  updated: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  errors: string[];
  lastSuccessfulRefreshAt: string | null;
}> {
  const { items, sourcesSucceeded, sourcesFailed, errors } = await fetchParsedTechNewsItems();

  let inserted = 0;
  let skippedExisting = 0;
  const now = new Date();

  for (const item of items) {
    const existing = await prisma.techNews.findUnique({
      where: { url: item.url },
      select: { id: true },
    });
    if (existing) {
      // Do NOT overwrite original publishedAt or fetchedAt on already-stored articles
      skippedExisting++;
      continue;
    }
    await prisma.techNews.create({
      data: {
        ...item,
        fetchedAt: now,
      },
    });
    inserted++;
  }

  const prevMeta = await getTechNewsRefreshMeta();
  const lastSuccessfulRefreshAt =
    sourcesSucceeded > 0 ? now.toISOString() : prevMeta?.lastSuccessfulRefreshAt ?? null;

  const meta: TechNewsRefreshMeta = {
    lastSuccessfulRefreshAt,
    lastAttemptAt: now.toISOString(),
    inserted,
    skippedExisting,
    sourcesSucceeded,
    sourcesFailed,
    errors,
  };

  if (errors.length > 0) {
    console.error("[tech-intelligence] RSS fetch failures:", errors.join(" | "));
  }

  await getRedis()
    .set(REFRESH_META_KEY, JSON.stringify(meta), "EX", 7 * 24 * 3600)
    .catch(() => {});

  return {
    inserted,
    updated: 0,
    sourcesSucceeded,
    sourcesFailed,
    errors,
    lastSuccessfulRefreshAt,
  };
}

export async function ensureFreshTechNewsIfStale(): Promise<{
  degraded: boolean;
  lastUpdated: string | null;
}> {
  const meta = await getTechNewsRefreshMeta();
  const lastSuccessMs = meta?.lastSuccessfulRefreshAt
    ? new Date(meta.lastSuccessfulRefreshAt).getTime()
    : 0;

  if (lastSuccessMs > 0 && Date.now() - lastSuccessMs < REFRESH_TTL_MS) {
    return {
      degraded: meta ? meta.sourcesSucceeded === 0 : false,
      lastUpdated: meta?.lastSuccessfulRefreshAt ?? null,
    };
  }

  // Fallback check on DB latest createdAt if Redis meta hasn't been populated yet
  const latestArticle = await prisma.techNews.findFirst({
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const latestDbMs = latestArticle ? latestArticle.createdAt.getTime() : 0;
  if (latestDbMs > 0 && Date.now() - latestDbMs < REFRESH_TTL_MS) {
    return { degraded: false, lastUpdated: latestArticle!.createdAt.toISOString() };
  }

  if (latestArticle) {
    // Stale-while-revalidate when cached articles exist
    void refreshTechNewsFromFeeds().catch(() => {});
    return {
      degraded: meta ? meta.sourcesSucceeded === 0 : false,
      lastUpdated: meta?.lastSuccessfulRefreshAt ?? latestArticle.createdAt.toISOString(),
    };
  }

  try {
    const res = await refreshTechNewsFromFeeds();
    return {
      degraded: res.sourcesSucceeded === 0,
      lastUpdated: res.lastSuccessfulRefreshAt,
    };
  } catch {
    return { degraded: true, lastUpdated: null };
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
