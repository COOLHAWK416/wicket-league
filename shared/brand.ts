/** Defaults for the product's identity. An admin can change these in Settings without touching code. */
export interface Brand { name: string; short: string; headline: string; subtitle: string; support: string; lime: string; gold: string }
export const BRAND: Brand = {
  name: 'Wicket League', short: 'WL', headline: 'BUILD YOUR TEAM. OWN THE IPL.', subtitle: 'Your league. Your auction. Your championship.',
  support: 'support@example.com', lime: '#B7F34A', gold: '#F5C451',
};
