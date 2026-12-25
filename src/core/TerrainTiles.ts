import type { TerrainDemSpec } from 'places-shared/map';
import { rasterTilePreset } from 'places-shared/overlay';

const MAPTERHORN_ATTRIBUTION = '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>';

export const TERRAIN_TILES: Readonly<Record<string, TerrainDemSpec>> = {
  aws: {
    tiles: ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 15,
    attribution: 'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a>',
    fetchDirectly: true,
  },
  mapterhorn: {
    tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
    encoding: 'terrarium',
    tileSize: 512,
    maxzoom: 16,
    attribution: MAPTERHORN_ATTRIBUTION,
    fetchDirectly: true,
  },
};

export const MAPTERHORN_IMAGERY = rasterTilePreset({
  id: 'mapterhorn-imagery',
  provider: 'environment',
  description: 'True-color imagery beneath map labels',
  url: () => 'https://tiles.mapterhorn.com/imagery/{z}/{x}/{y}.webp',
  tileSize: 512,
  attribution: MAPTERHORN_ATTRIBUTION,
});
