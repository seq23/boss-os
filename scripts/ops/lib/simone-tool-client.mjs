import { connect } from "node:net";

/** helper.mjs HELPER_TIMEOUT_MS (40 min) plus room; kept as a number so this sandboxed client imports nothing else. */
export const HELPER_CLIENT_TIMEOUT_MS = 40 * 60_000 + 90_000;
import { fileURLToPath, pathToFileURL } from "node:url";

export function callSimoneTool(socket, tool, task) {
  return new Promise((resolve, reject) => {
    const client = connect(socket, () => client.end(JSON.stringify({ tool, task })));
    let response = "";
    client.setEncoding("utf8");
    // The full-powered helper (helper.mjs) works up to 40 minutes; every other tool answers inside two.
    client.setTimeout(tool === "helper" ? HELPER_CLIENT_TIMEOUT_MS : 120_000, () => client.destroy(new Error("Timed out")));
    client.on("error", reject);
    client.on("data", (chunk) => { response += chunk; });
    client.on("end", () => {
      try { resolve(JSON.parse(response)); } catch (error) { reject(error); }
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [tool, task] = process.argv.slice(2);
  if (!tool) process.exit(2);
  try {
    const result = await callSimoneTool(fileURLToPath(new URL("./tools.sock", import.meta.url)), tool, task);
    console.log(JSON.stringify(result));
  } catch {
    console.error("Simone's tools are unavailable");
    process.exitCode = 1;
  }
}
