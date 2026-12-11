export const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

export const UNIT_TYPES = {
  spear: {
    name: "长枪兵",
    glyph: "枪",
    role: "infantry",
    price: 50,
    description: "五米长枪 · 盾 · 短剑",
    hp: 95,
    speed: 3.15,
    armor: 0.16,
    shield: 0.24,
    meleeRange: 4.8,
    damage: 13,
    attackInterval: 0.92
  },
  sword: {
    name: "刀盾兵",
    glyph: "刀",
    role: "infantry",
    price: 72,
    description: "重甲 · 盾 · 刀",
    hp: 178,
    speed: 3,
    armor: 0.46,
    shield: 0.19,
    meleeRange: 1.45,
    damage: 24,
    attackInterval: 0.72
  },
  archer: {
    name: "弓兵",
    glyph: "弓",
    role: "archer",
    price: 56,
    description: "四十支箭 · 射程百米",
    hp: 68,
    speed: 3.35,
    armor: 0.08,
    shield: 0.05,
    meleeRange: 1.35,
    damage: 9,
    attackInterval: 1.1,
    rangedRange: 100,
    ammo: 40,
    arrowDamage: 19,
    arrowInterval: 2.1,
    projectileSpeed: 48
  },
  lancer: {
    name: "枪骑兵",
    glyph: "骑",
    role: "cavalry",
    price: 116,
    description: "长枪冲锋 · 刀盾",
    hp: 132,
    speed: 6.65,
    armor: 0.25,
    shield: 0.13,
    meleeRange: 4.3,
    damage: 18,
    chargeDamage: 48,
    attackInterval: 0.85,
    horse: true
  },
  horsearcher: {
    name: "弓骑兵",
    glyph: "骠",
    role: "cavalry",
    price: 138,
    description: "四十支箭 · 骑射游斗",
    hp: 106,
    speed: 6.25,
    armor: 0.18,
    shield: 0.09,
    meleeRange: 1.5,
    damage: 12,
    attackInterval: 0.95,
    rangedRange: 72,
    ammo: 40,
    arrowDamage: 12,
    arrowInterval: 2.4,
    projectileSpeed: 43,
    horse: true
  }
};

export const DEFAULT_ROSTER = {
  spear: 8,
  sword: 4,
  archer: 6,
  lancer: 2,
  horsearcher: 1
};
