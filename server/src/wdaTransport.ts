import { get } from 'node:http';
import { isIP } from 'node:net';

const maxBodyBytes = 16 * 1024 * 1024;

export function describeWdaError(error: unknown): string {
  if (!(error instanceof Error)) return '未知连接错误';
  const code = (error as NodeJS.ErrnoException).code;
  return code && !error.message.startsWith(code)
    ? `${code}: ${error.message}`
    : error.message;
}

export function wdaHttpJson(base: string, endpoint: string, timeoutMs = 3000): Promise<unknown> {
  const url = new URL(base + endpoint);
  if (url.protocol !== 'http:' || isIP(url.hostname) !== 4 || url.username || url.password) {
    return Promise.reject(new Error('WDA 地址必须是明确的 HTTP IPv4 地址'));
  }
  return new Promise((resolve, reject) => {
    const req = get(url, { family: 4, agent: false }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode ?? 'unknown'}`));
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBodyBytes) {
          req.destroy(new Error('WDA 响应超出大小限制'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('WDA 未返回有效 JSON'));
        }
      });
    });
    const timeout = setTimeout(() => req.destroy(Object.assign(new Error('WDA 请求超时'), { code: 'ETIMEDOUT' })), timeoutMs);
    req.on('error', reject);
    req.on('close', () => clearTimeout(timeout));
  });
}

export async function probeWda(base: string): Promise<void> {
  const response = await wdaHttpJson(base, '/status') as { value?: { ready?: boolean } };
  if (response?.value?.ready !== true) throw new Error('WDA 已响应，但尚未 ready');
}
