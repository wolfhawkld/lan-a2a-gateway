import { appendFile } from "node:fs/promises";
import type { ResolvedConfig } from "./config.js";

export interface AuditEvent {
  at?: string;
  type: string;
  principalId?: string;
  method?: string;
  path?: string;
  status?: number;
  taskId?: string;
  errorCode?: string;
  details?: Record<string, unknown>;
}

export async function writeAudit(config: ResolvedConfig, event: AuditEvent): Promise<void> {
  if (!config.audit.enabled) return;
  const payload = JSON.stringify({ at: new Date().toISOString(), ...event });
  try {
    await appendFile(config.audit.path, `${payload}\n`, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ at: new Date().toISOString(), type: "audit.write_failed", message }));
  }
}
