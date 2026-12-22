import type { VeloAPI } from '../shared/types';

declare global {
  interface Window {
    velo: VeloAPI;
  }
}

export {};
