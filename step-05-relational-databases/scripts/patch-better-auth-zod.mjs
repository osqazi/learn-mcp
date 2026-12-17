const fs = require('fs');
const p = 'node_modules/@better-auth/core/dist/utils/ip.mjs';
if (!fs.existsSync(p)) process.exit(0);
let c = fs.readFileSync(p, 'utf8');
if (c.includes('z.validate(ipv4Schema')) {
  c = c.replace('return z.validate(ipv4Schema, ip);', 'return ipv4Schema.safeParse(ip).success;');
  c = c.replace('return z.validate(ipv6Schema, ip);', 'return ipv6Schema.safeParse(ip).success;');
  fs.writeFileSync(p, c);
  console.log('patched better-auth ip.mjs for zod 4.3.6 compat');
} else {
  console.log('better-auth ip.mjs already compatible');
}
