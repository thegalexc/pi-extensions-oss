import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

test("project files compose with Pi and later prompt sections on each turn", async t => {
  const { default: register } = await import(new URL("../extensions/project-context/index.ts", import.meta.url).href);
  const cwd = mkdtempSync(join(tmpdir(), "pi-project-context-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi/context.yaml"), "files:\n  - AGENTS.md\n  - guide.md\n  - ./guide.md\n");
  writeFileSync(join(cwd, "AGENTS.md"), "native");
  writeFileSync(join(cwd, "guide.md"), "extra");
  const handlers: Record<string, (event: unknown, ctx: { cwd: string }) => any> = {};
  register({ on(name: string, fn: typeof handlers[string]) { handlers[name] = fn; } } as unknown as ExtensionAPI);
  await handlers.session_start({}, { cwd });
  for (const model of ["first", "second"]) {
    const options = {
      contextFiles: [{ path: join(cwd, "AGENTS.md"), content: "native" }],
      sections: { model },
    };
    const response = await handlers.before_agent_start({ systemPrompt: "earlier", systemPromptOptions: options }, { cwd });
    assert.equal(response, undefined, "a forced string would freeze later sections");
    assert.deepEqual(options.contextFiles.map(f => f.content), ["native", "extra"]);
    assert.deepEqual(options.sections, { model });
  }
  const forced = await handlers.before_agent_start({
    systemPrompt: "custom", systemPromptOptions: { forceSystemPrompt: "custom", contextFiles: [] },
  }, { cwd });
  assert.match(forced.systemPrompt, /^custom[\s\S]*native[\s\S]*extra/);
  assert.equal(forced.systemPrompt.match(/extra/g)?.length, 1);
});
