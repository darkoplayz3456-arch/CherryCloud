// Fleet store. Source of truth = data/fleet.json (committed, exactly 100 records).
// Live overrides (real IPs, locations, metrics, creds) come ONLY from host agents via
// /api/agent (Bearer AGENT_TOKEN) and are persisted in DATA_DIR/live-state.json.
// On Vercel the FS is ephemeral per instance — DEPLOY.md documents this honestly:
// state survives while instances are warm, and is rebuilt from the next agent heartbeat.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { FleetServer, AgentRegistration, AgentCommand, FleetViewRow } from "./types";

const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), "data");
const FLEET_FILE = join(DATA_DIR, "fleet.json");
const STATE_FILE = join(join(DATA_DIR, ".."), "data", "live-state.json");

interface AgentState {
  agentId: string;
  lastSeen: string;
  registeredServers: Record<string, AgentRegistration>;
}

interface LiveState {
  agents: Record<string, AgentState>;
  commands: AgentCommand[];
  demoRegisteredAt?: string;
}

let cache: { fleet: FleetServer[]; loadedAt: number } | null = null;
let liveCache: LiveState | null = null;

function ensureDir(p: string) {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

export function loadFleet(): FleetServer[] {
  if (cache && Date.now() - cache.loadedAt < 15_000) return cache.fleet;
  if (!existsSync(FLEET_FILE)) throw new Error("fleet.json missing — run: node scripts/generate-fleet.mjs");
  const raw = JSON.parse(readFileSync(FLEET_FILE, "utf8"));
  const fleet: FleetServer[] = raw.servers;
  cache = { fleet, loadedAt: Date.now() };
  return fleet;
}

function loadLive(): LiveState {
  if (liveCache) return liveCache;
  let parsed: LiveState = { agents: {}, commands: [] };
  try {
    parsed = JSON.parse(readFileSync(STATE_FILE, "utf8")) as LiveState;
  } catch {
    parsed = { agents: {}, commands: [] };
  }
  liveCache = parsed;
  return liveCache;
}

function saveLive(st: LiveState) {
  liveCache = st;
  ensureDir(join(STATE_FILE, ".."));
  const tmp = STATE_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(st, null, 2));
  try { renameSync(tmp, STATE_FILE); } catch { writeFileSync(STATE_FILE, JSON.stringify(st, null, 2)); }
}

export function getLive(): LiveState {
  return loadLive();
}

export function agentSeen(agentId: string) {
  const st = loadLive();
  if (!st.agents[agentId]) st.agents[agentId] = { agentId, lastSeen: "", registeredServers: {} };
  st.agents[agentId].lastSeen = new Date().toISOString();
  saveLive(st);
}

export function applyRegistration(agentId: string, reg: AgentRegistration): FleetServer | null {
  const fleet = loadFleet();
  const s = fleet.find((x) => x.id === reg.serverId);
  if (!s) return null;
  const st = loadLive();
  if (!st.agents[agentId]) st.agents[agentId] = { agentId, lastSeen: "", registeredServers: {} };
  st.agents[agentId].registeredServers[reg.serverId] = reg;
  st.agents[agentId].lastSeen = new Date().toISOString();
  saveLive(st);
  return s;
}

// Merge fleet + live overrides into the client-safe view.
// NOTE: creds (root password) are stripped here; they are served only by
// /api/servers/[id]/creds after auth. Client-safe = everything else.
export function fleetView(includeCreds: boolean): FleetViewRow[] {
  const fleet = loadFleet();
  const st = loadLive();
  const regMap: Record<string, { reg: AgentRegistration; agentId: string }> = {};
  for (const [agentId, a] of Object.entries(st.agents)) {
    for (const [sid, reg] of Object.entries(a.registeredServers)) regMap[sid] = { reg, agentId };
  }
  return fleet.map((s): FleetViewRow => {
    const hit = regMap[s.id];
    if (!hit) return { ...s, creds: undefined };
    const reg = hit.reg;
    return {
      ...s,
      status: reg.status,
      node: hit.agentId,
      location: reg.location,
      ipv4: reg.ipv4,
      ipv6: reg.ipv6,
      ipKind: reg.ipKind,
      sshPort: reg.sshPort,
      bot: reg.bot ?? s.bot,
      metrics: reg.metrics,
      provisionedAt: reg.metrics?.sampledAt ?? s.provisionedAt,
      creds: includeCreds ? reg.creds ?? undefined : undefined,
      _rootPassword: includeCreds ? reg.rootPassword : undefined,
    };
  });
}

export function findServer(idOrToken: string): FleetServer | null {
  const fleet = loadFleet();
  return fleet.find((s) => s.id === idOrToken || s.accessToken === idOrToken) ?? null;
}

export function pushCommand(cmd: AgentCommand) {
  const st = loadLive();
  st.commands.push(cmd);
  saveLive(st);
}

export function pendingCommands(agentId: string, serverIds?: string[]): AgentCommand[] {
  const st = loadLive();
  return st.commands.filter((c) => c.state === "pending" && (!serverIds || serverIds.includes(c.serverId)));
}

export function completeCommand(id: string, state: "done" | "failed", result: string) {
  const st = loadLive();
  const c = st.commands.find((x) => x.id === id);
  if (c) {
    c.state = state;
    c.result = result;
    saveLive(st);
  }
}
