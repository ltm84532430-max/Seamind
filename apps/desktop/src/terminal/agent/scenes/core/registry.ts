import { rio } from '../rio/adapter';
import { losAngeles } from '../los-angeles/config/preset';
export const worlds = { 'dither-rio-3d': rio, 'los-angeles-3d': losAngeles };
export function isWorld(id?: string): id is keyof typeof worlds {
  return !!id && Object.hasOwn(worlds, id);
}
