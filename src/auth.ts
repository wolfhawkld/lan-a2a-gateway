import { timingSafeEqual } from "node:crypto";
import { ALL_SCOPES, type ResolvedConfig, type Scope } from "./config.js";

export interface Principal {
  id: string;
  scopes: Scope[];
}

export function authenticate(headers: HeadersLike, config: ResolvedConfig): Principal | null {
  if (config.auth.mode === "none") {
    return { id: "anonymous", scopes: ALL_SCOPES };
  }

  const token = bearerToken(headers.authorization);
  if (!token) return null;

  if (config.auth.token && safeEqual(token, config.auth.token)) {
    return { id: config.self.id, scopes: ALL_SCOPES };
  }

  const peer = config.peers.find((candidate) => candidate.token && safeEqual(token, candidate.token));
  if (!peer) return null;
  return { id: peer.id, scopes: peer.scopes };
}

export function hasScope(principal: Principal, scope: Scope): boolean {
  return principal.scopes.includes(scope);
}

interface HeadersLike {
  authorization?: string | string[];
}

function bearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.byteLength !== rightBuffer.byteLength) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}
