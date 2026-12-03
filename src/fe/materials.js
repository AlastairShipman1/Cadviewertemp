// Typical (characteristic / mean) properties. E and strength in MPa, density kg/m^3.
// kdef: creep factor for long-term deflection (Eurocode 5, service class 1). Strength is a
// characteristic bending strength (wood products) or yield (metals): divide by a safety factor.
export const MATERIALS = {
  mdf:        { name: 'MDF',                 E: 3000,   nu: 0.25, rho: 750,  strength: 25,  kdef: 2.25, color: 0xd9cfb8 },
  ply:        { name: 'Birch plywood',       E: 7500,   nu: 0.3,  rho: 680,  strength: 40,  kdef: 0.8,  color: 0xe3cfa3 },
  chipboard:  { name: 'Chipboard (P2)',      E: 2500,   nu: 0.25, rho: 650,  strength: 11,  kdef: 2.25, color: 0xd8c9a6 },
  pine:       { name: 'Softwood (C24)',      E: 11000,  nu: 0.3,  rho: 450,  strength: 24,  kdef: 0.6,  color: 0xe8cf98 },
  oak:        { name: 'Oak (D30)',           E: 11000,  nu: 0.3,  rho: 700,  strength: 30,  kdef: 0.6,  color: 0xc79f6a },
  hardboard:  { name: 'Hardboard',           E: 4000,   nu: 0.3,  rho: 950,  strength: 30,  kdef: 2.25, color: 0x9b9382 },
  steel:      { name: 'Steel (S275)',        E: 210000, nu: 0.3,  rho: 7850, strength: 275, kdef: 0,    color: 0x5b6168 },
  aluminium:  { name: 'Aluminium (6063)',    E: 69000,  nu: 0.33, rho: 2700, strength: 160, kdef: 0,    color: 0xb9c0c8 },
};
export const MATERIAL_KEYS = Object.keys(MATERIALS);
