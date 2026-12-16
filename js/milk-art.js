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
  if (id.includes('skim') || name.includes('skim') || name.includes('fat free') || name.includes('nonfat')) return 'skim';
  if (id.includes('oat') || name.includes('oat')) return 'oat';
  if (id.includes('almond') || name.includes('almond')) return 'almond';
  if (id.includes('soy') || name.includes('soy')) return 'soy';
  if (id.includes('coconut') || name.includes('coconut')) return 'coconut';
  if (id.includes('half') || name.includes('half')) return 'half';
  return 'custom';
}

function makeShortLabel(name) {
  const cleaned = String(name || 'Milk').trim();
  if (cleaned.length <= 7) return cleaned.toUpperCase();
  return cleaned.slice(0, 6).toUpperCase();
}

const BUILT_IN_PHOTOS = new Set(['whole', '2pct', 'skim', 'oat', 'almond', 'soy', 'coconut', 'half']);

export function getMilkGraphicHtml(item, size = 68) {
  const variant = detectMilkVariant(item);
  const w = size;
  const h = Math.round(size * (280 / 240));
  const title = escapeHtml(item?.name || 'Milk');

  if (BUILT_IN_PHOTOS.has(variant)) {
    return `<img class="milk-photo-img" src="./icons/milks/${variant}.png" alt="${title}" style="width:auto;height:${h}px" decoding="async">`;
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
