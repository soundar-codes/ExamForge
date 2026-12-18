// Centralized Oracle Database Connection Pool & Transaction Helper (oracledb)
// Configure ORACLE_USER, ORACLE_PASSWORD, ORACLE_CONNECT_STRING, and optional ORACLE_WALLET_DIR.

declare const process: { env: Record<string, string | undefined> };

export interface OracleConfig {
  user: string;
  password: string;
  connectString: string;
  walletLocation?: string;
}

export function getOracleConfig(): OracleConfig | null {
  const user = process.env.ORACLE_USER?.trim();
  const password = process.env.ORACLE_PASSWORD?.trim();
  const connectString = process.env.ORACLE_CONNECT_STRING?.trim();
  if (!user || !password || !connectString) return null;
  return {
    user,
    password,
    connectString,
    walletLocation: process.env.ORACLE_WALLET_DIR?.trim() || undefined,
  };
}

export async function checkOracleHealth(): Promise<{ configured: boolean; connected: boolean; error?: string }> {
  const cfg = getOracleConfig();
  if (!cfg) {
    return {
      configured: false,
      connected: false,
      error: "ORACLE_USER, ORACLE_PASSWORD, and ORACLE_CONNECT_STRING are not configured.",
    };
  }
  try {
    const oracledb = (await import(/* webpackIgnore: true */ "oracledb" as string)) as {
      getConnection: (c: Record<string, unknown>) => Promise<{ execute: (sql: string) => Promise<unknown>; close: () => Promise<void> }>;
    };
    const conn = await oracledb.getConnection({
      user: cfg.user,
      password: cfg.password,
      connectString: cfg.connectString,
      ...(cfg.walletLocation ? { walletLocation: cfg.walletLocation } : {}),
    });
    await conn.execute("SELECT 1 FROM DUAL");
    await conn.close();
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : "Oracle connection failed",
    };
  }
}
