// Vessels and locations. Every number here was tuned against refs/ (see refs/OBSERVATIONS.md).

export const VESSELS = {
  fishing: {
    name: 'Wooden fishing boat', short: 'Fishing boat',
    L: 13, B: 3.8, T: 1.1, free: 1.3, maxSpeed: 4.6, accel: 6, turn: 0.16, yawLag: 1.6,
    heaveT: 2.2, pitchT: 2.4, rollT: 3.0, damp: 0.32, turnHeel: 0.05, windHeel: 0.02,
    sail: false, engine: 'diesel', creak: 1.0, wakeScale: 1.0, sprayScale: 1.0, mapSize: 420,
  },
  yacht: {
    name: 'Classic sailing yacht', short: 'Sailing yacht',
    L: 15, B: 4.2, T: 2.2, free: 1.2, maxSpeed: 4.4, accel: 10, turn: 0.13, yawLag: 1.8,
    heaveT: 2.6, pitchT: 2.6, rollT: 3.4, damp: 0.3, turnHeel: 0.03, windHeel: 0.24,
    sail: true, engine: null, creak: 0.35, wakeScale: 0.8, sprayScale: 0.7, mapSize: 420,
  },
  tallship: {
    name: 'Three-masted tall ship', short: 'Tall ship',
    L: 52, B: 10, T: 4.2, free: 3.4, maxSpeed: 5.2, accel: 26, turn: 0.055, yawLag: 4.5,
    heaveT: 5.0, pitchT: 5.5, rollT: 7.0, damp: 0.28, turnHeel: 0.07, windHeel: 0.07,
    sail: true, engine: null, creak: 1.6, wakeScale: 1.2, sprayScale: 1.6, mapSize: 900,
  },
  launch: {
    name: 'Sleek motor launch', short: 'Motor launch',
    L: 11, B: 3.2, T: 0.8, free: 1.2, maxSpeed: 15, accel: 4.5, turn: 0.32, yawLag: 0.8,
    heaveT: 1.2, pitchT: 1.4, rollT: 1.8, damp: 0.42, turnHeel: -0.022, windHeel: 0,
    sail: false, engine: 'v8', creak: 0, wakeScale: 1.5, sprayScale: 1.2, mapSize: 900, planing: true,
  },
  liner: {
    name: 'Ocean liner', short: 'Ocean liner',
    L: 230, B: 30, T: 9, free: 14, maxSpeed: 11, accel: 90, turn: 0.012, yawLag: 14,
    heaveT: 11, pitchT: 12, rollT: 18, damp: 0.25, turnHeel: 0.12, windHeel: 0,
    sail: false, engine: 'turbine', creak: 0, wakeScale: 1.0, sprayScale: 4.5, mapSize: 2400,
  },
};

// Water colours are "body" colours (what light scattered back from inside the water looks like), linear-ish sRGB hex.
export const LOCATIONS = {
  tropical: {
    name: 'Tropical lagoon', short: 'Tropical lagoon',
    deep: 0x05405e, shallow: 0x2fd6c6, sand: 0xf2e6c8, absorb: 0.16, scatter: 0x1f8f9a,
    swell: [{ L: 85, A: 0.176, dir: 20 }, { L: 46, A: 0.088, dir: 45 }],
    wind: [3, 7], squallChance: 0.35, calmChance: 0.35,
    haze: 0.00011, hazeTint: 0xffffff, cloud: 0.42, sunTint: 0xffffff, skyTint: 0xffffff,
    land: 'tropical', islandChance: 0.6, sandbarChance: 0.45,
  },
  med: {
    name: 'Mediterranean coast', short: 'Mediterranean',
    deep: 0x1e2c38, shallow: 0x1d8aa6, sand: 0xd9cdb4, absorb: 0.09, scatter: 0x183e66,
    swell: [{ L: 60, A: 0.165, dir: 10 }, { L: 34, A: 0.077, dir: -25 }],
    wind: [3, 8], squallChance: 0.15, calmChance: 0.35,
    haze: 0.00016, hazeTint: 0xdfe6ff, cloud: 0.36, sunTint: 0xfff6ee, skyTint: 0xf2f6ff,
    land: 'med', islandChance: 0.62, sandbarChance: 0.05,
  },
  india: {
    name: 'Indian coast', short: 'Indian coast',
    deep: 0x2e3234, shallow: 0x6a6a52, sand: 0xc9ad84, absorb: 0.35, scatter: 0x5a4a32,
    swell: [{ L: 72, A: 0.231, dir: 0 }, { L: 40, A: 0.11, dir: 30 }],
    wind: [2, 7], squallChance: 0.4, calmChance: 0.35,
    haze: 0.00026, hazeTint: 0xffe2bd, cloud: 0.36, sunTint: 0xffe6c8, skyTint: 0xfff0e0,
    land: 'india', islandChance: 0.6, sandbarChance: 0.25,
  },
  atlantic: {
    name: 'North Atlantic', short: 'North Atlantic',
    deep: 0x1c2c32, shallow: 0x3b6159, sand: 0xa89c86, absorb: 0.22, scatter: 0x2a4448,
    swell: [{ L: 135, A: 0.578, dir: 0 }, { L: 82, A: 0.275, dir: 25 }],
    wind: [6, 12], squallChance: 0.55, calmChance: 0.1,
    haze: 0.00016, hazeTint: 0xdde6f0, cloud: 0.55, sunTint: 0xfff0e2, skyTint: 0xdfe6f2,
    land: 'atlantic', islandChance: 0.6, sandbarChance: 0.05,
  },
  fjord: {
    name: 'Norwegian fjord', short: 'Norwegian fjord',
    deep: 0x1a3a32, shallow: 0x3a5a48, sand: 0x7c7466, absorb: 0.25, scatter: 0x2a4a3a,
    swell: [{ L: 26, A: 0.014, dir: 0 }, { L: 14, A: 0.007, dir: 40 }],
    wind: [0.6, 3], squallChance: 0.2, calmChance: 0.85,
    haze: 0.00022, hazeTint: 0xc8d4e4, cloud: 0.4, sunTint: 0xfff2e2, skyTint: 0xeef2fa,
    land: 'fjord', islandChance: 0, sandbarChance: 0,
  },
};

export const VESSEL_KEYS = Object.keys(VESSELS);
export const LOCATION_KEYS = Object.keys(LOCATIONS);
