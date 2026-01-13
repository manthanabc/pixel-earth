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
    // Base terrain noise
    let noiseVal = noise2D(wx * CONFIG.NOISE_SCALE, wz * CONFIG.NOISE_SCALE);
    noiseVal += 0.5 * noise2D(wx * CONFIG.NOISE_SCALE * 2, wz * CONFIG.NOISE_SCALE * 2);
    noiseVal += 0.25 * noise2D(wx * CONFIG.NOISE_SCALE * 4, wz * CONFIG.NOISE_SCALE * 4);
    noiseVal /= (1 + 0.5 + 0.25);
    
    let height = Math.floor((noiseVal + 1) * 0.5 * 60) + 10;

    // River generation
    // Use wider scale for rivers
    const rNoise = riverNoise(wx * 0.003, wz * 0.003);
    const riverVal = Math.abs(rNoise);
    const riverWidth = 0.04; 

    if (riverVal < riverWidth) {
        // Carve river
        // Smooth transition
        const t = riverVal / riverWidth; // 0 (center) to 1 (edge)
        const depth = CONFIG.SEA_LEVEL - 5; // River bed depth
        
        // Lerp from river bed to current height
        // We use smoothstep-like curve for banks
        const bankFactor = t * t * (3 - 2 * t);
        
        // If original height is already low (ocean), don't raise it!
        // Only carve if height is above river bed
        if (height > depth) {
            height = depth + (height - depth) * bankFactor;
        }
    }

    return Math.floor(height);
}

export function getBiome(wx, wz) {
    // Biome parameters
    const temperature = temperatureNoise(wx * 0.002, wz * 0.002); 
    const humidity = humidityNoise(wx * 0.002, wz * 0.002);

    if (temperature < -0.3) return 'SNOW'; // Tundra / Ice Plains
    if (temperature > 0.4 && humidity < 0.1) return 'DESERT';
    if (humidity > 0.3) return 'FOREST';
    return 'PLAINS';
}
