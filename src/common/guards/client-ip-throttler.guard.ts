import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { BlockList, isIP } from 'net';

// Cloudflare's published edge ranges (https://www.cloudflare.com/ips/).
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
  '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_V4) {
  const [net, prefix] = range.split('/');
  cloudflare.addSubnet(net, Number(prefix), 'ipv4');
}
for (const range of CLOUDFLARE_V6) {
  const [net, prefix] = range.split('/');
  cloudflare.addSubnet(net, Number(prefix), 'ipv6');
}

/** The visitor's own address, for rate limiting. */
export function clientIp(req: Record<string, any>): string {
  const peer = String(req.ip || '').replace(/^::ffff:/, '');
  const family = isIP(peer);
  const viaCloudflare =
    family !== 0 && cloudflare.check(peer, family === 6 ? 'ipv6' : 'ipv4');
  if (viaCloudflare) {
    const header = req.headers?.['cf-connecting-ip'];
    const visitor = Array.isArray(header) ? header[0] : header;
    if (visitor && isIP(String(visitor).trim()) !== 0) return String(visitor).trim();
  }
  return peer || 'unknown';
}

/**
 * Requests reach the API through Cloudflare, so the address Express sees is a
 * Cloudflare edge shared by many visitors. Limits are counted per visitor instead.
 * Cloudflare's visitor header is only believed when the request really came from
 * Cloudflare, so it cannot be faked by calling the server directly.
 */
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return clientIp(req);
  }
}
