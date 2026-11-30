/**
 * Contrato de CSP por entorno en next.config.js.
 *
 * En desarrollo se necesitan 'unsafe-eval' (fast-refresh de webpack), el CDN
 * de Tailwind y websockets localhost (HMR). En producción todo eso desaparece.
 */
import {
  describe,
  expect,
  it,
  beforeEach,
} from '@jest/globals';

type NextConfig = {
  headers?: () => Promise<
    Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>
  >;
};

function loadConfig(): NextConfig {
  // jest.resetModules + require dinámico para poder variar NODE_ENV por test
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../next.config.js') as NextConfig;
}

async function getCspHeader(
  env: 'development' | 'production',
): Promise<Array<{ key: string; value: string }>> {
  jest.resetModules();
  // El config lee NODE_ENV en el momento del require
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  delete require.cache[require.resolve('../../next.config.js')];
  try {
    const nextConfig = loadConfig();
    const rules = (await nextConfig.headers?.()) ?? [];
    return rules.flatMap((r) => r.headers);
  } finally {
    process.env.NODE_ENV = previous;
    jest.resetModules();
  }
}

function pickCsp(headers: Array<{ key: string; value: string }>): string {
  const found = headers.find((h) => h.key === 'Content-Security-Policy');
  expect(found).toBeDefined();
  return found!.value;
}

describe('next.config.js — CSP por entorno', () => {
  const previousApiUrl = process.env.NEXT_PUBLIC_API_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:3333';
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_API_URL = previousApiUrl;
  });

  it('permite unsafe-eval, cdn.tailwindcss.com y websockets localhost en desarrollo', async () => {
    const csp = pickCsp(await getCspHeader('development'));

    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('cdn.tailwindcss.com');
    expect(csp).toContain('ws://localhost:*');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('no permite unsafe-eval ni cdn.tailwindcss.com en producción', async () => {
    const csp = pickCsp(await getCspHeader('production'));

    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain('cdn.tailwindcss.com');
    // El bootstrap inline de Next sigue necesitando unsafe-inline sin nonces
    expect(csp).toContain("'unsafe-inline'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('siempre permite el origen de NEXT_PUBLIC_API_URL y challenges.cloudflare.com', async () => {
    for (const env of ['development', 'production'] as const) {
      const csp = pickCsp(await getCspHeader(env));

      expect(csp).toContain('http://localhost:3333');
      expect(csp).toContain('challenges.cloudflare.com');
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
    }
  });

  it('añade HSTS y X-Frame-Options DENY solo en producción/dev según el entorno', async () => {
    const prodHeaders = await getCspHeader('production');
    const devHeaders = await getCspHeader('development');

    expect(
      prodHeaders.some(
        (h) => h.key === 'Strict-Transport-Security' && h.value.includes('max-age=31536000'),
      ),
    ).toBe(true);
    expect(prodHeaders.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY')).toBe(true);
    // HSTS en desarrollo haría dudar las peticiones http:// localhost
    expect(devHeaders.some((h) => h.key === 'Strict-Transport-Security')).toBe(false);
  });
});
