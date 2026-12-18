declare module "sql.js" {
  export default function initSqlJs(config?: unknown): Promise<{
    Database: new () => {
      run: (sql: string) => void;
      exec: (sql: string) => { columns: string[]; values: unknown[][] }[];
      close: () => void;
    };
  }>;
}
