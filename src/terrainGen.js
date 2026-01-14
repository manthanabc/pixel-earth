import { createNoise2D, createNoise3D } from 'simplex-noise';
import { CONFIG } from './config.js';
import { createSeededRandom } from './utils/seededRandom.js';

// Initialize generators with global seed
const rng = createSeededRandom(CONFIG.SEED);
export const noise2D = createNoise2D(rng);
export const noise3D = createNoise3D(rng); 
export const treeNoise = createNoise2D(rng);

// Biome noise with specific offsets/seeds
const tempRng = createSeededRandom(CONFIG.SEED + 123);
export const temperatureNoise = createNoise2D(tempRng);

const humRng = createSeededRandom(CONFIG.SEED + 456);
export const humidityNoise = createNoise2D(humRng);

const riverRng = createSeededRandom(CONFIG.SEED + 789);
export const riverNoise = createNoise2D(riverRng);

export function calculateHeight(wx, wz) {
    // For city visualization/satellite mode, we want a flat terrain (at sea level)
    // to allow OSM buildings to sit nicely.
    // We can add very subtle noise just to avoid Z-fighting or looking too artificial
    // outside the city, but effectively flat.
    
    // Base height = Sea Level
    let height = CONFIG.SEA_LEVEL;
    
    // Very subtle noise (+/- 1 block)
    const n = noise2D(wx * 0.01, wz * 0.01);
    height += n * 1; 

    return Math.floor(height);
}

export function getBiome(wx, wz) {
    // Return PLAINS mostly for city
    return 'PLAINS';
}
