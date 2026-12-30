# ExamForge Readiness Check

Free, permission-free Chromium Manifest V3 extension. Install before a proctored exam:
1. Download the repository ZIP from GitHub and extract it.
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Enable Developer mode; click Load unpacked and choose `apps/check-extension`.
4. Confirm the ID is `jgjjpmbhnenoaebhfaangabacnciocmk`.
5. Open the ExamForge precheck, click Check Extension, and confirm other unauthorized extensions are disabled.

For deployment across college-managed browsers, administrators should use their normal managed extension installation policy. No Web Store publication or signing is included. The fixed public manifest key makes unpacked installations use the same identifier. The extension responds only to the production ExamForge origin and does not inspect other extensions, tabs, history, clipboard, or student data. The browser-side handshake is a readiness check, not tamper-proof anti-cheat or remote device attestation. Practice exams are exempt.
