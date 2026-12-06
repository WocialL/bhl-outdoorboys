import { describe, expect, it } from 'vitest';
import { circlePolygon } from './geometry';

describe('mobile map geometry', () => {
  it('creates a closed GeoJSON circle with a configurable number of points', () => {
    const feature = circlePolygon({ lat: 52.3, lng: 20.56 }, 250, 12);
    const ring = feature.geometry.coordinates[0];

    expect(feature).toMatchObject({ type: 'Feature', properties: {}, geometry: { type: 'Polygon' } });
    expect(ring).toHaveLength(13);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring[0][0]).toBeCloseTo(20.56 + 250 / (111_320 * Math.cos((52.3 * Math.PI) / 180)), 6);
    expect(ring[0][1]).toBeCloseTo(52.3, 6);
  });

  it('uses 64 steps by default and supports zero-radius points', () => {
    const feature = circlePolygon({ lat: 0, lng: 0 }, 0);
    const ring = feature.geometry.coordinates[0];
    expect(ring).toHaveLength(65);
    expect(ring.every(([lng, lat]) => lng === 0 && lat === 0)).toBe(true);
  });
});
