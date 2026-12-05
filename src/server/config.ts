import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

export const config = {
  dataDir: resolve(process.env.LABMATE_DATA_DIR || './data'),
  apiKey: process.env.DEEPSEEK_API_KEY || '',
  model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
  modelHost: process.env.LABMATE_MODEL_HOST || 'https://modelscope.cn/models/',
  port: Number(process.env.PORT || 3001),
};
mkdirSync(config.dataDir, { recursive: true });
