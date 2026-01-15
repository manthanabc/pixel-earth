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
    // Base Sea Level
    let height = CONFIG.SEA_LEVEL;
    
    // Scale for terrain features
    const scale = 0.002;
    
    // Continental / Base noise (Large features)
    const baseNoise = noise2D(wx * scale, wz * scale);
    
    // Mountain/Hill noise
    const mountainNoise = noise2D(wx * scale * 2, wz * scale * 2);
    
    // Detail noise
    const detail = noise2D(wx * 0.01, wz * 0.01);
    
    // Biome-like influence (simplified)
    // 0 = Plains/Water, 1 = Hills/Mountains
    let elevationFactor = (baseNoise + 1) / 2; // 0..1
    
    // Sharpen mountains
    elevationFactor = Math.pow(elevationFactor, 1.5);
    
    // Calculate final height offset
    let offset = 0;
    
    if (elevationFactor < 0.3) {
        // Water/Beach/Plains
        offset = baseNoise * 2; // +/- 2 blocks
    } else if (elevationFactor < 0.6) {
        // Hills
        offset = 5 + (mountainNoise * 10);
    } else {
        // Mountains
        offset = 15 + (mountainNoise * 30) + (detail * 2);
    }
    
    // Smooth transition for City (Flatness)
    // In a full game, we'd check if we are in a 'City Biome' or near OSM features.
    // For now, let's keep it relatively interesting but not too crazy to break OSM placement 
    // if OSM features don't have absolute elevation.
    // However, OSM features usually use 'getElevation' which hits the external API or this function.
    // If they hit this function, they will follow the terrain.
    
    // Make it flatter (scaling down) to be safer for buildings if no real elevation data
    // offset *= 0.5; 

    height += offset;

    // Ensure we don't go below bedrock (though SEA_LEVEL is 30)
    return Math.max(1, Math.floor(height));
}

export function getBiome(wx, wz) {
    const t = temperatureNoise(wx * 0.001, wz * 0.001); // -1 to 1
    const h = humidityNoise(wx * 0.001, wz * 0.001); // -1 to 1

    if (t < -0.5) return 'SNOW';
    if (t > 0.5 && h < -0.5) return 'DESERT';
    if (h > 0.5) return 'FOREST';
    return 'PLAINS';
}
