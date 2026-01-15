import { CONFIG, BLOCK_TYPES, BLOCK_COLORS } from '../config.js';
import { 
    calculateHeight, 
    getBiome, 
    noise3D, 
    treeNoise, 
    temperatureNoise, 
    humidityNoise 
} from '../terrainGen.js';

// Cache for generated chunk data
const chunkCache = new Map();

// Cached elevation data (received from main thread)
// REMOVED global cachedElevation in favor of per-request regionHeightMap

self.onmessage = (e) => {
    const { type, x, z, modifications, osmFeatures, regionHeightMap } = e.data;
    
    if (type === 'generate') {
        const result = generateChunkMesh(x, z, modifications, osmFeatures, regionHeightMap);
        
        // Create a copy of the block data to send to main thread
        const blockData = new Uint8Array(result.blockData);

        self.postMessage({
            ...result,
            blockData
        }, [
            result.solid.positions.buffer,
            result.solid.normals.buffer,
            result.solid.indices.buffer,
            result.solid.colors.buffer,
            result.water.positions.buffer,
            result.water.normals.buffer,
            result.water.indices.buffer,
            result.water.colors.buffer,
            result.leaves.positions.buffer,
            result.leaves.normals.buffer,
            result.leaves.indices.buffer,
            result.leaves.colors.buffer,
            result.foliage.positions.buffer,
            result.foliage.normals.buffer,
            result.foliage.indices.buffer,
            result.foliage.colors.buffer,
            result.lamp.positions.buffer,
            result.lamp.normals.buffer,
            result.lamp.indices.buffer,
            result.lamp.colors.buffer,
            blockData.buffer
        ]);
    } else if (type === 'updateBlock') {
        const { x, z, localX, localY, localZ, blockType } = e.data;
        updateBlock(x, z, localX, localY, localZ, blockType);
    } else if (type === 'syncMods') {
        const { x, z, modifications } = e.data;
        if (modifications) {
            const data = getChunkData(x, z);
            for (const idx in modifications) {
                data[idx] = modifications[idx];
            }
        }
    } else if (type === 'clearCache') {
        chunkCache.clear();
        cachedElevation = null;
    } else if (type === 'invalidateChunk') {
        const { x, z } = e.data;
        const key = `${x},${z}`;
        chunkCache.delete(key);
    }
};

// Get real-world elevation at world coordinates with bilinear interpolation
// Function removed as elevation is now passed via regionHeightMap from main thread


function updateBlock(cx, cz, lx, ly, lz, blockType) {
    const key = `${cx},${cz}`;
    let data;
    
    if (chunkCache.has(key)) {
        data = chunkCache.get(key);
    } else {
        data = getChunkData(cx, cz);
    }

    const idx = getIndex(lx, ly, lz);
    data[idx] = blockType;
}

function getVegetation(wx, wz, biome) {
    const n = treeNoise(wx * 0.02, wz * 0.02);
    const hash = Math.abs((wx * 374761393 + wz * 668265263) ^ CONFIG.SEED);
    const rand = (hash % 100) / 100;
    
    if (biome === 'FOREST') {
        if (n > -0.2 && rand < 0.15) { // Dense trees
            return { type: 'TREE', height: 4 + (hash % 3) };
        } else if (rand < 0.3) {
            return { type: 'TALL_GRASS' };
        } else if (rand < 0.35) {
            return { type: (hash % 2 === 0) ? 'RED_FLOWER' : 'YELLOW_FLOWER' };
        }
    } else if (biome === 'PLAINS') {
        if (n > 0.5 && rand < 0.02) { // Sparse trees
            return { type: 'TREE', height: 4 + (hash % 3) };
        } else if (rand < 0.5) {
            return { type: 'TALL_GRASS' };
        } else if (rand < 0.55) {
            return { type: (hash % 2 === 0) ? 'RED_FLOWER' : 'YELLOW_FLOWER' };
        }
    } else if (biome === 'DESERT') {
        if (n > 0.6 && rand < 0.03) { // Cacti
            return { type: 'CACTUS', height: 2 + (hash % 2) };
        } else if (rand < 0.05) {
            return { type: 'DEAD_BUSH' };
        }
    }
    
    return null;
}

function getChunkData(cx, cz, osmFeatures, regionHeightMap, centerCX, centerCZ) {
    const key = `${cx},${cz}`;
    if (chunkCache.has(key)) {
        // If we have cached data, we return it. 
        // NOTE: If we switch between OSM and Procedural, we depend on 'clearCache' message to invalidate this.
        return chunkCache.get(key);
    }

    const data = new Uint8Array(CONFIG.CHUNK_SIZE * CONFIG.CHUNK_HEIGHT * CONFIG.CHUNK_SIZE);
    
    // If we have OSM features (even empty array, meaning we are in OSM mode), use city generation
    if (osmFeatures) {
        generateCityChunk(data, cx, cz, osmFeatures, regionHeightMap, centerCX, centerCZ);
    } else {
        generateProceduralChunk(data, cx, cz);
    }

    chunkCache.set(key, data);
    return data;
}


function generateCityChunk(data, cx, cz, features, regionHeightMap, centerCX, centerCZ) {
    // Build heightmap using passed regionHeightMap
    const heightMap = new Int16Array(CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE);
    
    // Determine offset of this chunk (cx, cz) relative to the region (centerCX, centerCZ)
    // regionHeightMap covers 3x3 chunks centered at (centerCX, centerCZ)
    // Top-left of region is at chunk (centerCX - 1, centerCZ - 1)
    
    // If regionHeightMap is not provided (e.g. legacy call or error), fall back to SEA_LEVEL
    // But generateChunkMesh should always provide it now for OSM mode.
    
    if (regionHeightMap) {
        const regionWidth = CONFIG.CHUNK_SIZE * 3;
        const chunkOffsetX = (cx - (centerCX - 1)) * CONFIG.CHUNK_SIZE;
        const chunkOffsetZ = (cz - (centerCZ - 1)) * CONFIG.CHUNK_SIZE;
        
        // Check if this chunk is actually inside the region
        if (chunkOffsetX >= 0 && chunkOffsetX + CONFIG.CHUNK_SIZE <= regionWidth &&
            chunkOffsetZ >= 0 && chunkOffsetZ + CONFIG.CHUNK_SIZE <= regionWidth) {
                
            for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
                for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
                    const regionIndex = (chunkOffsetX + x) + (chunkOffsetZ + z) * regionWidth;
                    heightMap[x + z * CONFIG.CHUNK_SIZE] = regionHeightMap[regionIndex];
                }
            }
        } else {
            // Fallback if out of bounds (should not happen for immediate neighbors)
            for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
                for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
                    const wx = (cx * CONFIG.CHUNK_SIZE) + x;
                    const wz = (cz * CONFIG.CHUNK_SIZE) + z;
                    heightMap[x + z * CONFIG.CHUNK_SIZE] = calculateHeight(wx, wz);
                }
            }
        }
    } else {
         // Fallback if no map provided
         for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
            for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
                const wx = (cx * CONFIG.CHUNK_SIZE) + x;
                const wz = (cz * CONFIG.CHUNK_SIZE) + z;
                heightMap[x + z * CONFIG.CHUNK_SIZE] = calculateHeight(wx, wz);
            }
        }
    }
    
    // Pre-calculate building floor heights based on terrain
    // We update features in place, but since features are shared, this might be redundant but safe
    for (const f of features) {
        if (f.type === 'building' && f.floorY === undefined) {
             // If floorY wasn't set by main thread (it should be), we can't easily calculate it here 
             // without full elevation data. Main thread sets it now.
             f.floorY = CONFIG.SEA_LEVEL;
        }
    }

    // 1. Fill base terrain with real elevation
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            const groundY = heightMap[x + z * CONFIG.CHUNK_SIZE];
            
            for (let y = 0; y < CONFIG.CHUNK_HEIGHT; y++) {
                const idx = getIndex(x, y, z);
                if (y === 0) {
                    data[idx] = BLOCK_TYPES.BEDROCK;
                } else if (y < groundY - 4) {
                    data[idx] = BLOCK_TYPES.STONE;
                } else if (y < groundY) {
                    data[idx] = BLOCK_TYPES.DIRT;
                } else if (y === groundY) {
                    data[idx] = BLOCK_TYPES.GRASS;
                } else {
                    data[idx] = BLOCK_TYPES.AIR;
                }
            }
        }
    }

    // 2. Rasterize Features - Build a feature map first for priority handling
    const featureMap = new Array(CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE);
    
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            const wx = cx * CONFIG.CHUNK_SIZE + x;
            const wz = cz * CONFIG.CHUNK_SIZE + z;
            const mapIdx = x + z * CONFIG.CHUNK_SIZE;
            
            // Default: no feature
            featureMap[mapIdx] = { type: 'none' };

            // Check features - apply in priority order (later overwrites earlier)
            for (const f of features) {
                // Quick bounding box check with margin for effects (like beaches)
                const margin = f.type === 'water' ? 4 : 1;
                if (wx < f.bounds.minX - margin || wx > f.bounds.maxX + margin || 
                    wz < f.bounds.minZ - margin || wz > f.bounds.maxZ + margin) continue;

                if (f.type === 'residential' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'residential' };
                }
                if (f.type === 'industrial' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'industrial' };
                }
                if (f.type === 'commercial' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'commercial' };
                }
                if (f.type === 'cemetery' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'cemetery' };
                }
                if (f.type === 'sport' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'sport' };
                }
                if (f.type === 'forest' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'forest' };
                }
                if (f.type === 'park' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'park' };
                }
                if (f.type === 'sand' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'sand' };
                }
                if (f.type === 'water') {
                    if (isPointInPolygon(wx, wz, f.points)) {
                        featureMap[mapIdx] = { type: 'water' };
                    } else {
                        // Generate beach/sand border
                        // Only if we are close enough (checked by bounds with margin)
                        // and not overriding something more important
                        const currentType = featureMap[mapIdx].type;
                        if (currentType === 'none' || currentType === 'park' || currentType === 'forest') {
                             const dist = getDistToPolygonOutline(wx, wz, f.points);
                             if (dist < 3.5) {
                                 featureMap[mapIdx] = { type: 'sand' };
                             }
                        }
                    }
                }
                if (f.type === 'parking' && isPointInPolygon(wx, wz, f.points)) {
                    featureMap[mapIdx] = { type: 'parking' };
                }
                // Roads have higher priority
                if (f.type === 'road') {
                    // Calculate distance to road center line for sidewalks
                    const dist = getDistToLineString(wx, wz, f.points);
                    const roadHalfWidth = (f.width || 4) / 2;
                    const sidewalkWidth = 1.5; // 1.5m sidewalk on each side
                    
                    if (dist < roadHalfWidth + sidewalkWidth) {
                        featureMap[mapIdx] = { 
                            type: 'road', 
                            width: f.width || 4,
                            dist: dist,
                            isSidewalk: dist > roadHalfWidth
                        };
                    }
                }
                // Buildings have highest priority
                if (f.type === 'building' && isPointInPolygon(wx, wz, f.points)) {
                    let subtype = 'generic';
                    if (f.tags) {
                        if (f.tags.building && f.tags.building !== 'yes') subtype = f.tags.building;
                        else if (f.tags.amenity) subtype = f.tags.amenity;
                        else if (f.tags.landuse) subtype = f.tags.landuse;
                    }
                    
                    featureMap[mapIdx] = { 
                        type: 'building', 
                        subtype: subtype,
                        height: Math.floor(f.height || 8),
                        floorY: f.floorY || heightMap[mapIdx],
                        points: f.points
                    };
                }
            }
        }
    }

    // 3. Apply features to blocks
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            const wx = cx * CONFIG.CHUNK_SIZE + x;
            const wz = cz * CONFIG.CHUNK_SIZE + z;
            const mapIdx = x + z * CONFIG.CHUNK_SIZE;
            const feature = featureMap[mapIdx];
            const groundY = heightMap[mapIdx];

            switch (feature.type) {
                case 'building': {
                    // Use minimum ground height for the entire building foundation to avoid floating parts
                    // But here we process per column, so we just build up from groundY.
                    // For better visuals, real buildings have a flat foundation level.
                    // However, aligning that across chunks is complex without pre-processing.
                    // We will stick to per-column logic but improve the facade.

                    const h = feature.height;
                    const isSkyscraper = h > 30;
                    const isTall = h > 15;
                    
                    const floorY = feature.floorY || groundY;
                    
                    // Fill foundation if the terrain is lower than the building floor (prevent floating)
                    if (groundY < floorY) {
                         for (let y = groundY; y < floorY; y++) {
                             data[getIndex(x, y, z)] = BLOCK_TYPES.CONCRETE;
                         }
                    }

                    const baseHeight = Math.min(floorY + h, CONFIG.CHUNK_HEIGHT - 1);
                    let roofY = baseHeight;

                    // Slanted roofs for residential
                    if ((feature.subtype === 'residential' || feature.subtype === 'apartments' || (!isTall && !isSkyscraper)) && feature.points) {
                        const dist = getDistToPolygonOutline(wx, wz, feature.points);
                        const extra = Math.min(Math.floor(dist), 4); // Cap slant at 4 blocks
                        roofY = Math.min(baseHeight + extra, CONFIG.CHUNK_HEIGHT - 1);
                    }
                    
                    // Choose material palette based on height/type
                    let wallBlock = BLOCK_TYPES.CONCRETE;
                    let glassBlock = BLOCK_TYPES.GLASS;
                    let roofBlock = BLOCK_TYPES.ROOF;
                    
                    // 1. Set defaults based on subtype
                    if (feature.subtype === 'apartments' || feature.subtype === 'residential') {
                         wallBlock = BLOCK_TYPES.BRICK;
                         glassBlock = BLOCK_TYPES.GLASS;
                         roofBlock = BLOCK_TYPES.ROOF;
                    } else if (feature.subtype === 'commercial' || feature.subtype === 'office') {
                         wallBlock = BLOCK_TYPES.CONCRETE;
                         glassBlock = BLOCK_TYPES.GLASS;
                         roofBlock = BLOCK_TYPES.CONCRETE;
                    } else if (feature.subtype === 'industrial') {
                         wallBlock = BLOCK_TYPES.STONE; 
                         glassBlock = BLOCK_TYPES.IRON_ORE; 
                         roofBlock = BLOCK_TYPES.STONE;
                    }
                    
                    // 2. Override with explicit OSM material/color tags if present
                    if (feature.material) {
                        switch (feature.material) {
                            case 'brick': wallBlock = BLOCK_TYPES.BRICK; break;
                            case 'plaster': wallBlock = BLOCK_TYPES.PLASTER; break;
                            case 'metal': wallBlock = BLOCK_TYPES.METAL_BLOCK; break;
                            case 'concrete': wallBlock = BLOCK_TYPES.CONCRETE; break;
                            case 'glass': wallBlock = BLOCK_TYPES.GLASS; break;
                            case 'wood': wallBlock = BLOCK_TYPES.PLANKS; break;
                            case 'stone': wallBlock = BLOCK_TYPES.STONE; break;
                        }
                    }

                    // Height overrides for skyscrapers (force modern look unless explicit material says otherwise)
                    if (isSkyscraper && !feature.material) {
                        wallBlock = BLOCK_TYPES.CONCRETE;
                        glassBlock = BLOCK_TYPES.GLASS;
                        roofBlock = BLOCK_TYPES.CONCRETE;
                    } else if (!isTall && feature.subtype === 'generic' && !feature.material) {
                         // Default small house
                         wallBlock = BLOCK_TYPES.BRICK;
                         glassBlock = BLOCK_TYPES.GLASS;
                         roofBlock = BLOCK_TYPES.ROOF;
                    }

                    // Building walls and interior
                    for (let y = floorY; y <= roofY; y++) {
                        const idx = getIndex(x, y, z);
                        
                        if (y >= baseHeight) {
                            // Rooftop features (slanted part or flat top)
                            data[idx] = roofBlock;
                        } else {
                            // Procedural Facade Generation
                            // Use world coordinates for consistent patterns across chunks
                            
                            // Style 1: Residential / Apartments
                            if (feature.subtype === 'apartments' || feature.subtype === 'residential' || (!isTall && !isSkyscraper)) {
                                const isFrame = (wx % 4 === 0) || (wz % 4 === 0) || ((y - floorY) % 3 === 0);
                                data[idx] = isFrame ? wallBlock : glassBlock;
                            } 
                            // Style 2: Industrial
                            else if (feature.subtype === 'industrial') {
                                // Fewer windows, more solid
                                const isWindow = (wx % 6 === 2) && (wz % 6 === 2) && ((y - floorY) % 4 === 2);
                                data[idx] = isWindow ? glassBlock : wallBlock;
                            }
                            // Style 3: Commercial / Office (Vertical lines)
                            else if (!isSkyscraper) {
                                const isFrame = (wx % 3 === 0) || (wz % 3 === 0);
                                // Horizontal bands every few floors
                                const isBand = ((y - floorY) % 4 === 0);
                                data[idx] = (isFrame || isBand) ? wallBlock : glassBlock;
                            }
                            // Style 4: Skyscraper (All glass with frame)
                            else {
                                // Mostly glass
                                const isFrame = (wx % 5 === 0) || (wz % 5 === 0) || ((y - floorY) % 5 === 0);
                                data[idx] = isFrame ? wallBlock : glassBlock;
                            }
                        }
                    }
                    
                    // Clear above roof
                    for (let y = roofY + 1; y < Math.min(roofY + 10, CONFIG.CHUNK_HEIGHT); y++) {
                        data[getIndex(x, y, z)] = BLOCK_TYPES.AIR;
                    }
                    break;
                }
                
                case 'road': {
                    // Distinguish between road surface and sidewalk
                    if (feature.isSidewalk) {
                        data[getIndex(x, groundY, z)] = BLOCK_TYPES.STONE; // Sidewalk
                        data[getIndex(x, groundY - 1, z)] = BLOCK_TYPES.COBBLESTONE;
                        
                        // Place Lamp posts periodically on sidewalk
                        // Hash coordinate to decide lamp placement (every ~20 blocks)
                        const lampHash = Math.abs((wx * 73856093) ^ (wz * 19349663));
                        if ((lampHash % 400) < 5) { // Approx 1 in 80 chance per block, but we want spacing
                             // Better: Grid aligned
                             if ((wx % 20 === 0 && wz % 20 !== 0) || (wz % 20 === 0 && wx % 20 !== 0)) {
                                 // Check density to avoid clustering
                                 if ((lampHash % 10) < 3) {
                                     placeLamp(data, x, groundY + 1, z);
                                 }
                             }
                        }
                    } else {
                        // Road surface
                        data[getIndex(x, groundY, z)] = BLOCK_TYPES.ASPHALT;
                        data[getIndex(x, groundY - 1, z)] = BLOCK_TYPES.COBBLESTONE;
                        
                        // Lane markings
                        // If near 0 distance (center), maybe lighter block?
                        // if (feature.dist < 0.3) data[getIndex(x, groundY, z)] = BLOCK_TYPES.STONE; 
                    }
                    
                    // Clear above road to remove trees/grass (careful not to remove lamps)
                    for (let y = groundY + 1; y < groundY + 8; y++) {
                        const idx = getIndex(x, y, z);
                        const current = data[idx];
                        // Don't remove our own props (Lamp, Pole/Cobblestone)
                        if (current !== BLOCK_TYPES.LAMP && current !== BLOCK_TYPES.COBBLESTONE) {
                            if (y < CONFIG.CHUNK_HEIGHT) {
                                data[idx] = BLOCK_TYPES.AIR;
                            }
                        }
                    }
                    break;
                }
                
                case 'parking': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.ASPHALT;
                    data[getIndex(x, groundY - 1, z)] = BLOCK_TYPES.COBBLESTONE;
                     // Clear above
                     for (let y = groundY + 1; y < groundY + 6; y++) {
                        if (y < CONFIG.CHUNK_HEIGHT) {
                            data[getIndex(x, y, z)] = BLOCK_TYPES.AIR;
                        }
                    }
                    break;
                }
                
                case 'water': {
                    // Dig down for water - Make it 3 blocks deep for rivers/lakes
                    // Water level should ideally be flat for a single body, but following terrain is safer for now
                    const depth = 3;
                    for (let d = 0; d < depth; d++) {
                        const y = groundY - d;
                        if (y > 0) {
                            data[getIndex(x, y, z)] = BLOCK_TYPES.WATER;
                        }
                    }
                    // River bed
                    const bedY = groundY - depth;
                    if (bedY > 0) {
                        data[getIndex(x, bedY, z)] = BLOCK_TYPES.SAND; // Sand bottom
                        data[getIndex(x, bedY - 1, z)] = BLOCK_TYPES.DIRT;
                    }

                    // Clear above water (no floating trees)
                    for (let y = groundY + 1; y < groundY + 10; y++) {
                         if (y < CONFIG.CHUNK_HEIGHT) {
                            data[getIndex(x, y, z)] = BLOCK_TYPES.AIR;
                        }
                    }
                    break;
                }
                
                case 'park': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GRASS;
                    // Trees and flowers with deterministic randomness
                    const hash = Math.abs((wx * 374761393 + wz * 668265263) ^ CONFIG.SEED);
                    const rand = (hash % 1000) / 1000;
                    if (rand < 0.02) {
                        placeTreeSmart(data, x, groundY + 1, z, 4 + (hash % 2), 2);
                    } else if (rand < 0.08) {
                        const flower = (hash % 2 === 0) ? BLOCK_TYPES.RED_FLOWER : BLOCK_TYPES.YELLOW_FLOWER;
                        setBlockSafe(data, x, groundY + 1, z, flower);
                    }
                    break;
                }
                
                case 'forest': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GRASS;
                    const hash = Math.abs((wx * 374761393 + wz * 668265263) ^ CONFIG.SEED);
                    const rand = (hash % 1000) / 1000;
                    if (rand < 0.06) {
                        placeTreeSmart(data, x, groundY + 1, z, 4 + (hash % 3), 2);
                    }
                    break;
                }
                
                case 'sand': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.SAND;
                    data[getIndex(x, groundY - 1, z)] = BLOCK_TYPES.SANDSTONE;
                    break;
                }
                
                case 'residential': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GRASS_RESIDENTIAL;
                    const hash = Math.abs((wx * 374761393 + wz * 668265263) ^ CONFIG.SEED);
                    if ((hash % 100) < 1) {
                        placeTreeSmart(data, x, groundY + 1, z, 3, 1);
                    }
                    break;
                }
                
                case 'commercial': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GROUND_COMMERCIAL;
                    break;
                }
                
                case 'industrial': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GROUND_INDUSTRIAL;
                    break;
                }
                
                case 'cemetery': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GROUND_CEMETERY;
                    break;
                }
                
                case 'sport': {
                    data[getIndex(x, groundY, z)] = BLOCK_TYPES.GROUND_SPORT;
                    break;
                }
                
                default:
                    // Default terrain (Grass) with procedural vegetation
                    // Use PLAINS biome logic for open city areas to fill empty spaces
                    const veg = getVegetation(wx, wz, 'PLAINS');
                    if (veg) {
                        if (veg.type === 'TREE') {
                             // Use safe placement to avoid overwriting buildings
                             placeTreeSmart(data, x, groundY + 1, z, veg.height, 2);
                        } else if (veg.type === 'TALL_GRASS') {
                             setBlockSafe(data, x, groundY + 1, z, BLOCK_TYPES.TALL_GRASS);
                        } else if (veg.type === 'RED_FLOWER') {
                             setBlockSafe(data, x, groundY + 1, z, BLOCK_TYPES.RED_FLOWER);
                        } else if (veg.type === 'YELLOW_FLOWER') {
                             setBlockSafe(data, x, groundY + 1, z, BLOCK_TYPES.YELLOW_FLOWER);
                        }
                    }
                    break;
            }
        }
    }
}

function isPointNearLineString(px, pz, points, threshold) {
    for (let i = 0; i < points.length - 1; i++) {
        const p1 = points[i];
        const p2 = points[i+1];
        if (distToSegmentSquared(px, pz, p1.x, p1.z, p2.x, p2.z) < threshold * threshold) {
            return true;
        }
    }
    return false;
}

function distToSegmentSquared(px, pz, x1, z1, x2, z2) {
    const l2 = (x1 - x2) ** 2 + (z1 - z2) ** 2;
    if (l2 === 0) return (px - x1) ** 2 + (pz - z1) ** 2;
    let t = ((px - x1) * (x2 - x1) + (pz - z1) * (z2 - z1)) / l2;
    t = Math.max(0, Math.min(1, t));
    return (px - (x1 + t * (x2 - x1))) ** 2 + (pz - (z1 + t * (z2 - z1))) ** 2;
}

function isPointInPolygon(x, z, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i].x, zi = poly[i].z;
        const xj = poly[j].x, zj = poly[j].z;
        
        const intersect = ((zi > z) !== (zj > z)) &&
            (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function generateProceduralChunk(data, cx, cz) {
    // 1. Generate base terrain
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            const wx = cx * CONFIG.CHUNK_SIZE + x;
            const wz = cz * CONFIG.CHUNK_SIZE + z;
            
            // Biome parameters
            const biome = getBiome(wx, wz);
            const height = calculateHeight(wx, wz);

            for (let y = 0; y < CONFIG.CHUNK_HEIGHT; y++) {
                const idx = getIndex(x, y, z);
                
                if (y === 0) {
                    data[idx] = BLOCK_TYPES.BEDROCK;
                    continue;
                }

                // Base Terrain
                if (y < height) {
                    // Surface block selection based on biome
                    if (y === height - 1) {
                        // Top block
                        if (y < CONFIG.SEA_LEVEL + 2 && biome !== 'SNOW' && biome !== 'ICE') {
                            // Beaches near water (except in cold biomes)
                            data[idx] = BLOCK_TYPES.SAND;
                        } else {
                            switch (biome) {
                                case 'DESERT': data[idx] = BLOCK_TYPES.SAND; break;
                                case 'SNOW': data[idx] = BLOCK_TYPES.SNOW; break;
                                default: data[idx] = BLOCK_TYPES.GRASS; break;
                            }
                        }
                    } else if (y >= height - 4) {
                        // Sub-surface
                        if (biome === 'DESERT') {
                            data[idx] = BLOCK_TYPES.SANDSTONE;
                        } else {
                            data[idx] = BLOCK_TYPES.DIRT;
                        }
                    } else {
                        // Deep underground
                        // Ore Generation
                        const veinScale = 0.1;
                        
                        // Coal (Common, everywhere underground)
                        if (noise3D(wx * veinScale, y * veinScale, wz * veinScale) > 0.75) {
                            data[idx] = BLOCK_TYPES.COAL_ORE;
                        }
                        // Iron (Uncommon, below y=60)
                        else if (y < 60 && noise3D(wx * veinScale + 100, y * veinScale + 100, wz * veinScale + 100) > 0.8) {
                            data[idx] = BLOCK_TYPES.IRON_ORE;
                        }
                        // Gold (Rare, below y=30)
                        else if (y < 30 && noise3D(wx * veinScale + 200, y * veinScale + 200, wz * veinScale + 200) > 0.85) {
                            data[idx] = BLOCK_TYPES.GOLD_ORE;
                        }
                        else {
                            data[idx] = BLOCK_TYPES.STONE;
                        }
                    }
                } else {
                    data[idx] = BLOCK_TYPES.AIR;
                }

                // Caves (3D Noise)
                if (y > 0 && y < height) {
                    const caveScale = 0.02;
                    const caveVal = noise3D(wx * caveScale, y * caveScale * 1.5, wz * caveScale);
                    const caveThreshold = 0.6; 

                    if (caveVal > caveThreshold) {
                        data[idx] = BLOCK_TYPES.AIR;
                    }
                }

                // Water filling
                if (data[idx] === BLOCK_TYPES.AIR && y < CONFIG.SEA_LEVEL) {
                    // Ice on top of water in cold biomes
                    if (y === CONFIG.SEA_LEVEL - 1 && biome === 'SNOW') {
                        data[idx] = BLOCK_TYPES.ICE;
                    } else {
                        data[idx] = BLOCK_TYPES.WATER;
                    }
                }
            }
        }
    }

    // 2. Generate vegetation
    const treeRadius = 2;
    const pad = treeRadius + 1;

    for (let x = -pad; x < CONFIG.CHUNK_SIZE + pad; x++) {
        for (let z = -pad; z < CONFIG.CHUNK_SIZE + pad; z++) {
            const wx = cx * CONFIG.CHUNK_SIZE + x;
            const wz = cz * CONFIG.CHUNK_SIZE + z;

            const biome = getBiome(wx, wz);

            const veg = getVegetation(wx, wz, biome);
            if (veg) {
                const groundH = calculateHeight(wx, wz);
                
                if (groundH >= CONFIG.SEA_LEVEL) {
                    if (veg.type === 'TREE') {
                        placeTree(data, x, groundH, z, veg.height, treeRadius);
                    } else if (veg.type === 'CACTUS') {
                        placeCactus(data, x, groundH, z, veg.height);
                    } else if (veg.type === 'TALL_GRASS') {
                        setBlockSafe(data, x, groundH, z, BLOCK_TYPES.TALL_GRASS);
                    } else if (veg.type === 'RED_FLOWER') {
                        setBlockSafe(data, x, groundH, z, BLOCK_TYPES.RED_FLOWER);
                    } else if (veg.type === 'YELLOW_FLOWER') {
                        setBlockSafe(data, x, groundH, z, BLOCK_TYPES.YELLOW_FLOWER);
                    } else if (veg.type === 'DEAD_BUSH') {
                        setBlockSafe(data, x, groundH, z, BLOCK_TYPES.DEAD_BUSH);
                    }
                }
            }
        }
    }
}


function placeCactus(data, x, y, z, height) {
    for (let i = 0; i < height; i++) {
        setBlockSafe(data, x, y + i, z, BLOCK_TYPES.CACTUS);
    }
}

function placeTree(data, rootX, rootY, rootZ, trunkHeight, radius) {
    // Place trunk
    for (let y = 0; y < trunkHeight; y++) {
        setBlockSafe(data, rootX, rootY + y, rootZ, BLOCK_TYPES.WOOD);
    }

    // Place leaves
    const leafStart = rootY + trunkHeight - 2;
    const leafEnd = rootY + trunkHeight + 1;

    for (let y = leafStart; y <= leafEnd; y++) {
        let r = radius;
        if (y === leafEnd) r = 1;

        for (let x = rootX - r; x <= rootX + r; x++) {
            for (let z = rootZ - r; z <= rootZ + r; z++) {
                if (Math.abs(x - rootX) === r && Math.abs(z - rootZ) === r) {
                    if (y !== leafEnd) continue;
                }
                if (x === rootX && z === rootZ && y < rootY + trunkHeight) continue;

                setBlockSafe(data, x, y, z, BLOCK_TYPES.LEAVES);
            }
        }
    }
}

function setBlockSafe(data, x, y, z, type) {
    if (x >= 0 && x < CONFIG.CHUNK_SIZE && 
        z >= 0 && z < CONFIG.CHUNK_SIZE && 
        y >= 0 && y < CONFIG.CHUNK_HEIGHT) {
        
        const idx = getIndex(x, y, z);
        const current = data[idx];
        
        if (current === BLOCK_TYPES.WATER || current === BLOCK_TYPES.ICE) return;

        // Trees/Cacti can replace air or leaves (from other trees)
        // They shouldn't replace solid ground usually, but we call this with y starting at groundH
        // But for trees, we start trunk at groundH? 
        // Ideally tree sits ON TOP of ground.
        // In placeTree, we loop 0..trunkHeight, adding to rootY.
        // If rootY is the ground block, we overwrite it.
        // We should start at rootY + 1?
        // Let's assume rootY passed is the height of the solid block.
        // So we should start placing at rootY (replacing ground? No, on top).
        
        // Wait, calculateHeight returns the index of the highest solid block?
        // No, it returns height "value". If height is 10, blocks 0..9 are solid.
        // So block at y=10 is Air.
        // So rootY passed from loop is 'groundH'.
        // Blocks < groundH are solid. Block at groundH is Air.
        // So we can safely start at rootY.
        
        if (type === BLOCK_TYPES.WOOD || type === BLOCK_TYPES.CACTUS) {
             data[idx] = type;
        } else if (type === BLOCK_TYPES.LEAVES) {
            if (current === BLOCK_TYPES.AIR) {
                data[idx] = type;
            }
        }
    }
}

function getIndex(x, y, z) {
    return x + z * CONFIG.CHUNK_SIZE + y * CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE;
}

function getBlock(data, x, y, z) {
    if (x < 0 || x >= CONFIG.CHUNK_SIZE || y < 0 || y >= CONFIG.CHUNK_HEIGHT || z < 0 || z >= CONFIG.CHUNK_SIZE) {
        return BLOCK_TYPES.AIR;
    }
    return data[getIndex(x, y, z)];
}

function generateChunkMesh(cx, cz, modifications, osmFeatures, regionHeightMap) {
    const currentChunk = getChunkData(cx, cz, osmFeatures, regionHeightMap, cx, cz);
    
    // Apply modifications
    if (modifications) {
        for (const idx in modifications) {
            currentChunk[idx] = modifications[idx];
        }
    }
    
    // Neighbors for boundary checks
    const neighbors = {
        xPos: getChunkData(cx + 1, cz, osmFeatures, regionHeightMap, cx, cz),
        xNeg: getChunkData(cx - 1, cz, osmFeatures, regionHeightMap, cx, cz),
        zPos: getChunkData(cx, cz + 1, osmFeatures, regionHeightMap, cx, cz),
        zNeg: getChunkData(cx, cz - 1, osmFeatures, regionHeightMap, cx, cz)
    };

    // Helper to get block type
    const getBlockType = (x, y, z) => {
        if (y < 0 || y >= CONFIG.CHUNK_HEIGHT) return BLOCK_TYPES.AIR;
        if (x >= 0 && x < CONFIG.CHUNK_SIZE && z >= 0 && z < CONFIG.CHUNK_SIZE) {
            return currentChunk[x + z * CONFIG.CHUNK_SIZE + y * CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE];
        }
        if (x < 0) return getBlock(neighbors.xNeg, x + CONFIG.CHUNK_SIZE, y, z);
        if (x >= CONFIG.CHUNK_SIZE) return getBlock(neighbors.xPos, x - CONFIG.CHUNK_SIZE, y, z);
        if (z < 0) return getBlock(neighbors.zNeg, x, y, z + CONFIG.CHUNK_SIZE);
        if (z >= CONFIG.CHUNK_SIZE) return getBlock(neighbors.zPos, x, y, z - CONFIG.CHUNK_SIZE);
        return BLOCK_TYPES.AIR;
    };

    // --- Pass 1: Solid Meshing ---
    const solidMesh = meshPass(currentChunk, getBlockType, 'solid');
    
    // --- Pass 2: Water Meshing ---
    const waterMesh = meshPass(currentChunk, getBlockType, 'water');

    // --- Pass 3: Leaves Meshing ---
    const leavesMesh = meshPass(currentChunk, getBlockType, 'leaves');

    // --- Pass 4: Foliage Meshing ---
    const foliageMesh = meshFoliage(currentChunk);

    // --- Pass 5: Lamp Meshing ---
    const lampMesh = meshPass(currentChunk, getBlockType, 'lamp');

    return {
        chunkX: cx,
        chunkZ: cz,
        solid: solidMesh,
        water: waterMesh,
        leaves: leavesMesh,
        foliage: foliageMesh,
        lamp: lampMesh,
        blockData: currentChunk
    };

}

function isFoliage(type) {
    return type === BLOCK_TYPES.TALL_GRASS || 
           type === BLOCK_TYPES.RED_FLOWER || 
           type === BLOCK_TYPES.YELLOW_FLOWER || 
           type === BLOCK_TYPES.DEAD_BUSH;
}

// Helper to check transparency for culling
function isTransparent(type) {
    return type === BLOCK_TYPES.AIR || 
           type === BLOCK_TYPES.WATER || 
           type === BLOCK_TYPES.ICE || 
           type === BLOCK_TYPES.LEAVES || 
           type === BLOCK_TYPES.CACTUS || 
           isFoliage(type);
}

function meshPass(currentChunk, getBlockType, passType) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const colors = [];
    
    const dims = [CONFIG.CHUNK_SIZE, CONFIG.CHUNK_HEIGHT, CONFIG.CHUNK_SIZE];

    // Sweep over each axis
    for (let d = 0; d < 3; d++) {
        let u = (d + 1) % 3;
        let v = (d + 2) % 3;
        
        let x = [0, 0, 0];
        let q = [0, 0, 0];
        let mask = new Int32Array(dims[u] * dims[v]);
        
        q[d] = 1;
        
        for (x[d] = -1; x[d] < dims[d]; ) {
            let n = 0;
            
            // Forward face check
            for (x[v] = 0; x[v] < dims[v]; x[v]++) {
                for (x[u] = 0; x[u] < dims[u]; x[u]++) {
                    const b1 = getBlockType(x[0], x[1], x[2]);
                    const b2 = getBlockType(x[0] + q[0], x[1] + q[1], x[2] + q[2]);
                    
                    let render = false;
                    let type = 0;

                    if (x[d] >= 0 && x[d] < dims[d]) { // Only render if b1 is in current chunk
                        if (passType === 'water') {
                            const isWater1 = (b1 === BLOCK_TYPES.WATER || b1 === BLOCK_TYPES.ICE);
                            const isWater2 = (b2 === BLOCK_TYPES.WATER || b2 === BLOCK_TYPES.ICE);

                            if (isWater1) {
                                if (!isWater2 && isTransparent(b2)) {
                                    render = true;
                                    type = b1;
                                }
                            }
                        } else if (passType === 'leaves') {
                            const isLeaves1 = (b1 === BLOCK_TYPES.LEAVES);
                            const isLeaves2 = (b2 === BLOCK_TYPES.LEAVES);

                            if (isLeaves1) {
                                // Render if neighbor is NOT leaves (simple hull)
                                if (!isLeaves2) {
                                    render = true;
                                    type = b1;
                                }
                            }
                        } else if (passType === 'lamp') {
                            const isLamp1 = (b1 === BLOCK_TYPES.LAMP);
                            if (isLamp1) {
                                if (isTransparent(b2)) {
                                    render = true;
                                    type = b1;
                                }
                            }
                        } else { // Solid
                            const isSolid1 = (b1 !== BLOCK_TYPES.AIR && b1 !== BLOCK_TYPES.WATER && b1 !== BLOCK_TYPES.ICE && b1 !== BLOCK_TYPES.LEAVES && !isFoliage(b1) && b1 !== BLOCK_TYPES.LAMP);
                            
                            if (isSolid1) {
                                // Render if b2 is transparent
                                if (isTransparent(b2)) {
                                    if (b1 !== b2) {
                                        render = true;
                                        type = b1;
                                    }
                                }
                            }
                        }
                    }

                    mask[n++] = render ? type : 0;
                }
            }
            
            x[d]++;
            greedyMesh(mask, dims[u], dims[v], x, u, v, d, false, positions, normals, uvs, indices, colors);
            
            // Backward face check
            n = 0;
            x[d]--;
            
            for (x[v] = 0; x[v] < dims[v]; x[v]++) {
                for (x[u] = 0; x[u] < dims[u]; x[u]++) {
                    const b1 = getBlockType(x[0], x[1], x[2]);
                    const b2 = getBlockType(x[0] + q[0], x[1] + q[1], x[2] + q[2]);
                    
                    let render = false;
                    let type = 0;

                    if ((x[d] + 1) >= 0 && (x[d] + 1) < dims[d]) { // Only render if b2 is in current chunk
                        if (passType === 'water') {
                             const isWater2 = (b2 === BLOCK_TYPES.WATER || b2 === BLOCK_TYPES.ICE);
                             const isWater1 = (b1 === BLOCK_TYPES.WATER || b1 === BLOCK_TYPES.ICE);

                            if (isWater2) {
                                if (!isWater1 && isTransparent(b1)) {
                                    render = true;
                                    type = b2;
                                }
                            }
                        } else if (passType === 'leaves') {
                            const isLeaves1 = (b1 === BLOCK_TYPES.LEAVES);
                            const isLeaves2 = (b2 === BLOCK_TYPES.LEAVES);
                            
                            if (isLeaves2) {
                                if (!isLeaves1) {
                                    render = true;
                                    type = b2;
                                }
                            }
                        } else { // Solid
                            const isSolid2 = (b2 !== BLOCK_TYPES.AIR && b2 !== BLOCK_TYPES.WATER && b2 !== BLOCK_TYPES.ICE && b2 !== BLOCK_TYPES.LEAVES && !isFoliage(b2));
                            
                            if (isSolid2) {
                                if (isTransparent(b1)) {
                                    if (b1 !== b2) {
                                        render = true;
                                        type = b2;
                                    }
                                }
                            }
                        }
                    }

                    mask[n++] = render ? type : 0;
                }
            }
            
            x[d]++;
            greedyMesh(mask, dims[u], dims[v], x, u, v, d, true, positions, normals, uvs, indices, colors);
        }
    }

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        uvs: new Float32Array(uvs),
        indices: new Int32Array(indices),
        colors: new Float32Array(colors)
    };
}

function greedyMesh(mask, width, height, x, u, v, d, backFace, positions, normals, uvs, indices, colors) {
    let n = 0;
    for (let j = 0; j < height; j++) {
        for (let i = 0; i < width; ) {
            const type = mask[n];
            if (type !== 0) {
                let w = 1;
                while (i + w < width && mask[n + w] === type) w++;
                let h = 1;
                let expand = true;
                while (j + h < height) {
                    for (let k = 0; k < w; k++) {
                        if (mask[n + k + h * width] !== type) {
                            expand = false;
                            break;
                        }
                    }
                    if (expand) h++;
                    else break;
                }
                
                const du = [0, 0, 0]; du[u] = w;
                const dv = [0, 0, 0]; dv[v] = h;
                const ox = [0, 0, 0];
                ox[d] = x[d];
                ox[u] = i;
                ox[v] = j;
                const norm = [0, 0, 0];
                norm[d] = backFace ? -1 : 1;
                const blockColor = BLOCK_COLORS[type] || [1, 0, 1];
                
                addQuad(positions, normals, uvs, colors, indices, ox, du, dv, norm, blockColor, backFace, w, h);
                
                for (let l = 0; l < h; l++) {
                    for (let k = 0; k < w; k++) {
                        mask[n + k + l * width] = 0;
                    }
                }
                i += w;
                n += w;
            } else {
                i++;
                n++;
            }
        }
    }
}

function addQuad(positions, normals, uvs, colors, indices, origin, du, dv, norm, color, backFace, w, h) {
    const idx = positions.length / 3;
    
    const v0 = [origin[0], origin[1], origin[2]];
    const v1 = [origin[0] + du[0], origin[1] + du[1], origin[2] + du[2]];
    const v2 = [origin[0] + du[0] + dv[0], origin[1] + du[1] + dv[1], origin[2] + du[2] + dv[2]];
    const v3 = [origin[0] + dv[0], origin[1] + dv[1], origin[2] + dv[2]];
    
    positions.push(...v0, ...v1, ...v2, ...v3);
    
    for (let i = 0; i < 4; i++) {
        normals.push(norm[0], norm[1], norm[2]);
        colors.push(color[0], color[1], color[2], 1.0);
    }

    // UVs based on width/height of the greedy quad for tiling
    // 0,0  w,0
    // 0,h  w,h
    
    // Depending on face direction, we might need to swap/flip UVs to align texture
    // For simplicity, we just map 0..w and 0..h
    if (backFace) {
         // v0, v2, v1, v0, v3, v2 order in indices for backFace is swapped?
         // In addQuad logic:
         // backFace: idx, idx+2, idx+1 ...
         // v0=BL, v1=BR, v2=TR, v3=TL (relative to quad plane)
         
         uvs.push(0, 0); // v0
         uvs.push(w, 0); // v1
         uvs.push(w, h); // v2
         uvs.push(0, h); // v3
    } else {
         uvs.push(0, 0); // v0
         uvs.push(w, 0); // v1
         uvs.push(w, h); // v2
         uvs.push(0, h); // v3
    }
    
    // Winding order calculation
    // du x dv always produces a normal pointing in the positive d-axis direction.
    // d=0 (X): u=Y, v=Z. Cross(Y, Z) = X
    // d=1 (Y): u=Z, v=X. Cross(Z, X) = Y
    // d=2 (Z): u=X, v=Y. Cross(X, Y) = Z
    
    // If backFace is false, we are rendering the positive face (pointing towards +d).
    // So we want the winding to match the natural cross product (CCW).
    
    // If backFace is true, we are rendering the negative face (pointing towards -d).
    // So we want to flip the winding (CW).
    
    // Unified winding logic based on re-analysis of Babylon's Left-Handed System:
    // Standard (0, 1, 2) produces CW winding for +d faces on ALL axes (X, Y, Z).
    // Therefore:
    //   +d Face (!backFace): Standard is CW. We want CCW. -> Use Flip.
    //   -d Face (backFace): Standard is CW (+d) -> CCW (-d). We want CCW. -> Use Standard.
    
    // Updated winding logic based on user feedback:
    // "Only faces pointing not towards me are rendered" -> Current logic is inverted.
    // Previous logic: Front=Standard(CCW?), Back=Flip(CW?)
    // New logic: Front=Flip, Back=Standard
    
    if (backFace) {
        // Back Face (Normal points -d)
        // Use Standard (0, 1, 2)
        indices.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
    } else {
        // Front Face (Normal points +d)
        // Use Flip (0, 2, 1)
        indices.push(idx, idx + 2, idx + 1, idx, idx + 3, idx + 2);
    }
}

function meshFoliage(currentChunk) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const colors = [];

    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let y = 0; y < CONFIG.CHUNK_HEIGHT; y++) {
            for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
                const idx = getIndex(x, y, z);
                const type = currentChunk[idx];

                if (isFoliage(type)) {
                    const color = BLOCK_COLORS[type] || [1, 1, 1];
                    addCrossGeometry(x, y, z, positions, normals, uvs, colors, indices, color);
                }
            }
        }
    }

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        uvs: new Float32Array(uvs),
        indices: new Int32Array(indices),
        colors: new Float32Array(colors)
    };
}

function addCrossGeometry(x, y, z, positions, normals, uvs, colors, indices, color) {
    const idx = positions.length / 3;

    // Plane 1 (Diagonal A)
    // 0,0 -> 1,1
    positions.push(
        x, y, z,
        x + 1, y, z + 1,
        x + 1, y + 1, z + 1,
        x, y + 1, z
    );

    // Plane 2 (Diagonal B)
    // 0,1 -> 1,0
    positions.push(
        x, y, z + 1,
        x + 1, y, z,
        x + 1, y + 1, z,
        x, y + 1, z + 1
    );

    // Normals (Up)
    for (let i = 0; i < 8; i++) {
        normals.push(0, 1, 0);
        colors.push(color[0], color[1], color[2], 1.0);
    }

    // UVs
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1); // Plane 1
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1); // Plane 2

    // Indices (Double sided)
    // Plane 1
    indices.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
    indices.push(idx, idx + 2, idx + 1, idx, idx + 3, idx + 2); // Back face

    // Plane 2
    const idx2 = idx + 4;
    indices.push(idx2, idx2 + 1, idx2 + 2, idx2, idx2 + 2, idx2 + 3);
    indices.push(idx2, idx2 + 2, idx2 + 1, idx2, idx2 + 3, idx2 + 2); // Back face
}

function getDistToLineString(px, pz, points) {
    let minDistSq = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
        const p1 = points[i];
        const p2 = points[i+1];
        const dSq = distToSegmentSquared(px, pz, p1.x, p1.z, p2.x, p2.z);
        if (dSq < minDistSq) minDistSq = dSq;
    }
    return Math.sqrt(minDistSq);
}

function placeLamp(data, x, y, z) {
    // Simple lamp post
    if (y + 3 >= CONFIG.CHUNK_HEIGHT) return;
    
    // Pole
    setBlockSafe(data, x, y, z, BLOCK_TYPES.COBBLESTONE); 
    setBlockSafe(data, x, y+1, z, BLOCK_TYPES.COBBLESTONE);
    setBlockSafe(data, x, y+2, z, BLOCK_TYPES.COBBLESTONE);
    // Light
    setBlockSafe(data, x, y+3, z, BLOCK_TYPES.LAMP);
}

function getDistToPolygonOutline(x, z, poly) {
    let minDistSq = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const p1 = poly[i];
        const p2 = poly[j];
        const dSq = distToSegmentSquared(x, z, p1.x, p1.z, p2.x, p2.z);
        if (dSq < minDistSq) minDistSq = dSq;
    }
    return Math.sqrt(minDistSq);
}

function placeTreeSmart(data, rootX, rootY, rootZ, trunkHeight, radius) {
    // Check if root position is valid (Air or small plant) within bounds
    if (rootX < 0 || rootX >= CONFIG.CHUNK_SIZE || rootZ < 0 || rootZ >= CONFIG.CHUNK_SIZE || rootY < 0 || rootY >= CONFIG.CHUNK_HEIGHT) return;
    
    const rootIdx = getIndex(rootX, rootY, rootZ);
    const current = data[rootIdx];
    
    // Only place on Air, Foliage, or Snow/Carpet if we had it. 
    // Essentially, don't grow inside Stone, Wood, Concrete, etc.
    if (current !== BLOCK_TYPES.AIR && !isFoliage(current)) return;

    // Check space above for trunk to ensure we don't grow through a bridge or overhang
    for (let y = 0; y < trunkHeight; y++) {
         if (rootY + y >= CONFIG.CHUNK_HEIGHT) return;
         const idx = getIndex(rootX, rootY + y, rootZ);
         const blk = data[idx];
         if (blk !== BLOCK_TYPES.AIR && !isFoliage(blk)) return; // Something is in the way
    }

    // Place tree
    placeTree(data, rootX, rootY, rootZ, trunkHeight, radius);
}
