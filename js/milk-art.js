import { escapeHtml } from './ui-helpers.js';

/**
 * Self-contained offline SVG carton/jug illustrations for milk items.
 * Zero external requests — safe for full Airplane Mode operation.
 */

function detectMilkVariant(item) {
  const id = String(item?.id || '').toLowerCase();
  const name = String(item?.name || '').toLowerCase();
  if (id.includes('whole') || name.includes('whole')) return 'whole';
  if (id.includes('2pct') || name.includes('2%')) return '2pct';
  if (id.includes('oat') || name.includes('oat')) return 'oat';
  if (id.includes('almond') || name.includes('almond')) return 'almond';
  if (id.includes('soy') || name.includes('soy')) return 'soy';
  if (id.includes('half') || name.includes('half')) return 'half';
  return 'custom';
}

function makeShortLabel(name) {
  const cleaned = String(name || 'Milk').trim();
  if (cleaned.length <= 7) return cleaned.toUpperCase();
  return cleaned.slice(0, 6).toUpperCase();
}

export function getMilkGraphicHtml(item, size = 66) {
  const variant = detectMilkVariant(item);
  const w = size;
  const h = Math.round(size * 1.06);
  const title = escapeHtml(item?.name || 'Milk');

  if (variant === 'whole') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <rect x="27" y="4" width="22" height="9" rx="3" fill="#DC2626"/>
        <path d="M29 13H47L53 24H23L29 13Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="2"/>
        <rect x="16" y="23" width="46" height="57" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
        <path d="M60 29C67 29 69 34 69 42C69 49 67 54 60 54" stroke="#CBD5E1" stroke-width="4" stroke-linecap="round"/>
        <rect x="13" y="38" width="52" height="24" rx="5" fill="#DC2626"/>
        <text x="39" y="54" text-anchor="middle" fill="#FFFFFF" font-size="11.5" font-weight="800" font-family="system-ui, sans-serif">WHOLE</text>
      </svg>
    `;
  }

  if (variant === '2pct') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <rect x="27" y="4" width="22" height="9" rx="3" fill="#2563EB"/>
        <path d="M29 13H47L53 24H23L29 13Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="2"/>
        <rect x="16" y="23" width="46" height="57" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
        <path d="M60 29C67 29 69 34 69 42C69 49 67 54 60 54" stroke="#CBD5E1" stroke-width="4" stroke-linecap="round"/>
        <rect x="15" y="38" width="48" height="24" rx="5" fill="#2563EB"/>
        <text x="39" y="55" text-anchor="middle" fill="#FFFFFF" font-size="14" font-weight="800" font-family="system-ui, sans-serif">2%</text>
      </svg>
    `;
  }

  if (variant === 'oat') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <path d="M23 10H57L63 24H17L23 10Z" fill="#F3E8D2" stroke="#D6B98C" stroke-width="2"/>
        <circle cx="49" cy="14" r="5" fill="#B45309"/>
        <rect x="17" y="24" width="46" height="56" rx="6" fill="#FFFBEB" stroke="#D6B98C" stroke-width="2"/>
        <rect x="14" y="34" width="52" height="14" rx="4" fill="#DC2626"/>
        <text x="40" y="44.5" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="800" font-family="system-ui, sans-serif">Silk</text>
        <rect x="14" y="50" width="52" height="21" rx="4" fill="#B45309"/>
        <text x="40" y="64.5" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="800" font-family="system-ui, sans-serif">OAT</text>
      </svg>
    `;
  }

  if (variant === 'almond') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <path d="M23 10H57L63 24H17L23 10Z" fill="#E0F2FE" stroke="#7DD3FC" stroke-width="2"/>
        <circle cx="49" cy="14" r="5" fill="#0284C7"/>
        <rect x="17" y="24" width="46" height="56" rx="6" fill="#F0F9FF" stroke="#7DD3FC" stroke-width="2"/>
        <rect x="14" y="34" width="52" height="14" rx="4" fill="#DC2626"/>
        <text x="40" y="44.5" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="800" font-family="system-ui, sans-serif">Silk</text>
        <rect x="14" y="50" width="52" height="21" rx="4" fill="#0369A1"/>
        <text x="40" y="64" text-anchor="middle" fill="#FFFFFF" font-size="10.5" font-weight="800" font-family="system-ui, sans-serif">ALMOND</text>
      </svg>
    `;
  }

  if (variant === 'soy') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <path d="M23 10H57L63 24H17L23 10Z" fill="#DCFCE7" stroke="#86EFAC" stroke-width="2"/>
        <circle cx="49" cy="14" r="5" fill="#15803D"/>
        <rect x="17" y="24" width="46" height="56" rx="6" fill="#F0FDF4" stroke="#86EFAC" stroke-width="2"/>
        <rect x="14" y="34" width="52" height="14" rx="4" fill="#DC2626"/>
        <text x="40" y="44.5" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="800" font-family="system-ui, sans-serif">Silk</text>
        <rect x="14" y="50" width="52" height="21" rx="4" fill="#15803D"/>
        <text x="40" y="64.5" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="800" font-family="system-ui, sans-serif">SOY</text>
      </svg>
    `;
  }

  if (variant === 'half') {
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
        <path d="M24 14H56L62 28H18L24 14Z" fill="#FDF2F8" stroke="#F472B6" stroke-width="2"/>
        <rect x="18" y="28" width="44" height="52" rx="6" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
        <rect x="14" y="41" width="52" height="25" rx="5" fill="#9D174D"/>
        <text x="40" y="57.5" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="800" font-family="system-ui, sans-serif">HALF</text>
      </svg>
    `;
  }

  const label = escapeHtml(makeShortLabel(item?.name));
  return `
    <svg width="${w}" height="${h}" viewBox="0 0 80 86" fill="none" role="img" aria-label="${title}">
      <path d="M23 10H57L63 24H17L23 10Z" fill="#E2E8F0" stroke="#94A3B8" stroke-width="2"/>
      <rect x="17" y="24" width="46" height="56" rx="6" fill="#F8FAFC" stroke="#94A3B8" stroke-width="2"/>
      <rect x="13" y="41" width="54" height="23" rx="5" fill="#475569"/>
      <text x="40" y="56.5" text-anchor="middle" fill="#FFFFFF" font-size="10.5" font-weight="800" font-family="system-ui, sans-serif">${label}</text>
    </svg>
  `;
}
