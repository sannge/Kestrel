// Web addresses: which links may open, which pages may be fetched, and where a host name really points.
// Fetches resolve the name, check every address, and connect only to an address that passed (no DNS rebinding).
import dns from 'node:dns';
import net from 'node:net';
import { block, safe, type Verdict } from './verdict.ts';
import { checkRead, isNoWritePath, resolvePath } from './paths.ts';

const v4 = (ip: string): number[] | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  return m ? m.slice(1).map(Number) : null;
};
function privateV4([a, b]: number[]): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 100 && b! >= 64 && b! <= 127) || (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a! >= 224;
}
/** The eight 16-bit groups of an IPv6 address, with an embedded IPv4 tail folded in. */
function groups6(ip: string): number[] | null {
  let s = ip, tail: number[] = [];
  const last = s.split(':').pop() ?? '';
  const t = v4(last);
  if (t) { tail = [(t[0]! << 8) | t[1]!, (t[2]! << 8) | t[3]!]; s = s.slice(0, s.length - last.length) + '0:0'; }
  const [l, r = null] = s.split('::');
  const L = l ? l.split(':') : [], R = r === null ? [] : r ? r.split(':') : [];
  const fill = 8 - L.length - R.length;
  if (r === null ? L.length !== 8 : fill < 0) return null;
  const all = [...L, ...Array(r === null ? 0 : fill).fill('0'), ...R].map((h) => parseInt(h, 16));
  if (all.some((n) => Number.isNaN(n) || n > 0xffff)) return null;
  if (tail.length) all.splice(6, 2, ...tail);
  return all;
}

/** True for addresses that aren't on the public internet: this computer, the home network, link-local, metadata. */
export function isPrivateAddress(input: string): boolean {
  const ip = String(input ?? '').replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase();
  const a = v4(ip);
  if (a) return privateV4(a);
  if (!net.isIPv6(ip)) return false;
  const g = groups6(ip);
  if (!g) return true;
  const embedded = [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255];
  if (g.slice(0, 6).every((x) => x === 0)) return true; // :: and ::1 and old v4-compatible forms
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return privateV4(embedded); // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return privateV4(embedded); // NAT64
  if (g[0] === 0x2002) return privateV4([g[1]! >> 8, g[1]! & 255, g[2]! >> 8, g[2]! & 255]); // 6to4
  return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xff00) === 0xff00 || g[0] === 0x100 && g.slice(1, 4).every((x) => x === 0);
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|home\.arpa|localdomain|corp)$/;
const parse = (u: string): URL | null => { try { return new URL(String(u ?? '').trim()); } catch { return null; } };

/** A page Kestrel may fetch: plain web addresses on the public internet, never with a password inside. */
export function checkUrl(url: string): Verdict {
  const u = parse(url);
  if (!u) return block("That isn't a web address.");
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return block(`${u.protocol} links aren't fetched, only web pages.`);
  if (u.username || u.password) return block('That address has a name or password inside it.');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || LOCAL_NAMES.test(host) || isPrivateAddress(host) || host === 'metadata.google.internal') return block('That points to your own computer or network.');
  return safe();
}

/** A link in a reply that may open in the browser. */
export function checkLink(url: string): Verdict {
  const u = parse(url);
  if (!u) return block("That isn't a link.");
  if (u.protocol === 'mailto:') return safe();
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return block(`${u.protocol} links can start programs, so they don't open.`);
  if (u.username || u.password) return block('That link has a name or password inside it.');
  return safe();
}

const LAUNCHERS = /\.(app|pkg|mpkg|dmg|command|tool|sh|bash|zsh|csh|run|bin|scpt|applescript|workflow|terminal|exe|msi|msix|appx|bat|cmd|com|ps1|vbs|vbe|js|jse|wsf|wsh|hta|scr|lnk|url|jar|appimage|deb|rpm|snap|flatpak|desktop|py|pl|rb|reg|inf|cpl|fileloc|inetloc|webloc|msc|application|appref-ms|iso|chm|settingcontent-ms)$/i;
const APP_HOMES = /^(\/applications|\/system\/applications|\/usr\/share\/applications|[a-z]:\/program files( \(x86\))?)\//i;
const BINARIES = /^\/(bin|sbin|usr\/(local\/)?s?bin|opt\/homebrew\/s?bin|etc|private\/etc|system\/library|library|usr\/libexec)(\/|$)|^[a-z]:\/windows(\/|$)/i;

/** What `open` may start: web pages, mail, apps by name, folders and documents, never installers or scripts. */
export function checkOpen(target: string, home: string, { executable = false }: { executable?: boolean } = {}): Verdict {
  const t = String(target ?? '').trim();
  if (!t) return block('Open what? Nothing was named.');
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(t)?.[1]?.toLowerCase();
  if (scheme) {
    if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return checkLink(t);
    if (scheme === 'ms-settings') return safe();
    return block(`${scheme}: links can start programs, so they don't open.`);
  }
  if (!/[\\/~]/.test(t) && !/^\./.test(t)) return /\.(\w{1,5})$/.test(t) && LAUNCHERS.test(t) ? block(`${t} is a program or installer, so I don't open it.`) : safe();
  const abs = resolvePath(t, home), read = checkRead(abs, home);
  if (read.level !== 'safe') return read;
  if (APP_HOMES.test(abs)) return safe();
  if (executable) return block(`${t} is a program, so I don't open it.`);
  if (LAUNCHERS.test(abs)) return block(`${t} would install or run something, so I don't open it.`);
  if (BINARIES.test(abs) || isNoWritePath(abs, home) && !abs.toLowerCase().startsWith(resolvePath('~', home).toLowerCase() + '/')) return block(`${t} is part of the system, so I don't open it.`);
  return safe();
}

type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
const defaultLookup: Lookup = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/** checkUrl, then where the name really points: every address it resolves to must be public. */
export async function checkFetch(url: string, { lookup = defaultLookup }: { lookup?: Lookup } = {}): Promise<Verdict> {
  const v = checkUrl(url);
  if (v.level !== 'safe') return v;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return safe();
  let found: { address: string }[];
  try { found = await lookup(host); } catch { return safe(); } // an unknown name fails on its own when fetched
  return found.some((a) => isPrivateAddress(a.address)) ? block(`${host} points to your own computer or network.`) : safe();
}

/** A `lookup` for http.request: resolves, refuses private answers, and connects to exactly the address it checked. */
export function pinnedLookup(host: string, opts: dns.LookupOptions, cb: (e: Error | null, address: string | dns.LookupAddress[], family?: number) => void): void {
  dns.lookup(host, { ...opts, all: true, verbatim: true }, (err, list) => {
    if (err) return cb(err, '', 4);
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) return cb(Object.assign(new Error(`${host} points to your own computer or network.`), { code: 'EPRIVATE' }), '', 4);
    if (opts.all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}
