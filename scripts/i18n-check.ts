#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;

function hasCorruptedText(value: unknown): boolean {
  if (typeof value === "string") {
    const questionMarks = value.match(/\?/g)?.length ?? 0;
    if (questionMarks < 2) return false;
    const letters = value.match(/\p{L}/gu)?.length ?? 0;
    return questionMarks > letters;
  }
  if (Array.isArray(value)) return value.some(hasCorruptedText);
  if (value !== null && typeof value === "object") {
    return Object.values(value).some(hasCorruptedText);
  }
  return false;
}

function checkCatalogText(app: string) {
  const directory = NodePath.join(root, app, "src/i18n/translations");
  if (!NodeFS.existsSync(directory)) return;
  const corrupted: string[] = [];
  for (const fileName of NodeFS.readdirSync(directory).filter((name) => name.endsWith(".json"))) {
    const catalog = JSON.parse(
      NodeFS.readFileSync(NodePath.join(directory, fileName), "utf8"),
    ) as Record<string, unknown> | null;
    if (catalog === null || typeof catalog !== "object" || Array.isArray(catalog)) continue;
    for (const [key, value] of Object.entries(catalog)) {
      if (hasCorruptedText(value)) corrupted.push(`${fileName}:${key}`);
    }
  }
  if (corrupted.length === 0) return;
  failed = true;
  console.error(
    `${app}: ${corrupted.length} translation value(s) contain literal question marks replacing text: ${corrupted.slice(0, 8).join(", ")}`,
  );
}

for (const app of APPS) {
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd: NodePath.join(root, app), encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    console.error(`${app}: catalogs are out of date\n${gt.stdout}${gt.stderr}`);
  }
  checkCatalogText(app);
}

if (failed) {
  console.error(
    "\nRun `vp run i18n:generate` in the app, then translate any new keys in every locale catalog.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
