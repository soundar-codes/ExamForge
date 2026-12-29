import { after } from "next/server";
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

// The shared BullMQ connection can retry indefinitely. Bound optional cache
// operations so a Redis outage cannot stall the public news page.
async function cached<T>(operation: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation.catch(() => fallback),
      new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), 1200); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getTechNewsRefreshMeta(): Promise<TechNewsRefreshMeta | null> {
  try {
    const raw = await cached(getRedis().get(REFRESH_META_KEY), null);
    if (!raw) return null;
    return JSON.parse(raw) as TechNewsRefreshMeta;
  } catch {
    return null;
  }
}

// Share concurrent requests within one instance. Redis also coordinates the worker
// and other web instances. The short gate expires even if the process is killed.
let refreshing: Promise<Awaited<ReturnType<typeof importFeeds>>> | undefined;
export function refreshTechNewsFromFeeds() {
  refreshing ??= importFeeds().finally(() => { refreshing = undefined; });
  return refreshing;
}

async function importFeeds(): Promise<{
  inserted: number;
  updated: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  errors: string[];
  lastSuccessfulRefreshAt: string | null;
}> {
  const acquired = await cached(getRedis().set("tech_news:refresh_gate", "1", "EX", 60, "NX"), "OK");
  if (!acquired) {
    const meta = await getTechNewsRefreshMeta();
    return {
      inserted: 0, updated: 0, sourcesSucceeded: meta?.sourcesSucceeded ?? 0,
      sourcesFailed: meta?.sourcesFailed ?? 0, errors: meta?.errors ?? [],
      lastSuccessfulRefreshAt: meta?.lastSuccessfulRefreshAt ?? null,
    };
  }
  const { items, sourcesSucceeded, sourcesFailed, errors } = await fetchParsedTechNewsItems();

  const now = new Date();
  const { count: inserted } = await prisma.techNews.createMany({
    data: items.map(item => ({ ...item, fetchedAt: now })),
    skipDuplicates: true,
  });
  const skippedExisting = items.length - inserted;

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

  await cached(getRedis().set(REFRESH_META_KEY, JSON.stringify(meta), "EX", 7 * 24 * 3600), null);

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
    after(async () => { await refreshTechNewsFromFeeds(); });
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
  {
    category: "OS", topic: "Page faults", dayIndex: 1,
    explanation: "A valid page can be absent from RAM. The OS maps a frame and retries the interrupted instruction.",
    exampleCode: "char *p = calloc(4096, 1);\nif (p) { p[0] = 1; free(p); }",
  },
  {
    category: "NETWORKS", topic: "DNS caching", dayIndex: 1,
    explanation: "A resolver can reuse a DNS answer until its time to live expires. Inspect the remaining seconds in the answer section.",
    exampleCode: "dig example.org A +noall +answer",
  },
  {
    category: "PROGRAMMING", topic: "Avoid shared rows in Python", dayIndex: 1,
    explanation: "A list comprehension creates each row separately so updating one cell leaves the other rows unchanged.",
    exampleCode: "grid = [[0] * 3 for _ in range(2)]\ngrid[0][0] = 1\nassert grid[1][0] == 0",
  },
  {
    category: "CYBERSECURITY", topic: "Check resource ownership", dayIndex: 1,
    explanation: "Restrict a query to the signed-in student's records. Take the identity from the verified session.",
    exampleCode: "const where = { id: attemptId, studentId: session.studentId };",
  },
  {
    category: "INTERVIEW", topic: "Estimate request volume", dayIndex: 1,
    explanation: "Divide active clients by the polling interval to estimate average traffic. Simultaneous starts can produce a much larger peak.",
    exampleCode: "const requestsPerSecond = 60 / 5; // 12 on average",
  },
];

// Add missing lessons to existing installations without reactivating hidden rows.
let seeded: Promise<void> | undefined;
export function ensureCuratedDailyLearningSeeded() {
  seeded ??= seedMissing().catch(error => { seeded = undefined; throw error; });
  return seeded;
}

async function seedMissing() {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(72402135)`;
    const rows = await tx.dailyLearningContent.findMany({ select: { topic: true } });
    const topics = new Set(rows.map(row => row.topic));
    const data = CURATED_CS_LEARNING.filter(item => !topics.has(item.topic));
    if (data.length) await tx.dailyLearningContent.createMany({ data });
  });
}
