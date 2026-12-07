import { DATA_VERSION } from './version.js';

/**
 * Starter floors, categories, and clearly marked example items.
 *
 * Notice that floors are stored inside a general `locations` array with
 * `kind: 'floor'`. This leaves room to add a Storage Room (`kind: 'storage'`)
 * in the future without breaking saved data.
 */

export const BRING_TIMINGS = [
  { id: 'morning', label: 'Morning' },
  { id: 'midday', label: 'Midday' },
  { id: 'last_run', label: 'Last run' },
];

export const DEFAULT_TARGET_COUNT = 2;
export const DEFAULT_LOW_LEVEL = 1;

export function createSeedCategories() {
  return [
    { id: 'cat-milk', name: 'Milk', requiresEspresso: false },
    { id: 'cat-powders', name: 'Powders', requiresEspresso: false },
    { id: 'cat-espresso', name: 'Espresso beans', requiresEspresso: true },
    { id: 'cat-pods', name: 'Pods', requiresEspresso: false },
    { id: 'cat-sugar', name: 'Sugar', requiresEspresso: false },
    { id: 'cat-supplies', name: 'Supplies', requiresEspresso: false },
    { id: 'cat-water', name: 'Water', requiresEspresso: false },
    { id: 'cat-tea', name: 'Tea', requiresEspresso: false },
  ];
}

export function createSeedItems() {
  return [
    // Milk (tracks expiration, Morning)
    {
      id: 'item-whole-milk',
      name: 'Whole Milk',
      categoryId: 'cat-milk',
      unit: 'jugs',
      tracksExpiration: true,
      bringTiming: 'morning',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-oat-milk',
      name: 'Oat Milk',
      categoryId: 'cat-milk',
      unit: 'cartons',
      tracksExpiration: true,
      bringTiming: 'morning',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-almond-milk',
      name: 'Almond Milk',
      categoryId: 'cat-milk',
      unit: 'cartons',
      tracksExpiration: true,
      bringTiming: 'morning',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Powders (Midday)
    {
      id: 'item-powdered-milk',
      name: 'Powdered Milk',
      categoryId: 'cat-powders',
      unit: 'bags',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-french-vanilla',
      name: 'French Vanilla',
      categoryId: 'cat-powders',
      unit: 'bags',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Espresso beans (Midday, auto-hidden if floor hasEspresso is false)
    {
      id: 'item-illy-regular',
      name: 'Illy Regular',
      categoryId: 'cat-espresso',
      unit: 'bags',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-illy-decaf',
      name: 'Illy Decaf',
      categoryId: 'cat-espresso',
      unit: 'bags',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Pods (Midday)
    {
      id: 'item-nespresso-pods',
      name: 'Nespresso Pods',
      categoryId: 'cat-pods',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-other-pods',
      name: 'Other Pods',
      categoryId: 'cat-pods',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Sugar (Last run)
    {
      id: 'item-white-sugar',
      name: 'White Sugar',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-splenda',
      name: 'Splenda',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-raw-sugar',
      name: 'Raw Sugar',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Supplies (Last run)
    {
      id: 'item-stirrers',
      name: 'Stirrers',
      categoryId: 'cat-supplies',
      unit: 'boxes',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-cups',
      name: 'Cups',
      categoryId: 'cat-supplies',
      unit: 'sleeves',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
    {
      id: 'item-lids',
      name: 'Lids',
      categoryId: 'cat-supplies',
      unit: 'sleeves',
      tracksExpiration: false,
      bringTiming: 'last_run',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },

    // Water (Midday)
    {
      id: 'item-co2-tank',
      name: 'CO2 Tank',
      categoryId: 'cat-water',
      unit: 'tanks',
      tracksExpiration: false,
      bringTiming: 'midday',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: true,
    },
  ];
}

/**
 * Builds a fresh floor/location entry with every item starting uncounted (null).
 * @param {object} options
 */
export function createLocation({
  id,
  name,
  kind = 'floor',
  active = true,
  inactiveNote = '',
  needsCart = 'unsure',
  hasEspresso = true,
  espressoBrand = '',
  machineName = '',
}) {
  return {
    id,
    kind,
    name,
    active,
    inactiveNote,
    needsCart,
    hasEspresso,
    espressoBrand,
    machineName,
    notes: '',
    notesUpdatedAt: null,
    lastCheckedAt: null,
    disabledItemIds: [],
    inventory: {},
    expirations: [],
  };
}

export function createSeedLocations() {
  const starterFloors = [
    { id: 'loc-27', name: '27', active: true },
    { id: 'loc-28', name: '28', active: true },
    { id: 'loc-25', name: '25', active: false, inactiveNote: 'Not open yet' },
    { id: 'loc-21-2100', name: '21 - Room 2100', active: true },
    { id: 'loc-21-2130', name: '21 - Room 2130', active: true },
    { id: 'loc-21-2140', name: '21 - Room 2140', active: true },
    { id: 'loc-19', name: '19', active: true },
    { id: 'loc-18', name: '18', active: true },
    { id: 'loc-17', name: '17', active: true },
    { id: 'loc-16', name: '16', active: true },
    { id: 'loc-14', name: '14', active: true },
    { id: 'loc-13', name: '13', active: true },
  ];

  return starterFloors.map((floor) => createLocation(floor));
}

export function createInitialData(now = new Date()) {
  return {
    dataVersion: DATA_VERSION,
    createdAt: now.toISOString(),
    lastBackupAt: null,
    settings: {
      expiringSoonDays: 2,
      alwaysShowWeeklyClean: false,
    },
    categories: createSeedCategories(),
    items: createSeedItems(),
    locations: createSeedLocations(),
    cleaning: {},
    bringPickedUp: {},
    contacts: [],
  };
}
