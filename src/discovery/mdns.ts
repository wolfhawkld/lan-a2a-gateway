import dgram, { type Socket } from "node:dgram";
import type { ResolvedConfig } from "../config.js";
import type { DiscoveredPeer, PeerRegistry } from "./registry.js";

export interface DiscoveryBeacon {
  service: string;
  id: string;
  name: string;
  url: string;
  at: string;
}

export interface MdnsDiscoveryOptions {
  config: ResolvedConfig;
  registry: PeerRegistry;
  socket?: Socket;
}

export class MdnsDiscoveryService {
  private readonly config: ResolvedConfig;
  private readonly registry: PeerRegistry;
  private readonly socket: Socket;
  private announceTimer?: NodeJS.Timeout;

  constructor(options: MdnsDiscoveryOptions) {
    this.config = options.config;
    this.registry = options.registry;
    this.socket = options.socket ?? dgram.createSocket({ type: "udp4", reuseAddr: true });
  }

  start(): void {
    const discovery = this.config.discovery;
    this.socket.on("message", (message) => {
      const peer = decodeBeacon(message, discovery.serviceName);
      if (!peer || peer.id === this.config.self.id) return;
      this.registry.upsert(peer);
    });

    this.socket.bind(discovery.port, () => {
      this.socket.addMembership(discovery.multicastAddress);
      this.announce();
      this.announceTimer = setInterval(() => this.announce(), discovery.announceIntervalMs);
      this.announceTimer.unref();
    });
  }

  stop(): void {
    if (this.announceTimer) clearInterval(this.announceTimer);
    this.socket.close();
  }

  announce(): void {
    const payload = encodeBeacon({
      service: this.config.discovery.serviceName,
      id: this.config.self.id,
      name: this.config.self.name,
      url: this.config.self.publicUrl,
      at: new Date().toISOString()
    });
    this.socket.send(payload, this.config.discovery.port, this.config.discovery.multicastAddress);
  }
}

export function encodeBeacon(beacon: DiscoveryBeacon): Buffer {
  return Buffer.from(JSON.stringify({ kind: "lan-a2a.mdns", ...beacon }), "utf8");
}

export function decodeBeacon(message: Buffer, serviceName: string): DiscoveredPeer | null {
  try {
    const data = JSON.parse(message.toString("utf8")) as Partial<DiscoveryBeacon> & { kind?: string };
    if (data.kind !== "lan-a2a.mdns") return null;
    if (data.service !== serviceName) return null;
    if (!data.id || !data.url) return null;
    return {
      id: data.id,
      name: data.name,
      url: data.url,
      source: "mdns"
    };
  } catch {
    return null;
  }
}
