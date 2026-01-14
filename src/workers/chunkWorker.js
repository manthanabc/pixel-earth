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

self.onmessage = (e) => {
    const { type, x, z, modifications, osmFeatures } = e.data;
    
    if (type === 'generate') {
        const result = generateChunkMesh(x, z, modifications, osmFeatures);
        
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
    }
};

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

function getChunkData(cx, cz, osmFeatures) {
    const key = `${cx},${cz}`;
    if (chunkCache.has(key)) {
        // If we have cached data, we return it. 
        // NOTE: If we switch between OSM and Procedural, we depend on 'clearCache' message to invalidate this.
        return chunkCache.get(key);
    }

    const data = new Uint8Array(CONFIG.CHUNK_SIZE * CONFIG.CHUNK_HEIGHT * CONFIG.CHUNK_SIZE);
    
    // If we have OSM features, use city generation mode
    if (osmFeatures && osmFeatures.length > 0) {
        generateCityChunk(data, cx, cz, osmFeatures);
    } else {
        generateProceduralChunk(data, cx, cz);
    }

    chunkCache.set(key, data);
    return data;
}

function generateCityChunk(data, cx, cz, features) {
    const groundY = 30;
    
    // 1. Fill base terrain (Flat)
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            for (let y = 0; y < CONFIG.CHUNK_HEIGHT; y++) {
                const idx = getIndex(x, y, z);
                if (y === 0) data[idx] = BLOCK_TYPES.BEDROCK;
                else if (y < groundY) data[idx] = BLOCK_TYPES.DIRT;
                else if (y === groundY) data[idx] = BLOCK_TYPES.GRASS;
                else data[idx] = BLOCK_TYPES.AIR;
            }
        }
    }

    // 2. Rasterize Features
    for (let x = 0; x < CONFIG.CHUNK_SIZE; x++) {
        for (let z = 0; z < CONFIG.CHUNK_SIZE; z++) {
            const wx = cx * CONFIG.CHUNK_SIZE + x;
            const wz = cz * CONFIG.CHUNK_SIZE + z;
            const idxGround = getIndex(x, groundY, z);

            // Check features
            // We prioritize: Building > Road > Water > Park
            
            let isBuilding = false;
            let buildingHeight = 0;
            let isRoad = false;
            let isWater = false;
            let isPark = false;

            for (const f of features) {
                // Quick bounding box check
                if (wx < f.bounds.minX || wx > f.bounds.maxX || wz < f.bounds.minZ || wz > f.bounds.maxZ) continue;

                if (f.type === 'road') {
                    // Distance check to line segments
                    if (isPointNearLineString(wx, wz, f.points, f.width / 2)) {
                        isRoad = true;
                    }
                } else if (f.type === 'building') {
                     if (isPointInPolygon(wx, wz, f.points)) {
                         isBuilding = true;
                         buildingHeight = Math.floor(f.height); // Height in meters approx blocks
                     }
                } else if (f.type === 'water') {
                    if (isPointInPolygon(wx, wz, f.points)) {
                        isWater = true;
                    }
                } else if (f.type === 'park') {
                    if (isPointInPolygon(wx, wz, f.points)) {
                        isPark = true;
                    }
                }
            }

            // Apply to blocks
            if (isBuilding) {
                // Foundation
                data[idxGround] = BLOCK_TYPES.CONCRETE;
                
                // Walls and floors
                const roofY = Math.min(groundY + buildingHeight, CONFIG.CHUNK_HEIGHT - 1);
                
                for (let y = groundY + 1; y <= roofY; y++) {
                    const idx = getIndex(x, y, z);
                    
                    if (y === roofY) {
                         data[idx] = BLOCK_TYPES.ROOF;
                    } else {
                        // Simple window logic: every few blocks
                        if ((x % 4 !== 0 && z % 4 !== 0) && (y % 4 !== 0)) {
                             // Interior (optional, for now solid or empty?)
                             // Let's make buildings solid for performance and simplicity
                             // Or just walls? Point-in-polygon is true for interior too.
                             // To make walls only, we need distance to edge. Expensive.
                             // Let's make them "Office blocks" - Glass with concrete floors
                             if (y % 4 === 0) data[idx] = BLOCK_TYPES.CONCRETE; // Floor
                             else data[idx] = BLOCK_TYPES.GLASS;
                        } else {
                            data[idx] = BLOCK_TYPES.CONCRETE; // Pillars/Floors
                        }
                        
                        // Override: if it's the outer shell (we don't know easily without edge check), 
                        // but filling it solid is fine.
                        // Actually, let's just make it BRICK or CONCRETE solid for now.
                        // data[idx] = BLOCK_TYPES.BRICK;
                    }
                }
            } else if (isRoad) {
                data[idxGround] = BLOCK_TYPES.ASPHALT;
                // Clear above road
                for (let y = groundY + 1; y < groundY + 5; y++) {
                     data[getIndex(x, y, z)] = BLOCK_TYPES.AIR;
                }
            } else if (isWater) {
                // Carve down a bit?
                data[getIndex(x, groundY, z)] = BLOCK_TYPES.WATER;
                data[getIndex(x, groundY-1, z)] = BLOCK_TYPES.SAND;
            } else if (isPark) {
                data[idxGround] = BLOCK_TYPES.GRASS;
                // Maybe add a tree?
                if (Math.random() < 0.05) {
                    placeTree(data, x, groundY + 1, z, 4, 2);
                }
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

function generateChunkMesh(cx, cz, modifications) {
    const currentChunk = getChunkData(cx, cz);
    
    // Apply modifications
    if (modifications) {
        for (const idx in modifications) {
            currentChunk[idx] = modifications[idx];
        }
    }
    
    // Neighbors for boundary checks
    const neighbors = {
        xPos: getChunkData(cx + 1, cz),
        xNeg: getChunkData(cx - 1, cz),
        zPos: getChunkData(cx, cz + 1),
        zNeg: getChunkData(cx, cz - 1)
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

    return {
        chunkX: cx,
        chunkZ: cz,
        solid: solidMesh,
        water: waterMesh,
        leaves: leavesMesh,
        foliage: foliageMesh,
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
                        } else { // Solid
                            const isSolid1 = (b1 !== BLOCK_TYPES.AIR && b1 !== BLOCK_TYPES.WATER && b1 !== BLOCK_TYPES.ICE && b1 !== BLOCK_TYPES.LEAVES && !isFoliage(b1));
                            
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
