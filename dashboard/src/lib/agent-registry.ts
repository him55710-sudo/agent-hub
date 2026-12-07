import { agentId, type BusMessage, type BusReceipt, type BusSession } from "./agent-message-bus";

export type AgentHealth = { state: "ready" | "unconfigured" | "paused" | "unavailable" | "limited" | "unobserved"; detail?: string };
export type AdapterObservation = { delivery?: BusMessage["delivery"]; issue?: string; receipt?: BusReceipt };
export interface AgentAdapter {
  readonly id: string;
  readonly transport: "android" | "browser" | "api-telegram" | "native-desktop" | "api-mcp";
  healthCheck(): Promise<AgentHealth>;
  healthSnapshot?(): AgentHealth | undefined;
  getCapabilities(): { messages: boolean; files: boolean; usage: boolean };
  getUsage(): Promise<{ limited: boolean; remaining: number | null }>;
  validateMessage?(message: BusMessage, session: BusSession): string | undefined;
  submit(message: BusMessage, session: BusSession, progress?: (state: AdapterObservation) => void): Promise<AdapterObservation>;
  observe(message: BusMessage, session: BusSession): Promise<AdapterObservation>;
}
// Adding an adapter does not rename or erase the messages written by an older agent.
export class AgentRegistry {
  private adapters = new Map<string, AgentAdapter>();
  register(adapter: AgentAdapter) {
    if (!agentId(adapter.id) || this.adapters.has(adapter.id)) throw Error("이미 등록되었거나 올바르지 않은 에이전트입니다.");
    this.adapters.set(adapter.id,adapter); return this;
  }
  get(id: string) {
    const adapter = this.adapters.get(id);
    if (!adapter) throw Error("이 실행기에 등록되지 않은 실제 에이전트입니다.");
    return adapter;
  }
  has(id: string) { return this.adapters.has(id); }
  ids() { return [...this.adapters.keys()]; }
  async status() {
    return Promise.all([...this.adapters.values()].map(async adapter => {
      let health: AgentHealth;
      try { health = adapter.healthSnapshot?.() ?? await adapter.healthCheck(); }
      catch { health = {state:"unavailable",detail:"연결 상태를 확인하지 못했습니다."}; }
      return {id:adapter.id,transport:adapter.transport,health,capabilities:adapter.getCapabilities()};
    }));
  }
}
