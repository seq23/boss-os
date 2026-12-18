import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";

it("installs and checks Ubuntu's ffmpeg even when an unrelated runner feed is broken", () => {
  const ci = parse(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")) as {
    jobs: Record<string, { steps?: { name?: string; run?: string }[] }>;
  };
  const installers = Object.values(ci.jobs).flatMap(({ steps }) => steps ?? []).filter(({ name }) => name === "ffmpeg");
  expect(installers).toHaveLength(1);
  const script = installers[0]?.run;
  if (!script) throw new Error("CI has no ffmpeg installation script");

  const dir = mkdtempSync(join(tmpdir(), "ci-ffmpeg-"));
  try {
    for (const program of ["mkdir", "chmod"]) symlinkSync(`/bin/${program}`, join(dir, program));
    writeFileSync(join(dir, "sudo"), `#!/bin/bash
if [[ "$1" == chown ]]; then exit 0; fi
ubuntu=0
no_other_feeds=0
operation=
for arg in "$@"; do
  case "$arg" in
    Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources) ubuntu=1 ;;
    Dir::Etc::sourceparts=-) no_other_feeds=1 ;;
    update|install) operation="$arg" ;;
  esac
done
if [[ "$ubuntu:$no_other_feeds" != "1:1" ]]; then
  echo "Microsoft runner feed returned 403" >&2
  exit 100
fi
echo "apt $operation"
if [[ "$operation" == install ]]; then
  for program in ffmpeg ffprobe; do
    printf '#!/bin/bash\\necho "%s works"\\n' "$program" > "$MOCK_BIN/$program"
    chmod +x "$MOCK_BIN/$program"
  done
fi
`, { mode: 0o755 });
    const run = spawnSync("/bin/bash", ["-e", "-c", script], {
      encoding: "utf8",
      timeout: 5_000,
      env: { PATH: dir, HOME: dir, USER: "runner", MOCK_BIN: dir },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("apt update");
    expect(run.stdout).toContain("apt install");
    expect(run.stdout).toContain("ffmpeg works");
    expect(run.stdout).toContain("ffprobe works");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
