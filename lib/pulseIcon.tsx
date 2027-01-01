import { ImageResponse } from 'next/og';

// Pulse logo rendered as PNG at request time (repo pushes are text-only,
// so binary PNG icons are generated from this component instead).
export function pulseIconResponse(size: number) {
  return new ImageResponse(
    (
      <div style={{
        width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(135deg,#0d1526,#05070d)', borderRadius: size * 0.22,
      }}>
        <svg width={size} height={size} viewBox="0 0 512 512">
          <defs>
            <linearGradient id="pulse" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#f97316" />
              <stop offset="0.52" stopColor="#10b981" />
              <stop offset="1" stopColor="#8b5cf6" />
            </linearGradient>
          </defs>
          <polyline points="48,262 148,262 184,178 238,352 282,262 338,262 366,214 394,262 464,262"
            fill="none" stroke="url(#pulse)" strokeWidth="36" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
