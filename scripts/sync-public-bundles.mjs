import fs from "node:fs";
import path from "node:path";

const checkOnly = process.argv.includes("--check");
const appsRoot = path.resolve(process.cwd(), "public/apps");

const historyPath = path.join(appsRoot, "bundle-history.json");

function fnv1aHex(input, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// Must match `computeFilesHash` in src/apps/app-registry.ts (checked by public-bundles.test.ts).
function computeFilesHash(files) {
  const payload = JSON.stringify(
    Object.entries(files)
      .filter(([rel]) => rel !== "manifest.json")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([rel, body]) => [rel, normalizeEol(body)]),
  );
  return fnv1aHex(payload, 0x811c9dc5) + fnv1aHex(payload, 0x9e3779b9);
}

function normalizeEol(text) {
  return String(text).replace(/\r\n/g, "\n");
}

/** Every source file that belongs in the bundle; the manifest and the bundle itself are stored separately. */
function listSourceFiles(appDir) {
  return fs
    .readdirSync(appDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(appDir, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter((rel) => rel !== "manifest.json" && !rel.endsWith(".webos-project.json"))
    .sort();
}

function run() {
  if (!fs.existsSync(appsRoot)) {
    console.log("public/apps does not exist; nothing to sync.");
    return;
  }

  let totalBundles = 0;
  let totalDrifted = 0;
  // Released hashes per app: how an installed copy is recognised as unedited.
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, "utf8")) : {};
  const unrecorded = [];

  for (const entry of fs.readdirSync(appsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const appDir = path.join(appsRoot, entry.name);
    const bundles = fs.readdirSync(appDir).filter((name) => name.endsWith(".webos-project.json"));

    for (const bundleName of bundles) {
      totalBundles += 1;
      const bundlePath = path.join(appDir, bundleName);
      const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
      const drifted = [];
      let changed = false;

      // Sync manifest.json if present on disk
      const manifestPath = path.join(appDir, "manifest.json");
      if (fs.existsSync(manifestPath)) {
        const diskManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (JSON.stringify(bundle.manifest) !== JSON.stringify(diskManifest)) {
          drifted.push("manifest.json");
          bundle.manifest = diskManifest;
          changed = true;
        }
      }

      // Sync files already in the bundle and add new ones found on disk
      const files = bundle.files && typeof bundle.files === "object" ? bundle.files : {};
      for (const relPath of new Set([...Object.keys(files), ...listSourceFiles(appDir)])) {
        const diskPath = path.join(appDir, relPath);
        if (!fs.existsSync(diskPath)) {
          drifted.push(`${relPath} (missing on disk)`);
          continue;
        }
        const diskText = normalizeEol(fs.readFileSync(diskPath, "utf8"));
        const bundleText = relPath in files ? normalizeEol(files[relPath]) : null;
        if (diskText !== bundleText) {
          drifted.push(relPath);
          files[relPath] = diskText;
          changed = true;
        }
      }

      if (drifted.length > 0) {
        totalDrifted += 1;
        const label = `public/apps/${entry.name}/${bundleName}`;
        if (checkOnly) {
          console.error(`[out-of-sync] ${label}: ${drifted.join(", ")}`);
        } else if (changed) {
          bundle.files = files;
          fs.writeFileSync(bundlePath, JSON.stringify(bundle, null, 2) + "\n", "utf8");
          console.log(`[synced] ${label}: ${drifted.join(", ")}`);
        } else {
          console.error(`[warning] ${label}: ${drifted.join(", ")}`);
        }
      }

      const hash = computeFilesHash(files);
      if (!history[entry.name]?.includes(hash)) {
        unrecorded.push(entry.name);
        history[entry.name] = [...(history[entry.name] ?? []), hash];
      }
    }
  }

  if (unrecorded.length > 0) {
    if (checkOnly) {
      console.error(`[out-of-sync] public/apps/bundle-history.json: ${unrecorded.join(", ")}`);
    } else {
      fs.writeFileSync(historyPath, JSON.stringify(history, null, 2) + "\n", "utf8");
      console.log(`[recorded] public/apps/bundle-history.json: ${unrecorded.join(", ")}`);
    }
  }

  if (checkOnly && totalDrifted + unrecorded.length > 0) {
    console.error("Run `npm run sync:bundles` to update outdated *.webos-project.json bundles.");
    process.exit(1);
  }
  console.log(
    checkOnly
      ? `Checked ${totalBundles} public app bundle(s): all in sync.`
      : `Synced ${totalDrifted}/${totalBundles} public app bundle(s).`,
  );
}

run();
