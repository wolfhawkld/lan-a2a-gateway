import type { ResolvedConfig, Scope } from "../config.js";
import type { AgentCard } from "../types.js";

export type PeerSource = "static" | "mdns";
export type PeerHealth = "unknown" | "healthy" | "unhealthy" | "expired";

export interface PeerRecord {
  id: string;
  name?: string;
  url: string;
  source: PeerSource;
  scopes: Scope[];
  token?: string;
  health: PeerHealth;
  firstSeenAt: string;
  lastSeenAt: string;
  lastCheckedAt?: string;
  card?: AgentCard;
  error?: string;
}

export interface DiscoveredPeer {
  id: string;
  name?: string;
  url: string;
  source: PeerSource;
}

export class PeerRegistry {
  private readonly peers = new Map<string, PeerRecord>();

  constructor(config?: ResolvedConfig) {
    if (config) {
      for (const peer of config.peers) {
        this.upsert({
          id: peer.id,
          name: peer.name,
          url: peer.url,
          source: "static"
        });
        const record = this.peers.get(peer.id);
        if (record) {
          record.scopes = peer.scopes;
          record.token = peer.token;
        }
      }
    }
  }

  upsert(peer: DiscoveredPeer): PeerRecord {
    const now = new Date().toISOString();
    const existing = this.peers.get(peer.id);
    if (existing) {
      existing.name = peer.name ?? existing.name;
      existing.url = peer.url;
      existing.source = existing.source === "static" ? "static" : peer.source;
      existing.lastSeenAt = now;
      if (existing.health === "expired") existing.health = "unknown";
      return existing;
    }

    const record: PeerRecord = {
      id: peer.id,
      name: peer.name,
      url: peer.url,
      source: peer.source,
      scopes: [],
      health: "unknown",
      firstSeenAt: now,
      lastSeenAt: now
    };
    this.peers.set(peer.id, record);
    return record;
  }

  list(): PeerRecord[] {
    return [...this.peers.values()].sort((left, right) => left.id.localeCompare(right.id));
  }

  get(id: string): PeerRecord | undefined {
    return this.peers.get(id);
  }

  markExpired(ttlMs: number, nowMs = Date.now()): void {
    for (const peer of this.peers.values()) {
      if (peer.source === "static") continue;
      if (nowMs - Date.parse(peer.lastSeenAt) > ttlMs) {
        peer.health = "expired";
      }
    }
  }

  async refresh(fetchImpl: typeof fetch = fetch): Promise<void> {
    await Promise.all(this.list().map((peer) => this.refreshPeer(peer.id, fetchImpl)));
  }

  async refreshPeer(id: string, fetchImpl: typeof fetch = fetch): Promise<PeerRecord | undefined> {
    const peer = this.peers.get(id);
    if (!peer) return undefined;

    const headers: Record<string, string> = {};
    if (peer.token) headers.authorization = `Bearer ${peer.token}`;
    peer.lastCheckedAt = new Date().toISOString();

    try {
      const response = await fetchImpl(`${peer.url.replace(/\/+$/, "")}/.well-known/agent-card.json`, { headers });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      peer.card = (await response.json()) as AgentCard;
      peer.name = peer.card.name ?? peer.name;
      peer.health = "healthy";
      delete peer.error;
    } catch (error) {
      peer.health = "unhealthy";
      peer.error = error instanceof Error ? error.message : String(error);
    }

    return peer;
  }
}
