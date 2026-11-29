import { Buffer } from 'buffer';
const files = new Map<string, Uint8Array>();
const directories = new Set<string>();
export function existsSync(path: string) { return files.has(path) || directories.has(path); }
export function mkdirSync(path: string, _options?: unknown) { directories.add(path); }
export function writeFileSync(path: string, content: string | Uint8Array, _encoding?: string) {
  files.set(path, typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content));
}
export function readFileSync(path: string) {
  const bytes = files.get(path);
  if (!bytes) throw new Error('模拟文件不存在');
  return Buffer.from(bytes);
}
export function statSync(path: string) { return { isFile: () => files.has(path), size: files.get(path)?.length ?? 0 }; }
export function readdirSync() { return []; }
export function exportFiles() { return [...files.entries()]; }
export function restoreFiles(entries: [string, Uint8Array][]) { files.clear(); for (const [path, bytes] of entries) files.set(path, bytes); }
