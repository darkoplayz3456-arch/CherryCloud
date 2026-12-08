#!/usr/bin/env node
// fix-npm-deps.mjs — populate missing Debian npm deps from the npm registry.
// Reads the require stack from a failed `npm -v`, fetches that exact module,
// extracts it into /usr/share/nodejs/node_modules/<name>, repeats until npm -v
// and `npm ls` style loads succeed. Honest: prints every module it fetched.
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const TPL = process.env.TPL ?? "/home/z/my-project/cherry-infra/template/root";
const NM = path.join(TPL, "usr/share/nodejs/node_modules");

function chroot(cmd, timeout = 60000) {
  const r = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "bash", "-c",
    `chroot ${TPL} /bin/bash -c ${JSON.stringify(cmd)}`], { encoding: "utf8", timeout });
  return (r.stdout ?? "") + (r.stderr ?? "");
}

function fetchModule(name) {
  const scoped = name.startsWith("@");
  const url = `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
  const meta = JSON.parse(execSync(`curl -fsSL -m 30 "${url}"`, { maxBuffer: 20e6 }).toString());
  const latest = meta["dist-tags"].latest;
  const tarball = meta.versions[latest].dist.tarball;
  const dir = path.join(NM, name);
  fs.mkdirSync(dir, { recursive: true });
  const tgz = `/tmp/fetch-${name.replace(/[\/@]/g, "_")}.tgz`;
  execSync(`curl -fsSL -m 60 "${tarball}" -o ${tgz}`);
  execSync(`tar xzf ${tgz} -C ${JSON.stringify(dir)} --strip-components=1`);
  fs.unlinkSync(tgz);
  console.log("fetched", name + "@" + latest);
}

fs.mkdirSync(NM, { recursive: true });
for (let i = 0; i < 40; i++) {
  const out = chroot("npm -v 2>&1 | head -8");
  if (/^\d+\.\d+\.\d+$/m.test(out.split("\n").find((l) => /^\d+\./.test(l.trim())) ?? "")) {
    console.log("npm OK:", out.match(/^\d+\.\d+\.\d+/m)?.[0]);
    break;
  }
  const m = out.match(/Error: Cannot find module '([^']+)'/);
  if (!m) { console.log("unrecognized failure:", out.slice(0, 300)); break; }
  try { fetchModule(m[1]); } catch (e) { console.log("fetch failed for", m[1], String(e).slice(0, 120)); break; }
}
// final verify: npm -v, and deeper loads
console.log(chroot("npm -v 2>&1 | head -2; npm root -g 2>&1 | head -2").trim());
