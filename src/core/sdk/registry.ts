import { ONLINE_SOURCES, type OnlineSource } from '../types/music';
import { kg } from './kg';
import { kw } from './kw';
import { mg } from './mg';
import { tx } from './tx';
import type { MusicProvider } from './types';
import { wy } from './wy';

const PROVIDERS: Record<OnlineSource, MusicProvider> = { kw, kg, tx, wy, mg };

export function getProvider(source: OnlineSource): MusicProvider {
  return PROVIDERS[source];
}

export const allProviders = (): MusicProvider[] => ONLINE_SOURCES.map(getProvider);
