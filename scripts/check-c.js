import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./tree-sitter.js";

const [mode, ...rest] = process.argv.slice(2);
if (rest.length || !["--test", "--sanitize"].includes(mode)) {
  throw new Error("Usage: node scripts/check-c.js --test | --sanitize");
}
const sanitizer =
  mode === "--sanitize"
    ? [
        "-O1",
        "-g",
        "-fsanitize=address,undefined",
        "-fno-omit-frame-pointer",
        "-fno-sanitize-recover=all",
      ]
    : [];
const compiler =
  process.env.CC ??
  (process.platform === "darwin" ? "/opt/homebrew/opt/llvm/bin/clang" : "cc");
const options = { cwd: root, timeout: 60_000 };
using directory = mkdtempDisposableSync(join(tmpdir(), "query-scanner-"));
const binary = join(
  directory.path,
  process.platform === "win32" ? "scanner.exe" : "scanner",
);
for (const standard of ["c99", "c17"]) {
  execFileSync(
    compiler,
    [
      `-std=${standard}`,
      "-Wall",
      "-Wextra",
      "-Werror",
      "-pedantic",
      ...sanitizer,
      "test/scanner.test.c",
      "-o",
      binary,
    ],
    { ...options, stdio: "inherit" },
  );
  execFileSync(binary, [], { ...options, stdio: "inherit" });
}
