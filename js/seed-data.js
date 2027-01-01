import { getWorkdayDateString } from './dates.js';
import { DATA_VERSION } from './version.js';

/**
 * Starter machine types, categories, items, and floors for Pantry Route v2.
 *
 * Notice floors live inside `locations` (`kind: 'floor'`) so a future
 * Storage Room (`kind: 'storage'`) fits cleanly into the same data structure.
 */

export const RUN_TYPES = [
  { id: 'morning', label: 'Morning (6:30 AM)', shortLabel: 'Morning' },
  { id: 'finishing', label: 'Finishing (12:00 PM)', shortLabel: 'Finishing' },
];

export const URGENCY_LEVELS = [
  { id: 'now', label: 'Needed now', shortLabel: 'Needed now', rank: 1, tone: 'red' },
  { id: 'next', label: 'Needed next run', shortLabel: 'Next run', rank: 2, tone: 'orange' },
  { id: 'wait', label: 'Can wait', shortLabel: 'Can wait', rank: 3, tone: 'blue' },
];

export function isRoughSnackItem(item) {
  return Boolean(item && item.trackMode === 'rough');
}

export function isMilkItem(item) {
  return Boolean(item && item.tracksExpiration && item.trackMode !== 'rough');
}

export function isChecklistSupplyItem(item) {
  return Boolean(item && !item.tracksExpiration && item.trackMode !== 'rough');
}

export const ROUGH_LEVEL_STEPS = [
  { value: 1, label: 'Full', shortLabel: 'Full', tone: 'green' },
  { value: 0.5, label: 'Half', shortLabel: 'Half', tone: 'blue' },
  { value: 0.25, label: 'Almost out', shortLabel: 'Almost', tone: 'low' },
  { value: 0, label: 'Out', shortLabel: 'OUT', tone: 'plum' },
];

export const BRING_TIMINGS = [
  { id: 'morning', label: 'Morning (6:30 AM)' },
  { id: 'finishing', label: 'Finishing (12:00 PM)' },
];

export const LEVEL_STEPS = [
  { value: 0, label: 'Empty' },
  { value: 0.25, label: '1/4' },
  { value: 0.5, label: '1/2' },
  { value: 0.75, label: '3/4' },
  { value: 1, label: 'Full' },
];

export const FULLNESS_OPTIONS = ['Full', '3/4', '1/2', '1/4'];

export const DEFAULT_TARGET_COUNT = 2;
export const DEFAULT_LOW_LEVEL = 1;
export const DEFAULT_LEVEL_TARGET = 1;
export const DEFAULT_LEVEL_LOW = 0.25;

export const NIO_SUPPLY_ITEM_IDS = [
  'item-powdered-milk',
  'item-french-vanilla',
  'item-chocolate',
  'item-illy-regular',
  'item-illy-decaf',
  'item-la-colombe',
  'item-compass-emblem',
  'item-seattles-best-decaf',
];

export const ESPRESSO_BEAN_ITEM_IDS = [
  'item-illy-regular',
  'item-illy-decaf',
  'item-la-colombe',
  'item-compass-emblem',
];

export const SNACK_ITEM_IDS = [
  'item-snack-beef-steak',
  'item-snack-blue-almond',
  'item-snack-belvita',
  'item-snack-pistachios',
  'item-snack-nutri-grain',
  'item-snack-kind',
  'item-snack-thats-it',
  'item-snack-skinnypop',
  'item-snack-hippeas',
  'item-snack-rold-gold',
];

export const FLAVIA_POD_ITEM_IDS = [
  // Row 1 (left to right)
  'item-flavia-peets-french-roast',
  'item-flavia-alterra-colombia',
  'item-flavia-starbucks-veranda',
  // Row 2 (left to right)
  'item-flavia-alterra-french-vanilla',
  'item-flavia-lavazza-decaf',
  'item-flavia-lavazza-mocha-latte',
  // Row 3 (left to right)
  'item-flavia-bright-chai-spice',
  'item-flavia-bright-lemon',
  'item-flavia-bright-english-breakfast',
  // Row 4
  'item-flavia-cocoa-bliss',
];

export const NESPRESSO_POD_ITEM_IDS = [
  'item-nesp-forte',
  'item-nesp-brazil',
  'item-nesp-finezzo',
  'item-nesp-indonesia',
  'item-nesp-vanilio',
  'item-nesp-ristretto-intenso',
  'item-nesp-decaffeinato',
  'item-nesp-leggero',
  'item-nesp-ristretto',
  'item-nesp-caramelo',
  'item-nesp-colombia',
  'item-nesp-guatemala',
];

export const FLOOR_27_FRONT_DISABLED_ITEM_IDS = [
  'item-plates',
  'item-bowls',
  'item-forks',
  'item-knives',
  'item-spoons',
  'item-stirrers',
  'item-cups',
  'item-lids',
  'item-sleeves',
  'item-illy-regular',
  'item-illy-decaf',
  'item-la-colombe',
  'item-compass-emblem',
  'item-powdered-milk',
  'item-french-vanilla',
  'item-chocolate',
  'item-seattles-best-decaf',
  'item-co2-tank',
  ...FLAVIA_POD_ITEM_IDS,
];

export const FLOOR_27_BACK_DISABLED_ITEM_IDS = [
  'item-co2-tank',
  ...NESPRESSO_POD_ITEM_IDS,
  ...FLAVIA_POD_ITEM_IDS,
  'item-powdered-milk',
  'item-french-vanilla',
  'item-chocolate',
  'item-seattles-best-decaf',
  'item-illy-regular',
  'item-illy-decaf',
  'item-la-colombe',
];

export function createSeedMachineTypes() {
  return [
    {
      id: 'mt-nespresso',
      name: 'Nespresso',
      defaultItemIds: [...NESPRESSO_POD_ITEM_IDS],
    },
    {
      id: 'mt-flavia',
      name: 'Flavia',
      defaultItemIds: [...FLAVIA_POD_ITEM_IDS],
    },
    {
      id: 'mt-nio',
      name: 'NIO',
      defaultItemIds: [...NIO_SUPPLY_ITEM_IDS],
    },
    {
      id: 'mt-dejong',
      name: 'De Jong Duke',
      defaultItemIds: [...NIO_SUPPLY_ITEM_IDS],
    },
    {
      id: 'mt-lacimbali',
      name: 'La Cimbali',
      defaultItemIds: [...ESPRESSO_BEAN_ITEM_IDS],
    },
    {
      id: 'mt-ion',
      name: 'Ion water machine',
      defaultItemIds: ['item-co2-tank'],
    },
  ];
}

export function createSeedCategories() {
  return [
    { id: 'cat-milk', name: 'Milk', requiresMachine: false, requiresEspresso: false },
    { id: 'cat-powders', name: 'Powders', requiresMachine: true, requiresEspresso: false },
    { id: 'cat-espresso', name: 'Espresso beans', requiresMachine: true, requiresEspresso: false },
    { id: 'cat-ground-coffee', name: 'Ground coffee', requiresMachine: true, requiresEspresso: false },
    { id: 'cat-pods', name: 'Pods', requiresMachine: true, requiresEspresso: false },
    { id: 'cat-sugar', name: 'Sugar', requiresMachine: false, requiresEspresso: false },
    { id: 'cat-supplies', name: 'Supplies', requiresMachine: false, requiresEspresso: false },
    { id: 'cat-tableware', name: 'Tableware', requiresMachine: false, requiresEspresso: false },
    { id: 'cat-water', name: 'Water', requiresMachine: true, requiresEspresso: false },
    { id: 'cat-tea', name: 'Tea', requiresMachine: false, requiresEspresso: false },
    { id: 'cat-snacks', name: 'Snacks', requiresMachine: false, requiresEspresso: false },
  ];
}

export function createSeedItems() {
  return [
    // Milk (tracks expiration, Morning, Count with half steps, target 1 / low 0.5)
    {
      id: 'item-whole-milk',
      name: 'Whole',
      categoryId: 'cat-milk',
      unit: 'jugs',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-2pct-milk',
      name: '2%',
      categoryId: 'cat-milk',
      unit: 'jugs',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-skim-milk',
      name: 'Skim',
      categoryId: 'cat-milk',
      unit: 'jugs',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-oat-milk',
      name: 'Silk Oat',
      categoryId: 'cat-milk',
      unit: 'cartons',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-almond-milk',
      name: 'Silk Almond',
      categoryId: 'cat-milk',
      unit: 'cartons',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-soy-milk',
      name: 'Silk Soy',
      categoryId: 'cat-milk',
      unit: 'cartons',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-coconut-milk',
      name: 'Coconut',
      categoryId: 'cat-milk',
      unit: 'cartons',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },
    {
      id: 'item-half-and-half',
      name: 'Half & Half',
      categoryId: 'cat-milk',
      unit: 'cartons',
      trackMode: 'count',
      allowHalfSteps: true,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'morning',
      defaultTarget: 1,
      defaultLowAt: 0.5,
      isExample: false,
    },

    // Powders (Finishing)
    {
      id: 'item-powdered-milk',
      name: 'Milk Powder',
      categoryId: 'cat-powders',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-french-vanilla',
      name: 'French Vanilla',
      categoryId: 'cat-powders',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-chocolate',
      name: 'Chocolate',
      categoryId: 'cat-powders',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Espresso beans (Finishing)
    {
      id: 'item-illy-regular',
      name: 'Illy Regular',
      categoryId: 'cat-espresso',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-illy-decaf',
      name: 'Illy Decaf',
      categoryId: 'cat-espresso',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-la-colombe',
      name: 'La Colombe',
      categoryId: 'cat-espresso',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-compass-emblem',
      name: 'Compass Emblem',
      categoryId: 'cat-espresso',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Ground coffee (Finishing)
    {
      id: 'item-seattles-best-decaf',
      name: "Seattle's Best Decaf",
      categoryId: 'cat-ground-coffee',
      unit: 'bags',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Pods — Flavia 3x3 (fixed left-to-right shelf order)
    ...[
      ['item-flavia-peets-french-roast', "Peet's French Roast"],
      ['item-flavia-alterra-colombia', 'Alterra Colombia'],
      ['item-flavia-starbucks-veranda', 'Starbucks Veranda'],
      ['item-flavia-alterra-french-vanilla', 'Alterra French Vanilla'],
      ['item-flavia-lavazza-decaf', 'Lavazza Decaf'],
      ['item-flavia-lavazza-mocha-latte', 'Lavazza Mocha Latte'],
      ['item-flavia-bright-chai-spice', 'Bright Chai Spice'],
      ['item-flavia-bright-lemon', 'Bright Lemon'],
      ['item-flavia-bright-english-breakfast', 'Bright English Breakfast'],
      ['item-flavia-cocoa-bliss', 'Cocoa Bliss'],
    ].map(([id, name]) => ({
      id,
      name,
      categoryId: 'cat-pods',
      podBrand: 'flavia',
      unit: 'boxes',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    })),

    // Pods — Nespresso Professional (12 flavors, toggled per floor)
    ...[
      ['item-nesp-forte', 'Forte'],
      ['item-nesp-brazil', 'Brazil'],
      ['item-nesp-finezzo', 'Finezzo'],
      ['item-nesp-indonesia', 'Indonesia'],
      ['item-nesp-vanilio', 'Vanilio'],
      ['item-nesp-ristretto-intenso', 'Ristretto Intenso'],
      ['item-nesp-decaffeinato', 'Decaffeinato'],
      ['item-nesp-leggero', 'Leggero'],
      ['item-nesp-ristretto', 'Ristretto'],
      ['item-nesp-caramelo', 'Caramelo'],
      ['item-nesp-colombia', 'Colombia'],
      ['item-nesp-guatemala', 'Guatemala'],
    ].map(([id, name]) => ({
      id,
      name,
      categoryId: 'cat-pods',
      podBrand: 'nespresso',
      unit: 'boxes',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    })),

    // Sugar (Finishing)
    {
      id: 'item-white-sugar',
      name: 'White Sugar',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-splenda',
      name: 'Splenda',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-raw-sugar',
      name: 'Raw Sugar',
      categoryId: 'cat-sugar',
      unit: 'boxes',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Supplies (Finishing)
    {
      id: 'item-stirrers',
      name: 'Stirrers',
      categoryId: 'cat-supplies',
      unit: 'boxes',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-cups',
      name: 'Cups',
      categoryId: 'cat-supplies',
      unit: 'sleeves',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-lids',
      name: 'Lids',
      categoryId: 'cat-supplies',
      unit: 'sleeves',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-sleeves',
      name: 'Sleeves',
      categoryId: 'cat-supplies',
      unit: 'sleeves',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },
    {
      id: 'item-straws',
      name: 'Straws',
      categoryId: 'cat-supplies',
      unit: 'boxes',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Tableware (Finishing, Level)
    {
      id: 'item-plates',
      name: 'Plates',
      categoryId: 'cat-tableware',
      unit: 'packs',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-bowls',
      name: 'Bowls',
      categoryId: 'cat-tableware',
      unit: 'packs',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-forks',
      name: 'Forks',
      categoryId: 'cat-tableware',
      unit: 'boxes',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-knives',
      name: 'Knives',
      categoryId: 'cat-tableware',
      unit: 'boxes',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-spoons',
      name: 'Spoons',
      categoryId: 'cat-tableware',
      unit: 'boxes',
      trackMode: 'level',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },

    // Water (Finishing)
    {
      id: 'item-co2-tank',
      name: 'CO2 Tank',
      categoryId: 'cat-water',
      unit: 'tanks',
      trackMode: 'count',
      allowHalfSteps: false,
      tracksExpiration: false,
      requiresMachine: true,
      bringTiming: 'finishing',
      defaultTarget: 2,
      defaultLowAt: 1,
      isExample: false,
    },

    // Snacks (Finishing, rough count: Full / Half / Almost out / Out + expiration dates; enabled only on 2130 by default)
    {
      id: 'item-snack-beef-steak',
      name: 'Beef Steak',
      categoryId: 'cat-snacks',
      unit: 'packs',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-blue-almond',
      name: 'Blue Almond',
      categoryId: 'cat-snacks',
      unit: 'cans',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-belvita',
      name: 'belVita',
      categoryId: 'cat-snacks',
      unit: 'packs',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-pistachios',
      name: 'Pistachios',
      categoryId: 'cat-snacks',
      unit: 'bags',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-nutri-grain',
      name: 'Nutri-Grain',
      categoryId: 'cat-snacks',
      unit: 'bars',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-kind',
      name: 'KIND Bar',
      categoryId: 'cat-snacks',
      unit: 'bars',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-thats-it',
      name: "That's it. Bar",
      categoryId: 'cat-snacks',
      unit: 'bars',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-skinnypop',
      name: 'SkinnyPop',
      categoryId: 'cat-snacks',
      unit: 'bags',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-hippeas',
      name: 'HIPPEAS',
      categoryId: 'cat-snacks',
      unit: 'bags',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
    {
      id: 'item-snack-rold-gold',
      name: 'Rold Gold',
      categoryId: 'cat-snacks',
      unit: 'bags',
      trackMode: 'rough',
      allowHalfSteps: false,
      tracksExpiration: true,
      requiresMachine: false,
      bringTiming: 'finishing',
      defaultTarget: 1,
      defaultLowAt: 0.25,
      isExample: false,
    },
  ];
}

export function createMachine({
  id,
  name,
  typeId,
  confirmed = false,
  notes = '',
  milkLevelPct = null,
  milkExpirationDate = null,
  usedItemIds = [],
  tasks = [],
}) {
  return {
    id,
    name,
    typeId,
    confirmed,
    notes,
    milkLevelPct,
    milkExpirationDate,
    usedItemIds: [...usedItemIds],
    tasks: tasks.map((t) => ({
      id: t.id,
      name: t.name,
      schedule: t.schedule || 'daily',
      weeklyDay: Number.isFinite(Number(t.weeklyDay)) ? Number(t.weeklyDay) : 5,
      minutes: Number.isFinite(Number(t.minutes)) && Number(t.minutes) > 0 ? Math.floor(Number(t.minutes)) : null,
      startedAt: t.startedAt || null,
      lastDoneAt: t.lastDoneAt || null,
      lastDoneDate: t.lastDoneDate || null,
      lastDoneWeekKey: t.lastDoneWeekKey || null,
      lastDoneMorningDate: t.lastDoneMorningDate || null,
      lastDoneFinishingDate: t.lastDoneFinishingDate || null,
      prevDoneAt: t.prevDoneAt || null,
      prevDoneDate: t.prevDoneDate || null,
      prevDoneWeekKey: t.prevDoneWeekKey || null,
      prevDoneMorningDate: t.prevDoneMorningDate || null,
      prevDoneFinishingDate: t.prevDoneFinishingDate || null,
    })),
  };
}

function makeDeJongMachine(id) {
  return createMachine({
    id,
    name: 'De Jong Duke',
    typeId: 'mt-dejong',
    confirmed: false,
    usedItemIds: [...NIO_SUPPLY_ITEM_IDS],
    tasks: [
      {
        id: `${id}-rinse`,
        name: 'Daily rinse',
        schedule: 'twice_daily',
        weeklyDay: 5,
        minutes: null,
      },
      {
        id: `${id}-brewer`,
        name: 'Brewer cleaning',
        schedule: 'weekly',
        weeklyDay: 5,
        minutes: null,
      },
    ],
  });
}

function makeAlwaysBringNioInventory() {
  const inv = {};
  for (const itemId of NIO_SUPPLY_ITEM_IDS) {
    inv[itemId] = {
      activeCount: null,
      activeTarget: DEFAULT_TARGET_COUNT,
      activeLowAt: DEFAULT_LOW_LEVEL,
      reserveEnabled: false,
      reserveCount: null,
      reserveTarget: DEFAULT_TARGET_COUNT,
      reserveLowAt: DEFAULT_LOW_LEVEL,
      alwaysBring: true,
      alwaysBringQty: 1,
      alertSnoozedWorkday: null,
    };
  }
  return inv;
}

/**
 * Returns preloaded v2 machines, notes, and inventory flags for known starter floor IDs.
 * Used both for fresh v2 installs and when upgrading v1 floors that have no machines yet.
 */
export function getStarterFloorPresets(locId) {
  switch (locId) {
    case 'loc-27':
      return {
        hasFruitCheck: false,
        cleanTimerMinutes: 0,
        espressoPowderSchedule: 'daily',
        disabledItemIds: [...FLOOR_27_FRONT_DISABLED_ITEM_IDS],
        machines: [
          createMachine({
            id: 'mach-27-1',
            name: 'Nespresso',
            typeId: 'mt-nespresso',
            confirmed: false,
            usedItemIds: [...NESPRESSO_POD_ITEM_IDS],
            tasks: [
              {
                id: 'mach-27-1-clean',
                name: 'Daily cleaning',
                schedule: 'daily',
                weeklyDay: 5,
                minutes: 30,
              },
            ],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-27-back':
      return {
        hasFruitCheck: false,
        cleanTimerMinutes: 0,
        espressoPowderSchedule: 'last_run',
        disabledItemIds: [...FLOOR_27_BACK_DISABLED_ITEM_IDS],
        machines: [
          createMachine({
            id: 'mach-27-back-1',
            name: 'Coffee machine',
            typeId: 'mt-lacimbali',
            confirmed: false,
            usedItemIds: ['item-compass-emblem'],
            tasks: [],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-28':
      return {
        hasFruitCheck: false,
        cleanTimerMinutes: 0,
        machines: [
          createMachine({
            id: 'mach-28-1',
            name: 'La Cimbali',
            typeId: 'mt-lacimbali',
            confirmed: false,
            usedItemIds: [...ESPRESSO_BEAN_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-21-2100':
      return {
        machines: [
          createMachine({
            id: 'mach-2100-1',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-21-2130':
      return {
        machines: [
          createMachine({
            id: 'mach-2130-1',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-21-2140':
      return {
        machines: [
          createMachine({
            id: 'mach-2140-1',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
          createMachine({
            id: 'mach-2140-2',
            name: 'NIO',
            typeId: 'mt-nio',
            confirmed: false,
            usedItemIds: [...NIO_SUPPLY_ITEM_IDS],
          }),
        ],
        notes: 'Check only. Fill if needed. Best done in the morning when the floor is empty.',
        inventory: {},
      };
    case 'loc-19':
      return {
        espressoPowderSchedule: 'weekly',
        machines: [
          makeDeJongMachine('mach-19-1'),
          createMachine({
            id: 'mach-19-2',
            name: 'Nespresso',
            typeId: 'mt-nespresso',
            confirmed: false,
            usedItemIds: [...NESPRESSO_POD_ITEM_IDS],
          }),
          createMachine({
            id: 'mach-19-3',
            name: 'Ion water machine',
            typeId: 'mt-ion',
            confirmed: false,
            usedItemIds: ['item-co2-tank'],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-17':
      return {
        espressoPowderSchedule: 'weekly',
        machines: [
          makeDeJongMachine('mach-17-1'),
          createMachine({
            id: 'mach-17-2',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-16':
      return {
        espressoPowderSchedule: 'weekly',
        machines: [
          makeDeJongMachine('mach-16-1'),
          createMachine({
            id: 'mach-16-2',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: {},
      };
    case 'loc-14':
      return {
        espressoPowderSchedule: 'last_run',
        machines: [
          createMachine({
            id: 'mach-14-1',
            name: 'NIO',
            typeId: 'mt-nio',
            confirmed: false,
            usedItemIds: [...NIO_SUPPLY_ITEM_IDS],
          }),
          createMachine({
            id: 'mach-14-2',
            name: 'Flavia',
            typeId: 'mt-flavia',
            confirmed: false,
            usedItemIds: [...FLAVIA_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: makeAlwaysBringNioInventory(),
      };
    case 'loc-13':
      return {
        espressoPowderSchedule: 'last_run',
        machines: [
          createMachine({
            id: 'mach-13-1',
            name: 'NIO',
            typeId: 'mt-nio',
            confirmed: false,
            usedItemIds: [...NIO_SUPPLY_ITEM_IDS],
          }),
          createMachine({
            id: 'mach-13-2',
            name: 'Nespresso',
            typeId: 'mt-nespresso',
            confirmed: false,
            usedItemIds: [...NESPRESSO_POD_ITEM_IDS],
          }),
        ],
        notes: '',
        inventory: makeAlwaysBringNioInventory(),
      };
    default:
      return { espressoPowderSchedule: 'daily', machines: [], notes: '', inventory: {} };
  }
}

export function createLocation({
  id,
  name,
  kind = 'floor',
  active = true,
  inactiveNote = '',
  needsCart = 'unsure',
  hasFruitCheck = false,
  cleanTimerMinutes = 0,
  espressoPowderSchedule = 'daily',
  disabledItemIds = [],
  enabledItemIds = [],
  machines = [],
  notes = '',
  inventory = {},
  reminders = [],
}) {
  const validSchedule =
    espressoPowderSchedule === 'last_run' || espressoPowderSchedule === 'weekly'
      ? espressoPowderSchedule
      : 'daily';
  return {
    id,
    kind,
    name,
    active,
    inactiveNote,
    needsCart,
    hasFruitCheck: Boolean(hasFruitCheck),
    cleanTimerMinutes: Number(cleanTimerMinutes) || 0,
    espressoPowderSchedule: validSchedule,
    notes,
    notesUpdatedAt: null,
    lastCheckedAt: null,
    enabledItemIds: Array.isArray(enabledItemIds) ? [...enabledItemIds] : [],
    disabledItemIds: Array.isArray(disabledItemIds) ? [...disabledItemIds] : [],
    machines,
    inventory,
    reminders: Array.isArray(reminders) ? reminders : [],
    expirations: [],
  };
}

export function createSeedLocations() {
  const starterFloors = [
    { id: 'loc-27', name: '27 - Front', active: true },
    { id: 'loc-27-back', name: '27 - Back', active: true },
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

  return starterFloors.map((floor) => {
    const preset = getStarterFloorPresets(floor.id);
    const disabledSet = new Set(preset.disabledItemIds || []);
    if (floor.id !== 'loc-21-2130') {
      disabledSet.add('item-skim-milk');
      for (const snackId of SNACK_ITEM_IDS) disabledSet.add(snackId);
    }
    if (floor.id !== 'loc-21-2140') disabledSet.add('item-coconut-milk');
    if (floor.id !== 'loc-21-2100') disabledSet.add('item-straws');
    return createLocation({
      ...floor,
      hasFruitCheck: false,
      cleanTimerMinutes: 0,
      espressoPowderSchedule: preset.espressoPowderSchedule || 'daily',
      disabledItemIds: Array.from(disabledSet),
      machines: preset.machines,
      notes: preset.notes,
      inventory: preset.inventory,
    });
  });
}

export function createInitialData(now = new Date()) {
  return {
    dataVersion: DATA_VERSION,
    createdAt: now.toISOString(),
    lastBackupAt: null,
    settings: {
      expiringSoonDays: 3,
      alwaysShowWeeklyClean: false,
      alwaysShowFridayReserve: false,
      minimalFloorView: true,
      themeMode: 'dark',
    },
    machineTypes: createSeedMachineTypes(),
    categories: createSeedCategories(),
    items: createSeedItems(),
    locations: createSeedLocations(),
    floorRuns: {},
    lastWorkdayDate: getWorkdayDateString(now),
    cleaning: {},
    bringPickedUp: {},
    contacts: [],
    notes: [],
    quickLog: [],
    actionHistory: [],
    fullyOutOfStockItemIds: [],
  };
}
