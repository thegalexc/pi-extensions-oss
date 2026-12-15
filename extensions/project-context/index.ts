// project-context -- Read project files at session start, inject into system prompt.
//
// Pi equivalent of Claude's CLAUDE.md auto-loading + session-start hook.
//
// Default files (always checked, skipped if missing):
//   AGENTS.md, .pi/AGENTS.md, CLAUDE.md, Justfile, README.md
//
// Per-project overrides via .pi/context.yaml:
//   files:           # replaces the default list entirely
//     - AGENTS.md
//     - docs/ARCHITECTURE.md
//   extra_files:     # appended to defaults (use when defaults are fine + you want more)
//     - docs/ARCHITECTURE.md
//     - docs/API.md
//   exclude_files:   # removed from defaults (e.g. skip a huge Justfile)
//     - Justfile
//
// If .pi/context.yaml is absent, the default list is used unchanged.
// No dependencies -- uses only Node built-ins.

import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Order matters: AGENTS.md first (Pi-native conventions), then CLAUDE.md (bridge),
// then Justfile (commands), then README (overview).
const DEFAULT_CONTEXT_FILES = [
  "AGENTS.md",
  ".pi/AGENTS.md",
  "CLAUDE.md",
  "Justfile",
  "README.md",
];

// Minimal YAML parser for the simple structure we need.
// Handles: top-level keys mapping to arrays of strings.
// Does NOT handle nested objects, multi-line strings, anchors, etc.
function parseSimpleYaml(
  text: string,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  let currentKey: string | null = null;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trimEnd();
    // Skip comments and blank lines
    if (!line || line.trimStart().startsWith("#")) continue;

    // Top-level key (no leading whitespace, ends with colon)
    const keyMatch = line.match(/^(\w[\w_]*):\s*$/);
    if (keyMatch) {
      currentKey = keyMatch[1];
      result[currentKey] = [];
      continue;
    }

    // List item under current key
    if (currentKey) {
      const itemMatch = line.match(/^\s+-\s+(.+)$/);
      if (itemMatch) {
        result[currentKey].push(itemMatch[1].trim());
      }
    }
  }
  return result;
}

function resolveFileList(cwd: string): string[] {
  const configPath = path.join(cwd, ".pi", "context.yaml");

  if (!fs.existsSync(configPath)) {
    return [...DEFAULT_CONTEXT_FILES];
  }

  const raw = fs.readFileSync(configPath, "utf-8");
  const config = parseSimpleYaml(raw);

  // "files" replaces defaults entirely
  if (config.files && config.files.length > 0) {
    return config.files;
  }

  // Start with defaults, apply exclude then extra
  let files = [...DEFAULT_CONTEXT_FILES];

  if (config.exclude_files) {
    const excludeSet = new Set(config.exclude_files);
    files = files.filter((f) => !excludeSet.has(f));
  }

  if (config.extra_files) {
    for (const f of config.extra_files) {
      if (!files.includes(f)) {
        files.push(f);
      }
    }
  }

  return files;
}

export default function (pi: ExtensionAPI) {
  let files: Array<{ path: string; content: string }> = [];

  pi.on("session_start", (_event, ctx) => {
    files = [];
    const seen = new Set<string>();
    for (const file of resolveFileList(ctx.cwd)) {
      const resolved = path.resolve(path.join(ctx.cwd, file));
      if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
      seen.add(resolved);
      files.push({ path: resolved, content: fs.readFileSync(resolved, "utf8") });
    }
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (!files.length) return;
    // A string replacement freezes the prompt before later handlers can add
    // sections. Let Pi render these files alongside its own on every turn.
    const options = event.systemPromptOptions;
    if (options?.contextFiles && options.forceSystemPrompt === undefined) {
      const loaded = new Set(options.contextFiles.map(file => path.resolve(ctx.cwd, file.path)));
      for (const file of files) {
        if (!loaded.has(file.path)) options.contextFiles.push({ ...file });
      }
      return;
    }

    // Older Pi, or an explicit replacement from an earlier extension.
    const extra = files.map(file => `## ${path.relative(ctx.cwd, file.path)}\n\n${file.content}`);
    return { systemPrompt: [event.systemPrompt, "# Project Context", ...extra].join("\n\n") };
  });
}
