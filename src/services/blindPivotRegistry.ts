import type { TasteProfileV2, Track } from '@shared/types';

type CatalogProvider = () => Track[];
type BlindPivotResult = { nextBlind: Track; queue: Track[] } | null;
type BlindPivotHandler = (
  rejected: Track,
  trackStats: TasteProfileV2['trackStats'],
) => BlindPivotResult;

let catalogProvider: CatalogProvider | null = null;
let pivotHandler: BlindPivotHandler | null = null;

export function registerBlindCatalogProvider(provider: CatalogProvider): void {
  catalogProvider = provider;
}

export function getRegisteredBlindCatalog(): Track[] {
  return catalogProvider ? catalogProvider() : [];
}

export function clearBlindCatalogProvider(): void {
  catalogProvider = null;
}

export function registerBlindPivotHandler(handler: BlindPivotHandler): void {
  pivotHandler = handler;
}

export function invokeBlindPivot(
  rejected: Track,
  trackStats: TasteProfileV2['trackStats'],
): BlindPivotResult {
  return pivotHandler ? pivotHandler(rejected, trackStats) : null;
}
