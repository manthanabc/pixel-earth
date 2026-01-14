export const CONFIG = {
    CHUNK_SIZE: 16,
    CHUNK_HEIGHT: 256,
    RENDER_DISTANCE: 20, // Increased for vaster views
    SEA_LEVEL: 30,
    NOISE_SCALE: 0.005,
    BLOCK_SIZE: 1,
    SEED: 12345 // Fixed seed for consistent terrain across workers
};

export const BLOCK_TYPES = {
    AIR: 0,
    GRASS: 1,
    DIRT: 2,
    STONE: 3,
    SAND: 4,
    WATER: 5,
    WOOD: 6,
    LEAVES: 7,
    COBBLESTONE: 8,
    PLANKS: 9,
    SNOW: 10,
    CACTUS: 11,
    SANDSTONE: 12,
    ICE: 13,
    BEDROCK: 14,
    TALL_GRASS: 15,
    RED_FLOWER: 16,
    YELLOW_FLOWER: 17,
    DEAD_BUSH: 18,
    COAL_ORE: 19,
    IRON_ORE: 20,
    GOLD_ORE: 21,
    // City Blocks
    CONCRETE: 22,
    ASPHALT: 23,
    BRICK: 24,
    GLASS: 25,
    ROOF: 26,
    // Landuse Ground Types
    GRASS_RESIDENTIAL: 27,
    GROUND_COMMERCIAL: 28,
    GROUND_INDUSTRIAL: 29,
    GROUND_CEMETERY: 30,
    GROUND_SPORT: 31,
    // Props
    LAMP: 32,
    // Additional Materials
    PLASTER: 33, // White/Beige
    METAL_BLOCK: 34 // Silver/Grey
};

// Colors for vertex coloring (R, G, B)
export const BLOCK_COLORS = {
    [BLOCK_TYPES.GRASS]: [0.35, 0.65, 0.35],
    [BLOCK_TYPES.DIRT]: [0.55, 0.40, 0.25],
    [BLOCK_TYPES.STONE]: [0.5, 0.5, 0.5],
    [BLOCK_TYPES.SAND]: [0.95, 0.85, 0.65],
    [BLOCK_TYPES.WATER]: [0.2, 0.5, 0.8],
    [BLOCK_TYPES.WOOD]: [0.4, 0.3, 0.2],
    [BLOCK_TYPES.LEAVES]: [0.25, 0.5, 0.2],
    [BLOCK_TYPES.COBBLESTONE]: [0.42, 0.42, 0.42],
    [BLOCK_TYPES.PLANKS]: [0.65, 0.49, 0.32],
    [BLOCK_TYPES.SNOW]: [0.95, 0.95, 1.0],
    [BLOCK_TYPES.CACTUS]: [0.2, 0.6, 0.2],
    [BLOCK_TYPES.SANDSTONE]: [0.85, 0.75, 0.55],
    [BLOCK_TYPES.ICE]: [0.6, 0.8, 0.95],
    [BLOCK_TYPES.BEDROCK]: [0.1, 0.1, 0.1],
    [BLOCK_TYPES.TALL_GRASS]: [0.3, 0.6, 0.3],
    [BLOCK_TYPES.RED_FLOWER]: [0.9, 0.1, 0.1],
    [BLOCK_TYPES.YELLOW_FLOWER]: [0.9, 0.9, 0.1],
    [BLOCK_TYPES.DEAD_BUSH]: [0.4, 0.3, 0.2],
    [BLOCK_TYPES.COAL_ORE]: [0.25, 0.25, 0.25],
    [BLOCK_TYPES.IRON_ORE]: [0.65, 0.55, 0.5],
    [BLOCK_TYPES.GOLD_ORE]: [0.85, 0.75, 0.3],
    // City Colors
    [BLOCK_TYPES.CONCRETE]: [0.7, 0.7, 0.7],
    [BLOCK_TYPES.ASPHALT]: [0.15, 0.15, 0.18], // Darker asphalt
    [BLOCK_TYPES.BRICK]: [0.6, 0.3, 0.2],
    [BLOCK_TYPES.GLASS]: [0.6, 0.8, 1.0], // More blueish
    [BLOCK_TYPES.ROOF]: [0.4, 0.2, 0.15],
    // Landuse Colors
    [BLOCK_TYPES.GRASS_RESIDENTIAL]: [0.4, 0.55, 0.35], // Manicured grass
    [BLOCK_TYPES.GROUND_COMMERCIAL]: [0.65, 0.65, 0.67], // Paved/Urban
    [BLOCK_TYPES.GROUND_INDUSTRIAL]: [0.5, 0.45, 0.45], // Dirty concrete
    [BLOCK_TYPES.GROUND_CEMETERY]: [0.3, 0.45, 0.3], // Dark Green
    [BLOCK_TYPES.GROUND_SPORT]: [0.8, 0.4, 0.3], // Clay/Track color
    // Props
    [BLOCK_TYPES.LAMP]: [1.0, 0.9, 0.6], // Warm light
    // Additional Materials
    [BLOCK_TYPES.PLASTER]: [0.9, 0.88, 0.82], // Off-white/Beige
    [BLOCK_TYPES.METAL_BLOCK]: [0.65, 0.7, 0.75] // Metallic Grey
};

export const BIOME_COLORS = {
    PLAINS: {
        fog: [0.75, 0.85, 0.95],
        sky: [0.5, 0.7, 1.0]
    },
    FOREST: {
        fog: [0.7, 0.78, 0.75], // Slightly greenish haze
        sky: [0.5, 0.7, 0.95]
    },
    DESERT: {
        fog: [0.85, 0.8, 0.65], // Dusty
        sky: [0.6, 0.7, 0.9]
    },
    SNOW: {
        fog: [0.85, 0.9, 0.95], // Cold/Misty
        sky: [0.6, 0.75, 1.0]
    }
};

export function isFoliage(type) {
    return type === BLOCK_TYPES.TALL_GRASS || 
           type === BLOCK_TYPES.RED_FLOWER || 
           type === BLOCK_TYPES.YELLOW_FLOWER || 
           type === BLOCK_TYPES.DEAD_BUSH;
}

export function isSolid(type) {
    return type !== BLOCK_TYPES.AIR && 
           type !== BLOCK_TYPES.WATER && 
           !isFoliage(type);
}
