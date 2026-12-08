import { readFile, writeFile, mkdir, rename, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const base = '/private/tmp/labmate-eval-1207';
const read = async (path, fallback) => {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
};
const write = async (path, value) => {
  await writeFile(`${path}.next`, JSON.stringify(value, null, 2) + '\n');
  await rename(`${path}.next`, path);
};

const [stage, group] = process.argv.slice(2);
if (!['import', 'initial', 'revision'].includes(stage)) throw new Error('Unknown stage');
const manifests = (await read(`${base}/rubrics.json`)).filter(row => group === 'all' || row.group === group);
if (!manifests.length) throw new Error('Empty group');
const feedback = await read(`${base}/feedback.json`, {});
if (stage === 'revision' && manifests.some(row => !feedback[row.id])) throw new Error('Missing predefined feedback');
await mkdir(`${base}/store`, { recursive: true });
await mkdir(`${base}/runs`, { recursive: true });
try { await symlink(resolve('data/models'), `${base}/store/models`, 'dir'); }
catch (error) { if (error.code !== 'EEXIST') throw error; }
process.env.LABMATE_DATA_DIR = `${base}/store`;
const { createApp } = await import(pathToFileURL(resolve('src/server/app.ts')).href);
const { config } = await import(pathToFileURL(resolve('src/server/config.ts')).href);
const app = await createApp();

async function request(options) {
  const start = Date.now();
  const time = new Date(start).toISOString();
  try {
    const response = await app.inject(options);
    return { status: response.statusCode, time, ms: Date.now() - start, response: response.json() };
  } catch (error) {
    return { status: 0, time, ms: Date.now() - start, response: { error: String(error) } };
  }
}
const api = (method, url, payload) => request({ method, url, payload });
const successful = result => result?.status >= 200 && result.status < 300;
const transient = result => !successful(result) && /fetch failed|network|timeout|timed out|aborted|DeepSeek 请求失败 \((429|5\d\d)\)/i.test(result?.response?.error ?? '');

async function run(row) {
  const path = `${base}/runs/${row.id}.json`;
  const bytes = await readFile(resolve('TEST/DATA', row.file));
  const hash = createHash('sha256').update(bytes).digest('hex');
  const state = await read(path, { id: row.id, file: row.file, group: row.group, environment: row.environment, courses: [], model: config.model, sha256: hash, initialCalls: [], revisionCalls: [] });
  if (state.sha256 !== hash) throw new Error(`Input changed for ${row.id}`);
  if (stage === 'initial' || stage === 'import') {
    if (!state.upload) {
      const mime = row.file.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const boundary = `labmate-${crypto.randomUUID()}`;
      const start = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${row.file}"\r\nContent-Type: ${mime}\r\n\r\n`;
      const payload = Buffer.concat([Buffer.from(start), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      state.upload = await request({ method: 'POST', url: '/api/manuals', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
      await write(path, state);
    }
    if (stage === 'import') {
      console.log(`${stage} ${row.id} ${state.upload.status} ${state.upload.response.chunks ?? state.upload.response.error} ${state.upload.ms}ms`);
      return;
    }
    if (successful(state.upload) && !state.initialCalls.length) {
      const payload = { manualId: state.upload.response.id, title: `${row.id} ${row.title}`, environment: row.environment, courseIds: [] };
      const first = await api('POST', '/api/experiments', payload);
      state.initialCalls.push(first);
      await write(path, state);
      if (transient(first)) {
        const existing = await api('GET', '/api/experiments');
        const entries = Array.isArray(existing.response) ? existing.response : [];
        const match = entries.find(experiment => experiment.title === payload.title && experiment.manualId === payload.manualId);
        if (match) state.experimentId = match.id;
        else if (successful(existing)) state.initialCalls.push(await api('POST', '/api/experiments', payload));
      }
    }
    const latest = state.initialCalls.at(-1);
    if (successful(latest)) state.experimentId = latest.response.id;
    if (state.experimentId && !state.v1) {
      const result = await api('GET', `/api/experiments/${state.experimentId}`);
      state.initialRead = { status: result.status, time: result.time, ms: result.ms };
      state.v1 = result.response.versions?.find(item => item.number === 1) ?? null;
    }
  } else if (state.v1 && !state.revisionCalls.length) {
    const root = `/api/experiments/${state.experimentId}`;
    const current = await api('GET', root);
    if (current.response.currentVersion !== 1 || current.response.pending?.length) throw new Error(`Unclean baseline ${row.id}`);
    state.feedback = feedback[row.id];
    const payload = { kind: 'revision', question: state.feedback.text };
    const first = await api('POST', `${root}/messages`, payload);
    state.revisionCalls.push(first);
    await write(path, state);
    if (transient(first)) {
      const latest = await api('GET', root);
      const pending = latest.response.pending?.find(item => item.baseVersion === 1);
      if (pending) state.recoveredRevisionId = pending.id;
      else if (latest.response.currentVersion === 1) state.revisionCalls.push(await api('POST', `${root}/messages`, payload));
    }
    const last = state.revisionCalls.at(-1);
    const revisionId = successful(last) ? last.response.revisionId : state.recoveredRevisionId;
    if (revisionId) {
      state.application = await api('POST', `${root}/revisions/${revisionId}/apply`, {});
      const result = await api('GET', root);
      state.revisionRead = { status: result.status, time: result.time, ms: result.ms, current: result.response.currentVersion };
      state.v2 = result.response.versions?.find(item => item.number === 2) ?? null;
    }
  }
  await write(path, state);
  const last = stage === 'initial' ? state.initialCalls.at(-1) ?? state.upload : state.revisionCalls.at(-1);
  const plan = stage === 'initial' ? state.v1?.plan : state.v2?.plan;
  console.log(`${stage} ${row.id} ${last?.status ?? 'skipped'} ${plan ? `${plan.steps.length} steps` : (last?.response?.error ?? 'version unavailable')} ${last?.ms ?? 0}ms`);
}

let cursor = 0;
await Promise.all(Array.from({ length: Math.min(3, manifests.length) }, async () => {
  while (cursor < manifests.length) {
    const row = manifests[cursor++];
    try { await run(row); }
    catch (error) { process.exitCode = 1; console.error(`${stage} ${row.id}: ${error.message}`); }
  }
}));
await app.close();
