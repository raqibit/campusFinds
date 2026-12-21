import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import test from "node:test";
import ts from "typescript";

// Test static dependencies without loading a module, starting a worker or reading .env.
function sources(folder: string) {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(name => /\.[cm]?[jt]sx?$/.test(name))
    .map(name => posix.join(folder, name.replaceAll("\\", "/")));
}

function imports(file: string) {
  return ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles.map(({ fileName }) => {
    if (fileName.startsWith("@/")) return fileName.slice(2);
    if (fileName.startsWith(".")) return posix.join(posix.dirname(file), fileName);
    return fileName;
  });
}

test("routers delegate database access and backend layers do not depend on the HTTP entry point", () => {
  for (const file of sources("server/src")) {
    for (const dependency of imports(file)) {
      if (file.startsWith("server/src/routes/")) {
        assert.doesNotMatch(dependency, /^(?:mongoose$|mongodb$|server\/src\/models\/)/, file);
      }
      if (/^server\/src\/(controllers|services|models)\//.test(file)) {
        assert.doesNotMatch(dependency, /^server\/src\/(?:routes\/|(?:app|index)(?:\.js)?$)/, file);
      }
    }
  }
});

test("shared web imports stay outside the API credential and database modules", () => {
  const queue = ["app", "lib", "components"].flatMap(sources);
  const visited = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    for (const dependency of imports(file)) {
      assert.doesNotMatch(dependency, /^(?:mongoose$|mongodb$|nodemailer$|@aws-sdk\/)/, file);
      if (!dependency.startsWith("server/src/")) continue;
      assert.match(dependency, /^server\/src\/config\//, file);
      assert.doesNotMatch(dependency, /\/(env|database)(?:\.[jt]s)?$/, file);
      queue.push(dependency.replace(/\.[jt]s$/, "") + ".ts");
    }
  }
});
