# ExamForge Browser Lab

A standalone static coding practice application. It does not change the existing ExamForge production deployment. No server-side compilation, execution API, Docker, Redis, login, API key, or paid service is required.

## Start locally

Extract the ZIP, enter the extracted folder, and serve it over HTTP:

```bash
cd ExamForge-Browser-Lab
python3 -m http.server 8080
```

Open http://localhost:8080. Do not double-click index.html directly: Web Workers and Service Workers need an HTTP(S) origin. The local Python server serves static files only; it does not execute submitted programs.

## Static deployment

- Vercel: create a separate project importing a repository containing these files at the root. Framework preset **Other**, no build command, use the repository root as the output directory. No environment variables are needed.
- GitHub Pages: commit the files to a repository, enable Pages from its default branch and root. All local asset paths are relative, so repository subpaths work.
- Start with modern desktop Chromium/Firefox and an internet connection for first runtime use. Select a language, wait for runtime ready, then Run or Submit. On subsequent uses the service worker caches allowed CDN runtime assets when the browser permits it. Cache Storage may be cleared or evicted by the browser. A fresh worker still initializes its VM from cached assets.
- Browser diagnostic suite: open `tests/smoke.html` under the same deployed origin, click Start smoke tests, and check the 12 results. Run it before an exam on the actual student browser.

## Structure

| File | Responsibility |
|---|---|
| index.html / styles.css | Responsive workspace, stdin, console, editable tests |
| app.js | Monaco CDN loader, language templates, worker orchestration, deadline, grading |
| workerCommon.js | Shared worker messages and captured output limits |
| pythonWorker.js | Pyodide 0.27.7, isolated namespace and finite stdin |
| cppWorker.js | JSCPP worker adapter for C-compatible code and C++ |
| javaRunner.js | DoppioJVM, BrowserFS in-memory filesystem, OpenJDK 8 javac and Main execution |
| sw.js | Cache Storage for allowlisted runtime/Monaco CDN assets |
| vercel.json | Static deployment configuration |
| tests/smoke.html / smoke.js | Browser execution diagnostic |

## Runtime limits

- Python runs real CPython via Pyodide. The standard library is available; there is no automatic arbitrary package installation.
- C and C++ run via JSCPP, an interpreter of a supported C++ subset, including common C-style stdio. This is **not GCC/Clang** and does not implement all C/C++ standards, preprocessor features, pointers, libraries, STL, or system calls. Compatibility must be checked against each exam problem.
- Java uses real OpenJDK 8 javac and the Doppio JVM. Use a single public class Main without packages. The archive is approximately 38 MiB and is retrieved from a historical third-party mirror; it is not a modern, maintained JVM or Java 17/21. Java cold compilation/VM startup are slower than native Java. Java source compilation and VM boot have a separate 90-second preparation deadline; the 3-second program execution deadline begins just before calling Main. Python and JSCPP start their 3-second deadline before interpreting the supplied source. A separate 180-second runtime download deadline avoids counting first-time CDN downloads as user execution.
- Every run/test uses a fresh dedicated Worker, giving clean program state. Termination occurs when the UI's 3-second timer fires; background-tab timer throttling and device resource pressure mean browsers cannot guarantee an exact real-time deadline. UI responsiveness depends on device and browser. Standard output and error combined are capped at 65,536 JavaScript characters; this is not a strict byte or RAM quota. Very memory-heavy code may still crash its worker/tab.
- Grading compares stdout after normalizing line endings, trailing horizontal spaces on lines, and terminal newlines. Leading spaces and other internal whitespace remain significant. Input is passed verbatim (no trimming).
- Browser workers isolate execution from the UI thread, but are **not a security sandbox for adversarial exams**. Students control their browser and can inspect the tests, runtime, and results, or manipulate grading. Pyodide supports JS interoperability. Host on a separate static origin without authentication cookies, production API keys, or sensitive data. Do not put hidden test cases or secrets in this package.
- External runtime assets are downloaded from public CDNs (no submitted code is sent to them by the application). Java and JSCPP URLs are historical/unversioned and may change or disappear. For a production rollout, audit and pin known-good assets on a trusted CDN/static host, check licenses, and test the exact browser versions.

## CDN locations

- Monaco 0.52.2: https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs/loader.js
- Pyodide 0.27.7: https://cdn.jsdelivr.net/npm/pyodide@0.27.7/pyodide.js
- JSCPP: https://felixhao28.github.io/JSCPP/dist/JSCPP.es5.min.js
- Doppio BrowserFS: https://dfabric.github.io/browser-tools/apps/doppio/js/browserfs.min.js
- Doppio JVM: https://dfabric.github.io/browser-tools/apps/doppio/js/doppio.js
- OpenJDK 8 archive: https://dfabric.github.io/browser-tools/apps/doppio/doppio_home.zip

## Verification

Local worker-adapter execution with the fetched CDN assets passed 12/12 scenarios (multiline stdin/stdout, syntax error, and hard worker termination for infinite loops in each of four languages). Python used real Pyodide, C/C++ real JSCPP, and Java real Doppio javac plus Scanner and System.out. These checks used a Node worker-thread simulation with local copies of the actual CDN assets because the browser binary was unavailable in the execution environment. Full actual browser Monaco/Cache Storage behavior and the browser smoke test were not verified here; execute the smoke suite before using it in class.

## Classroom capacity

60 students do not share a compiler queue or compiler CPU, because all execution runs on each student's device. Static server load is limited to file delivery. First-load downloads and student device speeds vary, especially for Java; use a preflight session to warm caches and confirm compatibility. This app does not secure exam results against tampering. It is a practice/visible-test runner and should not replace authoritative secure exam grading.
