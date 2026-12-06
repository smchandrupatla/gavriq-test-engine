// Cleanup for SIT cases that create Data Responder stubs (KAN-2416, Story KAN-2409).
// A case names its stubs through name() and calls run() from an `after` hook; run() archives
// exactly the stubs it named (never another case's, never a real stub) so a green run leaves no
// SIT-DR-* stub active. Archiving, not deleting, keeps the audit trail and the "archive older
// than 7 days" action on the All stubs page still has a meaning for the rare leftover.
import { apiJson, correlationId } from "./client.ts";

type ApiResult = { status: number; body: unknown };
type StubRow = { id: string; name: string; status: string; etag?: string };
type Api = (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<ApiResult>;

export function createStubCleanup(api: Api = apiJson as unknown as Api) {
  const created = new Set<string>();
  return {
    name(prefix: string): string {
      const value = correlationId(prefix);
      created.add(value);
      return value;
    },
    remember(name: string): void {
      created.add(name);
    },
    names(): string[] {
      return [...created];
    },
    async run(): Promise<{ archived: string[]; skipped: string[] }> {
      const result = { archived: [] as string[], skipped: [] as string[] };
      if (created.size === 0) return result;
      try {
        const list = await api("/api/v1/data-responders?include=archived");
        const rows: StubRow[] = (list.body as { data?: StubRow[] } | null | undefined)?.data || [];
        for (const row of rows) {
          if (!created.has(row.name) || (row.status !== "draft" && row.status !== "active")) continue;
          const res = await api(`/api/v1/data-responders/${encodeURIComponent(row.id)}/archive`, { method: "POST", headers: { "if-match": row.etag || "" }, body: "{}" });
          if (res.status === 200) result.archived.push(row.id);
          else result.skipped.push(`${row.id}: HTTP ${res.status}`);
        }
      } catch (error) {
        result.skipped.push(error instanceof Error ? error.message : String(error));
      }
      return result;
    },
  };
}
