import { createHash } from "node:crypto";
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const scope = args.find((arg) => !arg.startsWith("--")) ?? "all";
if (!new Set(["all", "app", "worker"]).has(scope)
    || args.some((arg) => !["all", "app", "worker", "--release", "--dev", "--force"].includes(arg))
    || (args.includes("--release") && args.includes("--dev"))) {
  throw new Error("Usage: node scripts/build.mjs [all|app|worker] [--dev|--release] [--force]");
}
const release = args.includes("--release")
  || (!args.includes("--dev") && ["deploy", "versions upload"].includes(process.env.WRANGLER_COMMAND));
const profile = release ? "release" : "dev";
const env = {
  ...process.env,
  PATH: `${join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin")}${delimiter}${process.env.PATH ?? ""}`,
};

function fingerprint(paths) {
  const hash = createHash("sha256");
  function visit(path) {
    hash.update(relative(root, path)).update("\0");
    if (!existsSync(path)) {
      hash.update("missing\0");
    } else if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (name !== ".DS_Store") visit(join(path, name));
      }
    } else {
      hash.update(readFileSync(path)).update("\0");
    }
  }
  for (const path of paths) visit(path);
  return hash.digest("hex");
}

function run(command, commandArgs, commandEnv = env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, commandArgs, { cwd: root, env: commandEnv, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolveRun();
      else reject(new Error(`${command} failed (${signal ?? code})`));
    });
  });
}

const target = join(root, "target");
mkdirSync(target, { recursive: true });
const lockPath = join(target, ".duneglint-build.lock");
let lock;
while (lock === undefined) {
  try {
    lock = openSync(lockPath, "wx");
    writeFileSync(lock, String(process.pid));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    try {
      const pid = Number(readFileSync(lockPath, "utf8"));
      if (pid > 0) {
        try { process.kill(pid, 0); }
        catch (error) {
          if (error.code === "ESRCH") unlinkSync(lockPath);
          else throw error;
        }
      } else if (Date.now() - statSync(lockPath).mtimeMs > 30_000) {
        unlinkSync(lockPath);
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await setTimeout(100);
  }
}
process.once("exit", () => {
  closeSync(lock);
  if (existsSync(lockPath) && readFileSync(lockPath, "utf8") === String(process.pid)) {
    unlinkSync(lockPath);
  }
});

const metadataResult = spawnSync("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1"], {
  cwd: root, env, encoding: "utf8",
});
if (metadataResult.error) throw metadataResult.error;
if (metadataResult.status !== 0) throw new Error(metadataResult.stderr);
const metadata = JSON.parse(metadataResult.stdout);
const project = metadata.metadata.leptos[0];
function packageFor(name) {
  const pkg = metadata.packages.find((pkg) => pkg.name === name);
  if (!pkg) throw new Error(`Workspace package '${name}' not found; check workspace.metadata.leptos`);
  return pkg;
}
const appPackage = packageFor(project["lib-package"]);
const app = dirname(appPackage.manifest_path);
const worker = dirname(packageFor(project["bin-package"]).manifest_path);
const api = appPackage.dependencies.find((dep) => (dep.rename ?? dep.name) === "api")?.path;
if (!api) throw new Error("The app package must declare its local 'api' dependency");
const site = resolve(root, project["site-root"]);
const pkg = join(site, project["site-pkg-dir"]);
const outputName = project["output-name"];
const workerOutput = join(worker, "build");
const common = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "scripts/build.mjs"].map((path) => join(root, path));
const appSource = [join(app, "Cargo.toml"), join(app, "src")];
const statePath = join(target, ".duneglint-build.json");
let state = {};
if (existsSync(statePath)) {
  try { state = JSON.parse(readFileSync(statePath, "utf8")); }
  catch { /* An invalid cache is rebuilt. */ }
}

async function build(name, inputs, output, required, compile) {
  const signature = createHash("sha256").update(JSON.stringify({
    profile,
    rustflags: env.RUSTFLAGS,
    encodedRustflags: env.CARGO_ENCODED_RUSTFLAGS,
    inputs: fingerprint(inputs),
  })).digest("hex");
  if (!args.includes("--force") && required.every(existsSync) && state[name]?.signature === signature
      && state[name]?.output === fingerprint([output])) {
    console.log(`[build] ${name}: unchanged (${profile}), skipped`);
    return;
  }
  console.log(`[build] ${name}: building (${profile})`);
  await compile();
  if (!required.every(existsSync)) throw new Error(`${name} did not produce its expected artifacts`);
  state[name] = { signature, output: fingerprint([output]) };
  const temporary = `${statePath}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temporary, statePath);
}

if (scope !== "worker") {
  await build("app", [
    ...common, ...appSource,
    dirname(resolve(root, project["style-file"])), resolve(root, project["assets-dir"]),
  ], site, [join(pkg, `${outputName}.js`), join(pkg, `${outputName}.wasm`), join(pkg, `${outputName}.css`)], async () => {
    await run("cargo", ["leptos", "build", "--project", project.name,
      "--frontend-only", "--cargo-locked", ...(release ? ["--release"] : [])]);
  });
}
if (scope !== "app") {
  await build("worker", [
    ...common, ...appSource,
    join(api, "Cargo.toml"), join(api, "src"),
    join(worker, "Cargo.toml"), join(worker, "src"),
  ], workerOutput, [join(workerOutput, "index.js"), join(workerOutput, "index_bg.wasm")], async () => {
    const workerEnv = { ...env, LEPTOS_OUTPUT_NAME: outputName };
    // Match cargo-leptos' component erasure setting for both render targets.
    if (!project["disable-erase-components"] && (!release || project["always-erase-components"])) {
      if (workerEnv.CARGO_ENCODED_RUSTFLAGS) {
        workerEnv.CARGO_ENCODED_RUSTFLAGS += "\x1f--cfg\x1ferase_components";
      } else {
        workerEnv.RUSTFLAGS = `${workerEnv.RUSTFLAGS ?? ""} --cfg erase_components`.trim();
      }
    }
    await run("worker-build", [relative(root, worker),
      ...(release ? ["--release"] : ["--dev", "--no-opt"]),
      "--no-default-features", "--locked"], workerEnv);
  });
}
