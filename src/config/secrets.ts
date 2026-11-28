// API keys live in the OS's own secret store, never in settings or notes, and never on a command line:
// macOS Keychain (via `security -i` on stdin), Windows DPAPI (encrypted to the signed-in user), Linux Secret Service.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import nodePath from 'node:path';
import { dataDir } from './dirs.ts';

/** mcp_*: keys for the user's own tool servers (see tools/servers.ts). */
export type SecretName = 'anthropic_api_key' | 'gemini_api_key' | 'embed_api_key' | 'local_api_key' | `mcp_${string}`;
export const isSecretName = (n: unknown): n is SecretName => typeof n === 'string' && /^(anthropic_api_key|gemini_api_key|embed_api_key|local_api_key|mcp_[a-z0-9_]{1,40})$/.test(n);
const SERVICE = 'Kestrel';
const run = (cmd: string, args: string[], input?: string) => execFileSync(cmd, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }).trim();
const ps = (script: string, input?: string) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], input);
const winFile = (name: SecretName) => nodePath.join(dataDir(), `secrets.${name}.dpapi`);
const q = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;

export function getSecret(name: SecretName): string | null {
  try {
    if (process.platform === 'darwin') return run('security', ['find-generic-password', '-s', SERVICE, '-a', name, '-w']) || null;
    if (process.platform === 'win32') {
      if (!fs.existsSync(winFile(name))) return null;
      return ps('$s = [Console]::In.ReadToEnd().Trim() | ConvertTo-SecureString; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))', fs.readFileSync(winFile(name), 'utf8')) || null;
    }
    return run('secret-tool', ['lookup', 'service', SERVICE, 'name', name]) || null;
  } catch { return null; }
}

export function setSecret(name: SecretName, value: string): void {
  if (!/^[\x21-\x7e]{8,512}$/.test(value)) throw new Error('That does not look like an API key.');
  if (process.platform === 'darwin') run('security', ['-i'], `add-generic-password -U -s ${q(SERVICE)} -a ${q(name)} -w ${q(value)}\n`);
  else if (process.platform === 'win32') {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(winFile(name), ps('[Console]::In.ReadToEnd().Trim() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString', value), { mode: 0o600 });
  } else run('secret-tool', ['store', `--label=${SERVICE} ${name}`, 'service', SERVICE, 'name', name], value);
}
