export const EXAMFORGE_EXTENSION_ID = "jgjjpmbhnenoaebhfaangabacnciocmk";
export const EXAMFORGE_EXTENSION_VERSION = "1.0.0";
type ExternalRuntime = {
  lastError?: { message?: string };
  sendMessage(id: string, request: unknown, callback: (response: unknown) => void): void;
};
export async function verifyExamForgeExtension(): Promise<boolean> {
  const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: ExternalRuntime } }).chrome?.runtime;
  if (!runtime?.sendMessage) return false;
  const nonce = crypto.randomUUID();
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 2500);
    try {
      runtime.sendMessage(EXAMFORGE_EXTENSION_ID, { type: "EXAMFORGE_READINESS_CHECK", nonce }, raw => {
        clearTimeout(timer);
        const error = runtime.lastError;
        const response = raw as { type?: string; nonce?: string; version?: string } | undefined;
        resolve(!error && response?.type === "EXAMFORGE_READINESS_RESPONSE" && response.nonce === nonce && response.version === EXAMFORGE_EXTENSION_VERSION);
      });
    } catch { clearTimeout(timer); resolve(false); }
  });
}
