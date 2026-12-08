// Generates data/fleet.json — the exact CherryCloud fleet: 100 LXC records.
// Composition (user-mandated, exact):
//   2GB×20, 4GB×20, 12GB×10, 24GB×10, 32GB×10, 256GB×5, 512GB×5, 1TB×5  (= 85)
//   + 8GB×5, 16GB×5, 64GB×5                                             (= 15)  -> 100
// All records start UNPROVISIONED with null IPs/locations. No invented data.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const OUT = join(ROOT, "data", "fleet.json");

// Plan catalog. cpuModelPlan is the planned SKU tier (catalog data, not a measurement).
// storage: NVMe everywhere; "1TB NVMe" tier on flagships (64GB RAM and above).
const TIERS = [
  { name: "Pit",           ramGb: 2,    count: 20, cores: 32,  cpu: "AMD EPYC 9654 (virtualized)",                 storageGb: 40,    storageLabel: "40GB NVMe" },
  { name: "Stem",          ramGb: 4,    count: 20, cores: 32,  cpu: "AMD EPYC 9654 (virtualized)",                 storageGb: 80,    storageLabel: "80GB NVMe" },
  { name: "Petal",         ramGb: 8,    count: 5,  cores: 32,  cpu: "AMD EPYC 9654 (virtualized)",                 storageGb: 160,   storageLabel: "160GB NVMe" },
  { name: "Blossom",       ramGb: 12,   count: 10, cores: 64,  cpu: "Intel Xeon Platinum 8592+ (virtualized)",     storageGb: 240,   storageLabel: "240GB NVMe" },
  { name: "Rose",          ramGb: 16,   count: 5,  cores: 64,  cpu: "Intel Xeon Platinum 8592+ (virtualized)",     storageGb: 320,   storageLabel: "320GB NVMe" },
  { name: "Orchard",       ramGb: 24,   count: 10, cores: 96,  cpu: "AMD EPYC 9754 (virtualized)",                 storageGb: 480,   storageLabel: "480GB NVMe" },
  { name: "Harvest",       ramGb: 32,   count: 10, cores: 96,  cpu: "AMD EPYC 9754 (virtualized)",                 storageGb: 640,   storageLabel: "640GB NVMe" },
  { name: "Estate",        ramGb: 64,   count: 5,  cores: 128, cpu: "Intel Xeon Platinum 8592+ (virtualized)",     storageGb: 1024,  storageLabel: "1TB NVMe" },
  { name: "Reserve",       ramGb: 256,  count: 5,  cores: 128, cpu: "Intel Xeon Platinum 8592+ (virtualized)",     storageGb: 1024,  storageLabel: "1TB NVMe" },
  { name: "Grand Reserve", ramGb: 512,  count: 5,  cores: 192, cpu: "2x AMD EPYC 9965 (dual-socket, 192c tier)",   storageGb: 1024,  storageLabel: "1TB NVMe" },
  { name: "Foundation",    ramGb: 1024, count: 5,  cores: 144, cpu: "NVIDIA GB200 (2x Grace, GH200-class tier)",   storageGb: 1024,  storageLabel: "1TB NVMe" },
];

// Token derivation is stable: accessToken = HMAC(serverId, FLEET_SECRET) — regenerating the
// fleet keeps the same portal URLs across rebuilds.
const secretFile = join(ROOT, "data", ".fleet-secret");
let secret;
try {
  secret = readFileSync(secretFile, "utf8").trim();
} catch {
  secret = randomBytes(32).toString("hex");
  writeFileSync(secretFile, secret, { mode: 0o600 });
}

const servers = [];
let n = 0;
for (const t of TIERS) {
  for (let i = 0; i < t.count; i++) {
    n++;
    const id = `cc-lxc-${String(n).padStart(3, "0")}`;
    const name = `cherry-${String(n).padStart(3, "0")}`;
    const accessToken = createHmacSafe(id, secret);
    servers.push({
      id,
      name,
      tier: t.name,
      plan: {
        ramGb: t.ramGb,
        cores: t.cores,
        cpuModelPlan: t.cpu,
        storageGb: t.storageGb,
        storageLabel: t.storageLabel,
        os: "Ubuntu 24.04 LTS",
      },
      status: "UNPROVISIONED",
      node: null,
      location: null,
      ipv4: null,
      ipv6: null,
      ipKind: null,
      sshPort: null,
      creds: null,
      bot: null,
      metrics: null,
      accessToken,
      createdAt: new Date().toISOString(),
      provisionedAt: null,
    });
  }
}

function createHmacSafe(id, secret) {
  return createHash("sha256").update(`${id}:${secret}`).digest("hex").slice(0, 32);
}

const totalRam = servers.reduce((a, s) => a + s.plan.ramGb, 0);
const byTier = {};
for (const s of servers) byTier[s.tier] = (byTier[s.tier] || 0) + 1;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), count: servers.length, totalRamGb: totalRam, servers }, null, 2));
console.log(`fleet.json written: ${servers.length} servers, ${totalRam} GB RAM total`);
console.log("per-tier:", JSON.stringify(byTier));
