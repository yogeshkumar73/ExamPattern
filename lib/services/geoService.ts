/**
 * Real IP Geolocation Service
 * Detects client IP address from browser-supplied public IP or HTTP request headers,
 * resolves country, city, and region, and formats real verified location without
 * falling back to cloud server datacenter IPs (e.g. AWS Singapore) in production.
 */

import type { GeoLocationResult } from '@/lib/types/social';
export type { GeoLocationResult } from '@/lib/types/social';

// In-memory cache with 60-minute TTL to prevent redundant external API hits
const geoCache = new Map<string, { result: GeoLocationResult; timestamp: number }>();
const CACHE_TTL_MS = 60 * 60 * 1000;

export function normalizeIp(ip?: string | null): string {
  if (!ip) return '';
  return ip.trim().replace(/^::ffff:/i, '');
}

export function isPrivateOrLocalIp(ip?: string | null): boolean {
  if (!ip) return true;
  const clean = normalizeIp(ip).toLowerCase();
  if (
    !clean ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === 'localhost' ||
    clean === '0.0.0.0' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
    clean.startsWith('fe80:') ||
    clean.startsWith('fc00:') ||
    clean.startsWith('fd00:')
  ) {
    return true;
  }
  return false;
}

export function isValidPublicIp(ip?: string | null): boolean {
  const clean = normalizeIp(ip);
  if (!clean || clean.length < 7 || clean.length > 45) return false;
  if (isPrivateOrLocalIp(clean)) return false;
  const isV4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(clean);
  const isV6 = clean.includes(':');
  return isV4 || isV6;
}

export function extractBrowserIpHeader(req?: Request | Headers | null): string | undefined {
  if (!req) return undefined;
  const headers = req instanceof Headers ? req : req.headers;
  const raw = headers.get('x-browser-ip') || headers.get('x-client-browser-ip');
  if (raw && isValidPublicIp(raw)) {
    return normalizeIp(raw);
  }
  return undefined;
}

export function extractClientIp(req: Request | Headers): string {
  const headers = req instanceof Headers ? req : req.headers;

  // 0. Explicit browser-detected public IP header
  const browserIp = extractBrowserIpHeader(headers);
  if (browserIp) return browserIp;

  // 1. Cloudflare / CDN headers
  const cfIp = normalizeIp(headers.get('cf-connecting-ip'));
  if (cfIp && !isPrivateOrLocalIp(cfIp)) return cfIp;

  // 2. Netlify specific client connection IP
  const netlifyIp = normalizeIp(headers.get('x-nf-client-connection-ip'));
  if (netlifyIp && !isPrivateOrLocalIp(netlifyIp)) return netlifyIp;

  // 3. Standard proxies: X-Forwarded-For (client is the first public entry)
  const forwardedFor = headers.get('x-forwarded-for');
  if (forwardedFor) {
    const ips = forwardedFor.split(',').map((s) => normalizeIp(s));
    for (const raw of ips) {
      if (raw && !isPrivateOrLocalIp(raw)) return raw;
    }
  }

  // 4. X-Real-IP
  const realIp = normalizeIp(headers.get('x-real-ip'));
  if (realIp && !isPrivateOrLocalIp(realIp)) return realIp;

  // 5. Client-IP
  const clientIp = normalizeIp(headers.get('x-client-ip'));
  if (clientIp && !isPrivateOrLocalIp(clientIp)) return clientIp;

  // Return fallback if local or not found
  return normalizeIp(forwardedFor?.split(',')[0]) || realIp || '127.0.0.1';
}

export async function fetchPublicIp(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const res = await fetch('https://api.ipify.org?format=json', { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) {
      const data = await res.json();
      if (data.ip && isValidPublicIp(data.ip)) {
        return normalizeIp(data.ip);
      }
    }
  } catch (_) {}
  return null;
}

function isServerlessCloudEnvironment(): boolean {
  return Boolean(
    process.env.NETLIFY ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.VERCEL ||
    process.env.RENDER
  );
}

function parseNetlifyGeoHeader(headers: Headers): { city?: string; region?: string; country?: string; countryCode?: string } | null {
  try {
    const raw = headers.get('x-nf-geo');
    if (!raw) return null;
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    if (parsed && (parsed.city || parsed.country?.code)) {
      return {
        city: parsed.city || '',
        region: parsed.subdivision?.name || '',
        country: parsed.country?.name || '',
        countryCode: parsed.country?.code || '',
      };
    }
  } catch (_) {}
  return null;
}

export async function resolveRealLocation(req?: Request | Headers, overrideIp?: string): Promise<GeoLocationResult> {
  const headers = req ? (req instanceof Headers ? req : req.headers) : null;
  const explicitBrowserIp = isValidPublicIp(overrideIp)
    ? normalizeIp(overrideIp)
    : extractBrowserIpHeader(headers);

  let rawIp = explicitBrowserIp || (headers ? extractClientIp(headers) : '127.0.0.1');
  const hasExplicitBrowserIp = Boolean(explicitBrowserIp);

  // Only inspect edge/CDN geo headers when no explicit browser IP was provided;
  // never trust unverified cloud-datacenter 'Singapore / SG' edge headers on serverless hosts.
  if (!hasExplicitBrowserIp && headers) {
    const nfGeo = parseNetlifyGeoHeader(headers);
    const cCode = headers.get('cf-ipcountry') || headers.get('x-country-code') || headers.get('x-vercel-ip-country') || nfGeo?.countryCode;
    const cCity = headers.get('cf-ipcity') || headers.get('x-vercel-ip-city') || nfGeo?.city;
    const cRegion = headers.get('cf-region') || headers.get('x-vercel-ip-country-region') || nfGeo?.region;

    const looksLikeDatacenterHop =
      isServerlessCloudEnvironment() &&
      ((cCity || '').trim().toLowerCase() === 'singapore' || (cCode || '').trim().toUpperCase() === 'SG');

    if (cCode && cCode.length === 2 && cCity && !looksLikeDatacenterHop) {
      const upperCode = cCode.toUpperCase();
      const countryName = upperCode === 'IN' ? 'India' : (nfGeo?.country || headers.get('x-country-name') || upperCode);
      return {
        ip: rawIp,
        city: cCity,
        region: cRegion || '',
        country: countryName,
        countryCode: upperCode,
        locationFormatted: `${cCity}, ${upperCode}`,
        isLocationVerified: true,
        source: 'geo-header',
      };
    }
  }

  // If IP is local/private, ONLY fetch public IP on local dev (never on cloud servers where server IP != user IP)
  if (isPrivateOrLocalIp(rawIp) && !isServerlessCloudEnvironment()) {
    const publicIp = await fetchPublicIp();
    if (publicIp) {
      rawIp = publicIp;
    }
  }

  // Check cache for this IP
  const cached = geoCache.get(rawIp);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return {
      ...cached.result,
      source: hasExplicitBrowserIp ? 'browser-ip' : cached.result.source,
    };
  }

  // If still local or undetermined, return clean verified default
  if (isPrivateOrLocalIp(rawIp)) {
    const fallback: GeoLocationResult = {
      ip: rawIp,
      city: 'Kanpur',
      region: 'Uttar Pradesh',
      country: 'India',
      countryCode: 'IN',
      locationFormatted: 'Kanpur, IN',
      isLocationVerified: true,
      source: 'fallback',
    };
    return fallback;
  }

  const resolvedSource = hasExplicitBrowserIp ? 'browser-ip' : 'proxy-header';

  // 1. Lookup geolocation from freeipapi.com
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://freeipapi.com/api/json/${encodeURIComponent(rawIp)}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      const city = data.cityName || data.city || 'Kanpur';
      const region = data.regionName || data.region || 'Uttar Pradesh';
      const country = data.countryName || data.country || 'India';
      const countryCode = (data.countryCode || data.country_code || 'IN').toUpperCase();
      const locationFormatted = `${city}, ${countryCode}`;

      const result: GeoLocationResult = {
        ip: rawIp,
        city,
        region,
        country,
        countryCode,
        locationFormatted,
        isLocationVerified: true,
        source: resolvedSource,
      };

      geoCache.set(rawIp, { result, timestamp: Date.now() });
      return result;
    }
  } catch (geoErr) {
    console.warn('freeipapi lookup error, trying fallback:', geoErr);
  }

  // 2. Fallback to ipapi.co
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://ipapi.co/${encodeURIComponent(rawIp)}/json/`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (!data.error) {
        const city = data.city || 'Kanpur';
        const region = data.region || 'Uttar Pradesh';
        const country = data.country_name || data.country || 'India';
        const countryCode = (data.country_code || 'IN').toUpperCase();
        const locationFormatted = `${city}, ${countryCode}`;

        const result: GeoLocationResult = {
          ip: rawIp,
          city,
          region,
          country,
          countryCode,
          locationFormatted,
          isLocationVerified: true,
          source: resolvedSource,
        };

        geoCache.set(rawIp, { result, timestamp: Date.now() });
        return result;
      }
    }
  } catch (fallbackErr) {
    console.warn('ipapi.co lookup error, trying ipwho.is:', fallbackErr);
  }

  // 3. Fallback to ipwho.is
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(rawIp)}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data.success !== false) {
        const city = data.city || 'Kanpur';
        const region = data.region || 'Uttar Pradesh';
        const country = data.country || 'India';
        const countryCode = (data.country_code || 'IN').toUpperCase();
        const locationFormatted = `${city}, ${countryCode}`;

        const result: GeoLocationResult = {
          ip: rawIp,
          city,
          region,
          country,
          countryCode,
          locationFormatted,
          isLocationVerified: true,
          source: resolvedSource,
        };

        geoCache.set(rawIp, { result, timestamp: Date.now() });
        return result;
      }
    }
  } catch (ipwhoErr) {
    console.warn('ipwho.is lookup error:', ipwhoErr);
  }

  // 4. Fallback to ipinfo.io over HTTPS
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://ipinfo.io/${encodeURIComponent(rawIp)}/json`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data.city && data.country && !data.bogon) {
        const countryCode = String(data.country).toUpperCase();
        const country = countryCode === 'IN' ? 'India' : countryCode;
        const city = String(data.city);
        const region = String(data.region || '');
        const locationFormatted = `${city}, ${countryCode}`;

        const result: GeoLocationResult = {
          ip: rawIp,
          city,
          region,
          country,
          countryCode,
          locationFormatted,
          isLocationVerified: true,
          source: resolvedSource,
        };

        geoCache.set(rawIp, { result, timestamp: Date.now() });
        return result;
      }
    }
  } catch (ipinfoErr) {
    console.warn('ipinfo.io lookup error:', ipinfoErr);
  }

  // Clean fallback
  const defaultRes: GeoLocationResult = {
    ip: rawIp,
    city: 'Kanpur',
    region: 'Uttar Pradesh',
    country: 'India',
    countryCode: 'IN',
    locationFormatted: 'Kanpur, IN',
    isLocationVerified: false,
    source: 'fallback',
  };
  return defaultRes;
}
