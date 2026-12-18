export interface ProctorEventInput {
  eventType: string;
  severity: string;
}

export function computeCheatingRiskScore(params: {
  events: ProctorEventInput[];
  totalScore: number;
  totalMarks: number;
  timeTakenSec: number;
  durationSec: number;
}): { riskScore: number; riskBand: "Low" | "Medium" | "High" } {
  const { events, totalScore, totalMarks, timeTakenSec, durationSec } = params;

  // 1. 60% weighted proctoring events (high=3, medium=2, low=0.5, capped at 20)
  let rawPoints = 0;
  let highFocusCount = 0;
  for (const e of events) {
    if (e.severity === "high") rawPoints += 3;
    else if (e.severity === "medium") rawPoints += 2;
    else rawPoints += 0.5;

    if (["copy_paste", "devtools_attempt", "multiple_faces"].includes(e.eventType)) {
      highFocusCount++;
    }
  }
  const eventComponent = (Math.min(20, rawPoints) / 20) * 60;

  // 2. 25% top score AND unusually fast
  const scoreRatio = totalMarks > 0 ? totalScore / totalMarks : 0;
  const timeRatio = durationSec > 0 ? timeTakenSec / durationSec : 1;
  const fastTopComponent = scoreRatio >= 0.8 && timeRatio < 0.4 ? 25 : 0;

  // 3. 15% copy/paste + devtools + multi-face events (capped at 5 events)
  const focusComponent = (Math.min(5, highFocusCount) / 5) * 15;

  const riskScore = Math.round((eventComponent + fastTopComponent + focusComponent) * 10) / 10;
  const riskBand = riskScore >= 55 ? "High" : riskScore >= 35 ? "Medium" : "Low";
  return { riskScore, riskBand };
}

export function computeTokenSimilarity(codeA: string, codeB: string, n = 4): number {
  const tokenize = (code: string) =>
    code
      .replace(/\/\/.*|\/\*[\s\S]*?\*\/|#.*/g, "")
      .replace(/\s+/g, " ")
      .replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, "ID")
      .trim()
      .split(" ")
      .filter(Boolean);

  const ngrams = (tokens: string[]) => {
    const set = new Set<string>();
    if (tokens.length < n) {
      set.add(tokens.join(" "));
      return set;
    }
    for (let i = 0; i <= tokens.length - n; i++) {
      set.add(tokens.slice(i, i + n).join(" "));
    }
    return set;
  };

  const setA = ngrams(tokenize(codeA));
  const setB = ngrams(tokenize(codeB));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const g of setA) {
    if (setB.has(g)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Math.round((intersection / union) * 1000) / 1000;
}

export function computeTextSimilarity(textA: string, textB: string, n = 3): number {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean);

  const ngrams = (words: string[]) => {
    const set = new Set<string>();
    if (words.length < n) {
      if (words.length > 0) set.add(words.join(" "));
      return set;
    }
    for (let i = 0; i <= words.length - n; i++) {
      set.add(words.slice(i, i + n).join(" "));
    }
    return set;
  };

  const setA = ngrams(norm(textA));
  const setB = ngrams(norm(textB));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const g of setA) {
    if (setB.has(g)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Math.round((intersection / union) * 1000) / 1000;
}

export function extractMatchedLines(codeA: string, codeB: string): string[] {
  const linesA = new Set(
    codeA
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length >= 6)
  );
  const matched: string[] = [];
  for (const line of codeB.split("\n")) {
    const t = line.trim();
    if (t.length >= 6 && linesA.has(t) && !matched.includes(t)) {
      matched.push(t);
      if (matched.length >= 5) break;
    }
  }
  return matched;
}

export function correlateFocusWithSubmissions(
  events: { eventType: string; occurredAt: Date }[],
  submissions: { id: string; questionId: string; submittedAt: Date }[],
  windowSec = 60
) {
  const focusEvents = events.filter((e) => ["tab_switch", "focus_loss", "fullscreen_exit"].includes(e.eventType));
  const flags: { submissionId: string; questionId: string; focusEventType: string; secondsBeforeSubmit: number }[] = [];
  for (const sub of submissions) {
    for (const ev of focusEvents) {
      const diffSec = Math.round((sub.submittedAt.getTime() - ev.occurredAt.getTime()) / 1000);
      if (diffSec >= 0 && diffSec <= windowSec) {
        flags.push({
          submissionId: sub.id,
          questionId: sub.questionId,
          focusEventType: ev.eventType,
          secondsBeforeSubmit: diffSec,
        });
        break;
      }
    }
  }
  return flags;
}
