import type { ExecutionDiagnostic, SupportedLanguage } from "@exam/shared";

function adjustLine(rawLine: number, headLineOffset: number): number {
  return Math.max(1, rawLine - headLineOffset);
}

export function parseCompilerDiagnostics(
  language: SupportedLanguage,
  rawOutput: string,
  headLineOffset = 0
): ExecutionDiagnostic[] {
  if (!rawOutput || !rawOutput.trim()) return [];
  const lines = rawOutput.replace(/\r\n/g, "\n").split("\n");
  const diagnostics: ExecutionDiagnostic[] = [];
  const seen = new Set<string>();

  const pushDiag = (d: ExecutionDiagnostic) => {
    const key = `${d.file ?? ""}:${d.line ?? 0}:${d.column ?? 0}:${d.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push(d);
  };

  if (language === "c" || language === "cpp") {
    // Format: main.cpp:5:12: error: expected ';' before 'return'
    const re = /^([^:\s]+):(\d+):(?:(\d+):)?\s*(fatal error|error|warning):\s*(.+)$/;
    for (const l of lines) {
      const m = l.match(re);
      if (!m) continue;
      const line = adjustLine(Number(m[2]), headLineOffset);
      const column = m[3] ? Number(m[3]) : undefined;
      const sev = m[4] === "warning" ? "warning" : "error";
      const msg = m[5].trim();
      pushDiag({
        file: m[1],
        line,
        column,
        severity: sev,
        message: msg,
        errorType: sev === "warning" ? "Compiler Warning" : "Compilation Error",
      });
    }
  } else if (language === "java") {
    // Format: Main.java:5: error: ';' expected
    const re = /^([^:\s]+\.java):(\d+):\s*(error|warning):\s*(.+)$/;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const line = adjustLine(Number(m[2]), headLineOffset);
      const sev = m[3] === "warning" ? "warning" : "error";
      let column: number | undefined;
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const caretIdx = lines[j].indexOf("^");
        if (caretIdx >= 0) {
          column = caretIdx + 1;
          break;
        }
      }
      pushDiag({
        file: m[1],
        line,
        column,
        severity: sev,
        message: m[4].trim(),
        errorType: sev === "warning" ? "Compiler Warning" : "Compilation Error",
      });
    }
    // Also parse Java runtime stack traces: at Main.main(Main.java:7)
    const stackRe = /at\s+[\w.$]+\((Main\.java):(\d+)\)/;
    for (const l of lines) {
      const sm = l.match(stackRe);
      if (!sm) continue;
      const errHeader = lines.find((x) => /Exception|Error/.test(x))?.trim();
      pushDiag({
        file: sm[1],
        line: adjustLine(Number(sm[2]), headLineOffset),
        severity: "error",
        message: errHeader || "Runtime exception",
        errorType: "Runtime Error",
      });
    }
  } else if (language === "python") {
    // Format: File "main.py", line 5 ... followed by SyntaxError: ... / IndentationError: ... / NameError: ...
    const fileLineRe = /File\s+"([^"]+)",\s+line\s+(\d+)/;
    let lastFile: string | undefined;
    let lastLine: number | undefined;
    let lastCol: number | undefined;
    for (let i = 0; i < lines.length; i++) {
      const fm = lines[i].match(fileLineRe);
      if (fm) {
        lastFile = fm[1].split("/").pop() || fm[1];
        lastLine = adjustLine(Number(fm[2]), headLineOffset);
        lastCol = undefined;
        // Look ahead for caret line
        if (i + 2 < lines.length && /^\s*\^+\s*$/.test(lines[i + 2])) {
          lastCol = lines[i + 2].indexOf("^") + 1;
        }
        continue;
      }
      const errMatch = lines[i].match(/^([A-Za-z_]*Error|Exception):\s*(.+)$/);
      if (errMatch && lastLine !== undefined) {
        pushDiag({
          file: lastFile || "main.py",
          line: lastLine,
          column: lastCol,
          severity: "error",
          message: `${errMatch[1]}: ${errMatch[2].trim()}`,
          errorType: errMatch[1],
        });
      }
    }
  } else if (language === "javascript") {
    // SyntaxError: main.js:5  OR stack trace: at main (/tmp/work/main.js:5:11)
    const headerRe = /^(?:.*\/)?(main\.js):(\d+)(?::(\d+))?$/;
    const stackRe = /at\s+(?:.*?\()?(?:.*\/)?(main\.js):(\d+):(\d+)\)?/;
    const errLine = lines.find((l) => /^(SyntaxError|ReferenceError|TypeError|RangeError|Error):/.test(l.trim()));
    const errType = errLine ? errLine.trim().split(":")[0] : "Runtime Error";
    const errMsg = errLine ? errLine.trim() : "JavaScript execution error";

    for (let i = 0; i < lines.length; i++) {
      const hm = lines[i].trim().match(headerRe);
      if (hm) {
        let col = hm[3] ? Number(hm[3]) : undefined;
        if (!col && i + 2 < lines.length && /^\s*\^/.test(lines[i + 2])) {
          col = lines[i + 2].indexOf("^") + 1;
        }
        pushDiag({
          file: hm[1],
          line: adjustLine(Number(hm[2]), headLineOffset),
          column: col,
          severity: "error",
          message: errMsg,
          errorType: errType,
        });
        break;
      }
      const sm = lines[i].match(stackRe);
      if (sm) {
        pushDiag({
          file: sm[1],
          line: adjustLine(Number(sm[2]), headLineOffset),
          column: Number(sm[3]),
          severity: "error",
          message: errMsg,
          errorType: errType,
        });
        break;
      }
    }
  } else if (language === "sql") {
    pushDiag({
      file: "query.sql",
      line: 1,
      severity: "error",
      message: rawOutput.trim(),
      errorType: "SQL Error",
    });
  }

  return diagnostics;
}

export function classifyRuntimeError(
  stderr: string,
  exitCode: number | null,
  signal: NodeJS.Signals | null
): { errorCategory: string; isMemoryLimit: boolean } {
  const s = stderr || "";
  if (
    /OutOfMemoryError|MemoryError|std::bad_alloc|JavaScript heap out of memory|Cannot allocate memory/i.test(s)
  ) {
    return { errorCategory: "Memory Limit Exceeded", isMemoryLimit: true };
  }
  if (signal === "SIGSEGV" || exitCode === 139) {
    return { errorCategory: "Segmentation Fault (SIGSEGV)", isMemoryLimit: false };
  }
  if (signal === "SIGABRT" || exitCode === 134) {
    return { errorCategory: "Aborted (SIGABRT)", isMemoryLimit: false };
  }
  if (signal === "SIGFPE" || exitCode === 136) {
    return { errorCategory: "Division by Zero / Arithmetic Exception (SIGFPE)", isMemoryLimit: false };
  }
  if (/NullPointerException/i.test(s)) {
    return { errorCategory: "Null Pointer Exception", isMemoryLimit: false };
  }
  if (/ArrayIndexOutOfBoundsException|StringIndexOutOfBoundsException|IndexError|std::out_of_range/i.test(s)) {
    return { errorCategory: "Index Out of Bounds", isMemoryLimit: false };
  }
  if (/ZeroDivisionError|ArithmeticException:\s*\/\s*by\s*zero/i.test(s)) {
    return { errorCategory: "Division by Zero", isMemoryLimit: false };
  }
  if (/RecursionError|StackOverflowError|Maximum call stack size exceeded/i.test(s)) {
    return { errorCategory: "Stack Overflow", isMemoryLimit: false };
  }
  if (/SyntaxError|IndentationError/i.test(s)) {
    return { errorCategory: "Syntax Error", isMemoryLimit: false };
  }
  if (/NameError|ReferenceError/i.test(s)) {
    return { errorCategory: "Undefined Identifier", isMemoryLimit: false };
  }
  return { errorCategory: "Runtime Error", isMemoryLimit: false };
}
