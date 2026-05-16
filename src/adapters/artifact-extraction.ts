import type { A2AArtifact, A2APart } from "../types.js";

export interface ExtractArtifactsInput {
  taskId: string;
  stdout: string;
  stderr: string;
}

export function extractCliArtifacts(input: ExtractArtifactsInput): A2AArtifact[] {
  const text = [input.stdout, input.stderr].filter(Boolean).join("\n");
  const artifacts: A2AArtifact[] = [];

  const jsonPart = extractJsonPart(text);
  if (jsonPart) {
    artifacts.push({
      artifactId: `${input.taskId}:json-output`,
      name: "json-output",
      description: "Structured JSON detected in CLI output.",
      parts: [jsonPart]
    });
  }

  const diff = extractDiff(text);
  if (diff) {
    artifacts.push({
      artifactId: `${input.taskId}:patch-output`,
      name: "patch-output",
      description: "Unified diff or patch detected in CLI output.",
      parts: [{ kind: "text", text: diff }]
    });
  }

  const filePaths = extractFilePaths(text);
  if (filePaths.length > 0) {
    artifacts.push({
      artifactId: `${input.taskId}:file-paths`,
      name: "file-paths",
      description: "File path references detected in CLI output.",
      parts: [{ kind: "data", data: { paths: filePaths } }]
    });
  }

  return artifacts;
}

function extractJsonPart(text: string): A2APart | null {
  for (const candidate of jsonCandidates(text)) {
    try {
      return { kind: "data", data: JSON.parse(candidate) };
    } catch {
      continue;
    }
  }
  return null;
}

function jsonCandidates(text: string): string[] {
  const trimmed = text.trim();
  const candidates = trimmed ? [trimmed] : [];
  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  return candidates;
}

function extractDiff(text: string): string | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("diff --git ") || line.startsWith("--- "));
  if (start < 0) return null;
  const diff = lines.slice(start).join("\n").trim();
  return diff.includes("\n+++ ") || diff.includes("\n@@ ") || diff.startsWith("diff --git ") ? diff : null;
}

function extractFilePaths(text: string): string[] {
  const paths = new Set<string>();
  const patterns = [
    /\b(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+\b/g,
    /\b\/[A-Za-z0-9_./-]+\.[A-Za-z0-9_.-]+\b/g
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0];
      if (!value.includes("://")) paths.add(value);
    }
  }

  return [...paths].sort();
}
