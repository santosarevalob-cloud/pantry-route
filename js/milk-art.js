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

const SNACK_PHOTO_MAP = {
  'item-snack-beef-steak': 'beef-steak',
  'item-snack-blue-almond': 'blue-almond',
  'item-snack-belvita': 'belvita',
  'item-snack-pistachios': 'pistachios',
  'item-snack-nutri-grain': 'nutri-grain',
  'item-snack-kind': 'kind',
  'item-snack-thats-it': 'thats-it',
  'item-snack-skinnypop': 'skinnypop',
  'item-snack-hippeas': 'hippeas',
  'item-snack-rold-gold': 'rold-gold',
};

export function getSnackPhotoKey(item) {
  if (!item) return null;
  if (SNACK_PHOTO_MAP[item.id]) return SNACK_PHOTO_MAP[item.id];
  const name = String(item.name || '').toLowerCase();
  if (name.includes('beef') && (name.includes('steak') || name.includes('strip'))) return 'beef-steak';
  if (name.includes('blue') && name.includes('almond')) return 'blue-almond';
  if (name.includes('belvita')) return 'belvita';
  if (name.includes('pistach')) return 'pistachios';
  if (name.includes('nutri') && name.includes('grain')) return 'nutri-grain';
  if (name.includes('kind')) return 'kind';
  if (name.includes('thats it') || name.includes("that's it")) return 'thats-it';
  if (name.includes('skinnypop') || name.includes('skinny pop')) return 'skinnypop';
  if (name.includes('hippeas')) return 'hippeas';
  if (name.includes('rold gold') || name.includes('pretzel')) return 'rold-gold';
  return null;
}

export function getSnackGraphicHtml(item, size = 64) {
  const key = getSnackPhotoKey(item);
  const title = escapeHtml(item?.name || 'Snack');
  if (key) {
    return `<img class="snack-photo-img" src="./icons/snacks/${key}.png" alt="${title}" style="width:${size}px;height:${size}px" decoding="async">`;
  }
  return '';
}

/**
 * Pod photo registry for Nespresso & Flavia flavors.
 * Add entries here when real flavor names & local PNGs are added under ./icons/pods/.
 */
const POD_PHOTO_MAP = {};

export function getPodPhotoKey(item) {
  if (!item) return null;
  return POD_PHOTO_MAP[item.id] || null;
}

export function getPodGraphicHtml(item, size = 64) {
  const key = getPodPhotoKey(item);
  const title = escapeHtml(item?.name || 'Pod');
  if (key) {
    return `<img class="snack-photo-img" src="./icons/pods/${key}.png" alt="${title}" style="width:${size}px;height:${size}px" decoding="async">`;
  }

  const text = `${item?.id || ''} ${item?.name || ''}`.toLowerCase();
  if (text.includes('flavia')) {
    // Offline Flavia freshpack foil sachet placeholder
    return `
      <svg class="pod-placeholder-svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" role="img" aria-label="${title}">
        <rect x="13" y="8" width="38" height="48" rx="6" fill="#2F5D4E" stroke="#1E3F35" stroke-width="2"/>
        <path d="M13 17H51" stroke="#A7C9BC" stroke-width="2" stroke-dasharray="3 2"/>
        <path d="M13 48H51" stroke="#A7C9BC" stroke-width="2"/>
        <circle cx="32" cy="33" r="9.5" fill="#E8F0EC" fill-opacity="0.92"/>
        <path d="M27.5 34.5C28.8 31.2 31.2 29.8 34.2 30.2C33.8 33.4 32 35.8 27.5 34.5Z" fill="#2F5D4E"/>
        <path d="M31.5 34.8C32.2 33 34.2 32 36.2 32.3C35.8 34.3 34 35.8 31.5 34.8Z" fill="#5A8B7A"/>
      </svg>
    `;
  }

  // Offline Nespresso / generic coffee capsule placeholder
  return `
    <svg class="pod-placeholder-svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" role="img" aria-label="${title}">
      <ellipse cx="32" cy="46" rx="22" ry="7" fill="#1F1916" fill-opacity="0.16"/>
      <path d="M12 45L19.5 18.5C21 13.5 26 11 32 11C38 11 43 13.5 44.5 18.5L52 45H12Z" fill="#6B442A" stroke="#422818" stroke-width="2" stroke-linejoin="round"/>
      <ellipse cx="32" cy="45" rx="21.5" ry="5.5" fill="#A07554" stroke="#422818" stroke-width="2"/>
      <path d="M23.5 19.5C25 16.5 28.2 15 32 15" stroke="#C69D7C" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="32" cy="31" r="6" fill="#3D2618" fill-opacity="0.35"/>
    </svg>
  `;
}
