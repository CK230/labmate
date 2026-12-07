import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type WorkspaceFile = { path: string; bytes: number; language: string };
export type WorkspaceScan = { root: string; files: WorkspaceFile[]; totalFiles: number; truncated: boolean };
export type PackedFile = { path: string; language: string; chars: number; truncated: boolean; content: string };
export type OmittedFile = { path: string; reason: string };
export type PackResult = { files: PackedFile[]; omitted: OmittedFile[]; totalChars: number; tree: string };
export type DirectoryListing = { path: string; parent: string | null; directories: { name: string; path: string }[] };

export type PackLimits = {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalChars: number;
};

export const LIMITS: PackLimits = {
  maxFiles: 200,
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalChars: 8 * 1024 * 1024,
};

const SCAN = { maxDepth: 16, maxFiles: LIMITS.maxFiles, maxEntries: 20000, maxDirectories: 200 };

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', 'out', 'target', 'coverage', 'vendor', 'venv',
  '__pycache__', '.venv', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.idea',
  '.vscode', '.next', '.nuxt', '.cache', 'bower_components', 'Pods', 'DerivedData',
]);

const CODE_EXTENSIONS: Record<string, string> = {
  '.py': 'Python', '.pyw': 'Python',
  '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript',
  '.java': 'Java', '.kt': 'Kotlin', '.kts': 'Kotlin', '.scala': 'Scala',
  '.c': 'C', '.h': 'C/C++', '.cc': 'C++', '.cpp': 'C++', '.cxx': 'C++', '.hpp': 'C++', '.hh': 'C++',
  '.cs': 'C#', '.go': 'Go', '.rs': 'Rust', '.swift': 'Swift', '.m': 'Objective-C', '.mm': 'Objective-C',
  '.sh': 'Shell', '.bash': 'Shell', '.zsh': 'Shell', '.ps1': 'PowerShell', '.bat': 'Batch',
  '.sql': 'SQL', '.rb': 'Ruby', '.php': 'PHP', '.lua': 'Lua', '.r': 'R', '.pl': 'Perl',
  '.dart': 'Dart', '.vue': 'Vue', '.svelte': 'Svelte',
  '.html': 'HTML', '.css': 'CSS', '.scss': 'SCSS',
};

const EXTRA_FILES: Record<string, string> = {
  'package.json': 'JSON', 'tsconfig.json': 'JSON', 'requirements.txt': 'Text',
  'pyproject.toml': 'TOML', 'pipfile': 'TOML', 'go.mod': 'Go module', 'cargo.toml': 'TOML',
  'pom.xml': 'XML', 'build.gradle': 'Gradle', 'settings.gradle': 'Gradle',
  'cmakelists.txt': 'CMake', 'makefile': 'Makefile', 'dockerfile': 'Dockerfile',
  'docker-compose.yml': 'YAML', 'composer.json': 'JSON', 'gemfile': 'Ruby',
};

export function detectLanguage(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (EXTRA_FILES[lower]) return EXTRA_FILES[lower];
  return CODE_EXTENSIONS[extname(lower)] || null;
}

function cleanInput(raw: string): string {
  let value = raw.trim();
  if (value.length > 1 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    value = value.slice(1, -1).trim();
  }
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return join(homedir(), value.slice(2));
  return value;
}

export async function resolveWorkspace(raw: string): Promise<string> {
  const value = cleanInput(raw);
  if (!value) throw new Error('请填写本地文件夹的绝对路径');
  if (!isAbsolute(value)) throw new Error('请填写本地文件夹的绝对路径');
  let root: string;
  try {
    root = await realpath(value);
  } catch {
    throw new Error('文件夹路径无效或不可访问');
  }
  try {
    const info = await stat(root);
    if (!info.isDirectory()) throw new Error('该路径不是文件夹');
  } catch (error) {
    if (error instanceof Error && error.message === '该路径不是文件夹') throw error;
    throw new Error('文件夹路径无效或不可访问');
  }
  return root;
}

function normalizeRelative(value: string): string | null {
  const text = value.trim();
  if (!text || isAbsolute(text)) return null;
  const segments = text.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) return null;
  return segments.join('/');
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

async function walk(root: string, dir: string, depth: number, state: { files: WorkspaceFile[]; seen: number; truncated: boolean }): Promise<void> {
  if (depth > SCAN.maxDepth || state.seen >= SCAN.maxEntries || state.files.length >= SCAN.maxFiles) {
    state.truncated = true;
    return;
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    if (depth === 0) throw new Error('无法读取工作区目录');
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (state.seen >= SCAN.maxEntries || state.files.length >= SCAN.maxFiles) {
      state.truncated = true;
      return;
    }
    state.seen++;
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await walk(root, full, depth + 1, state);
      continue;
    }
    if (!entry.isFile()) continue;
    const language = detectLanguage(entry.name);
    if (!language) continue;
    let info;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    state.files.push({ path: relative(root, full).split(sep).join('/'), bytes: info.size, language });
  }
}

export async function scanWorkspace(rawPath: string): Promise<WorkspaceScan> {
  const root = await resolveWorkspace(rawPath);
  const state = { files: [] as WorkspaceFile[], seen: 0, truncated: false };
  await walk(root, root, 0, state);
  state.files.sort((a, b) => a.path.localeCompare(b.path));
  return { root, files: state.files, totalFiles: state.files.length, truncated: state.truncated };
}

export async function packWorkspace(root: string, selected: string[], limits: PackLimits = LIMITS): Promise<PackResult> {
  const files: PackedFile[] = [];
  const omitted: OmittedFile[] = [];
  const seen = new Set<string>();
  let base = root;
  try {
    base = await realpath(root);
  } catch {
    // 保留传入路径，后续逐文件报错
  }
  let totalChars = 0;

  for (const raw of selected) {
    if (files.length >= limits.maxFiles) {
      omitted.push({ path: raw, reason: '文件数量超出上限' });
      continue;
    }
    const safe = normalizeRelative(raw);
    if (!safe) {
      omitted.push({ path: raw, reason: '路径无效' });
      continue;
    }
    if (seen.has(safe)) continue;
    seen.add(safe);
    const target = resolve(base, safe);
    if (!isInside(base, target)) {
      omitted.push({ path: safe, reason: '路径不在工作区内' });
      continue;
    }
    let info;
    try {
      info = await lstat(target);
    } catch {
      omitted.push({ path: safe, reason: '文件不存在或不可读取' });
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      omitted.push({ path: safe, reason: '不是普通文件' });
      continue;
    }
    if (info.size > limits.maxFileBytes) {
      omitted.push({ path: safe, reason: '文件过大' });
      continue;
    }
    const language = detectLanguage(safe);
    if (!language) {
      omitted.push({ path: safe, reason: '不支持的文件类型' });
      continue;
    }
    let real: string;
    try {
      real = await realpath(target);
    } catch {
      omitted.push({ path: safe, reason: '文件不存在或不可读取' });
      continue;
    }
    if (!isInside(base, real)) {
      omitted.push({ path: safe, reason: '路径不在工作区内' });
      continue;
    }
    let buffer: Buffer;
    try {
      buffer = await readFile(real);
    } catch {
      omitted.push({ path: safe, reason: '文件不存在或不可读取' });
      continue;
    }
    if (buffer.length > limits.maxFileBytes) {
      omitted.push({ path: safe, reason: '文件过大' });
      continue;
    }
    if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) {
      omitted.push({ path: safe, reason: '二进制文件' });
      continue;
    }
    const content = buffer.toString('utf8').replace(/\r\n/g, '\n');
    if (totalChars + content.length > limits.maxTotalChars) {
      omitted.push({ path: safe, reason: '超出本次完整读取总量上限（请分次选择文件）' });
      continue;
    }
    files.push({ path: safe, language, chars: content.length, truncated: false, content });
    totalChars += content.length;
  }

  return { files, omitted, totalChars, tree: files.map(file => file.path).join('\n') };
}

export async function listDirectories(rawPath?: string): Promise<DirectoryListing> {
  const target = rawPath && rawPath.trim() ? await resolveWorkspace(rawPath) : await resolveWorkspace(homedir());
  let entries;
  try {
    entries = await readdir(target, { withFileTypes: true });
  } catch {
    throw new Error('无法读取文件夹内容');
  }
  const directories = entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_DIRS.has(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, SCAN.maxDirectories)
    .map(entry => ({ name: entry.name, path: join(target, entry.name) }));
  const parent = dirname(target);
  return { path: target, parent: parent === target ? null : parent, directories };
}
