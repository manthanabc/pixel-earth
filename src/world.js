import * as BABYLON from '@babylonjs/core';
import { CONFIG, BLOCK_TYPES } from './config.js';
import { osmSystem } from './systems/osm.js';

export async function createWorld(scene, materials, storage) {
    const world = new World(scene, materials, storage);
    await world.init();
    return world;
}

class World {
    constructor(scene, materials, storage) {
        this.scene = scene;
        this.materials = materials;
        this.storage = storage;
        this.chunks = new Map(); // Key: "x,z", Value: { solidMesh, waterMesh, foliageMesh, isLoaded, blockData }
        
        // Worker Pool Setup
        this.workerCount = navigator.hardwareConcurrency || 4;
        this.workers = [];
        this.nextWorkerIndex = 0;
        
        for (let i = 0; i < this.workerCount; i++) {
            const worker = new Worker(new URL('./workers/chunkWorker.js', import.meta.url), { type: 'module' });
            worker.onmessage = this.handleWorkerMessage.bind(this);
            this.workers.push(worker);
        }
        
        this.pendingChunks = new Set();
        this.activeChunks = new Set();
        this.chunkMods = new Map(); // Key: "x,z", Value: Map<index, blockType>
        
        // Chunk Loading Queue
        this.chunkQueue = []; // Array of {x, z, dist}
        this.generatingChunks = new Set(); // Chunks currently being processed by workers
        
        this.playerChunk = { x: 0, z: 0 };
    }

    async init() {
        // Initial load around 0,0
        this.updateChunks(0, 0);
    }

    async reset() {
        // Clear all chunks
        for (const chunk of this.chunks.values()) {
            if (chunk.solidMesh) chunk.solidMesh.dispose();
            if (chunk.waterMesh) chunk.waterMesh.dispose();
            if (chunk.foliageMesh) chunk.foliageMesh.dispose();
            if (chunk.leavesMesh) chunk.leavesMesh.dispose();
            if (chunk.lampMesh) chunk.lampMesh.dispose();
        }
        this.chunks.clear();
        this.chunkMods.clear();
        this.chunkQueue = [];
        this.generatingChunks.clear();
        this.pendingChunks.clear();
        this.activeChunks.clear();
        
        // Clear workers? Or send clear signal
        this.workers.forEach(w => w.postMessage({ type: 'clearCache' }));
        
        // Reset player chunk tracking
        this.playerChunk = { x: 0, z: 0 };
        
        // Initial load will happen on next update loop or manual trigger
        // The main loop calls updateChunks every frame usually via update logic
        // But main.js handles the player reset
    }

    getWorker() {
        const worker = this.workers[this.nextWorkerIndex];
        this.nextWorkerIndex = (this.nextWorkerIndex + 1) % this.workerCount;
        return worker;
    }

    updateChunks(playerX, playerZ) {
        const chunkX = Math.floor(playerX / CONFIG.CHUNK_SIZE);
        const chunkZ = Math.floor(playerZ / CONFIG.CHUNK_SIZE);

        if (this.playerChunk.x === chunkX && this.playerChunk.z === chunkZ && this.chunks.size > 0) {
            return;
        }

        this.playerChunk = { x: chunkX, z: chunkZ };
        const renderDist = CONFIG.RENDER_DISTANCE;

        const newActiveChunks = new Set();

        // Identify chunks that should be visible
        // Load from center outwards to reduce pop-in perception
        const chunksToLoad = [];
        
        for (let x = -renderDist; x <= renderDist; x++) {
            for (let z = -renderDist; z <= renderDist; z++) {
                if (x * x + z * z > renderDist * renderDist) continue;

                const cx = chunkX + x;
                const cz = chunkZ + z;
                const key = `${cx},${cz}`;
                
                newActiveChunks.add(key);

                if (!this.chunks.has(key) && !this.pendingChunks.has(key)) {
                    chunksToLoad.push({ x: cx, z: cz, dist: x*x + z*z });
                }
            }
        }
        
        // Sort by distance
        chunksToLoad.sort((a, b) => a.dist - b.dist);
        
        // Add to queue instead of requesting immediately
        for (const chunk of chunksToLoad) {
            // Avoid duplicates in queue
            const key = `${chunk.x},${chunk.z}`;
            if (!this.generatingChunks.has(key)) {
                // Check if already in queue
                const inQueue = this.chunkQueue.find(c => c.x === chunk.x && c.z === chunk.z);
                if (!inQueue) {
                    this.chunkQueue.push(chunk);
                }
            }
        }

        // Process queue
        this.processChunkQueue();

        // Unload chunks that are no longer visible (with hysteresis)
        // Keep chunks that are within renderDist + 2
        const unloadDist = renderDist + 2;
        const unloadDistSq = unloadDist * unloadDist;

        for (const [key, chunk] of this.chunks) {
            // We can parse the key to get x,z or store it in chunk object
            // chunk object has blockData, but we didn't store x,z in the top level object explicitly 
            // except inside the meshes.
            // Let's parse the key
            const [cx, cz] = key.split(',').map(Number);
            
            const dx = cx - chunkX;
            const dz = cz - chunkZ;
            const distSq = dx*dx + dz*dz;

            if (distSq > unloadDistSq) {
                if (chunk.solidMesh) chunk.solidMesh.dispose();
                if (chunk.waterMesh) chunk.waterMesh.dispose();
                if (chunk.foliageMesh) chunk.foliageMesh.dispose();
                if (chunk.leavesMesh) chunk.leavesMesh.dispose();
                if (chunk.lampMesh) chunk.lampMesh.dispose();
                this.chunks.delete(key);
            }
        }

        this.activeChunks = newActiveChunks;
    }

    processChunkQueue() {
        // Sort queue by distance to current player chunk
        // This ensures if player moves fast, we prioritize new closest chunks
        this.chunkQueue.sort((a, b) => {
            const distA = Math.pow(a.x - this.playerChunk.x, 2) + Math.pow(a.z - this.playerChunk.z, 2);
            const distB = Math.pow(b.x - this.playerChunk.x, 2) + Math.pow(b.z - this.playerChunk.z, 2);
            return distA - distB;
        });

        // Simple concurrency limit: don't have too many pending at once
        // However, our workers can buffer. But we want to keep queue in main thread 
        // to allow re-sorting.
        // Let's say we allow 2 requests per worker to be "in flight"
        const maxInFlight = this.workerCount * 2;
        
        while (this.generatingChunks.size < maxInFlight && this.chunkQueue.length > 0) {
            const chunk = this.chunkQueue.shift();
            const key = `${chunk.x},${chunk.z}`;
            
            // If chunk became invalid (too far), skip
            // (Optional optimization, but let's keep it simple for now)
            
            this.generatingChunks.add(key);
            this.requestChunk(chunk.x, chunk.z);
        }
    }

    async requestChunk(x, z) {
        const key = `${x},${z}`;
        this.pendingChunks.add(key);
        
        let modifications = null;
        
        // Check memory cache first
        if (this.chunkMods.has(key)) {
             const modsMap = this.chunkMods.get(key);
             if (modsMap.size > 0) {
                 modifications = {};
                 for (const [index, block] of modsMap) {
                     modifications[index] = block;
                 }
             }
        } else if (this.storage) {
            // Load from storage if not in memory
            try {
                const modsMap = await this.storage.loadChunkModifications(x, z);
                if (modsMap) {
                    this.chunkMods.set(key, modsMap); // Cache it
                    if (modsMap.size > 0) {
                        modifications = {};
                        for (const [index, block] of modsMap) {
                            modifications[index] = block;
                        }
                    }
                } else {
                    this.chunkMods.set(key, new Map()); // Cache empty
                }
            } catch (e) {
                console.warn("Failed to load chunk mods", e);
            }
        }

        // Get OSM Features if available
        let osmFeatures = null;
        let chunkHeightMap = null; // 16x16 heightmap

        if (osmSystem && osmSystem.isLoaded) {
            osmFeatures = osmSystem.getFeaturesInChunk(x, z, CONFIG.CHUNK_SIZE);
            
            // Calculate heightmap for this chunk and its neighbors (3x3 chunk area = 48x48 blocks)
            // This allows the worker to correctly generate neighbor chunks for occlusion/AO without artifacts
            const regionSize = CONFIG.CHUNK_SIZE * 3;
            chunkHeightMap = new Int16Array(regionSize * regionSize);
            
            const startX = (x - 1) * CONFIG.CHUNK_SIZE;
            const startZ = (z - 1) * CONFIG.CHUNK_SIZE;
            
            for (let i = 0; i < regionSize; i++) {
                for (let j = 0; j < regionSize; j++) {
                    const wx = startX + i;
                    const wz = startZ + j;
                    chunkHeightMap[i + j * regionSize] = osmSystem.getElevation(wx, wz);
                }
            }

            // Pre-calculate feature floor heights using main thread elevation system
            // We need to pass a wider range of features if we want neighbors to be correct, 
            // but for now let's stick to the current chunk's features for floors.
            // Features list is already "loose" (includes buffer), so it might work for neighbors too.
            if (osmFeatures) {
                for (const f of osmFeatures) {
                    if (f.type === 'building' && f.floorY === undefined) {
                        const centerX = (f.bounds.minX + f.bounds.maxX) / 2;
                        const centerZ = (f.bounds.minZ + f.bounds.maxZ) / 2;
                        f.floorY = osmSystem.getElevation(centerX, centerZ);
                    }
                }
            }
        }
        
        this.getWorker().postMessage({
            type: 'generate',
            x: x,
            z: z,
            modifications: modifications,
            osmFeatures: osmFeatures,
            regionHeightMap: chunkHeightMap
        });
    }

    handleWorkerMessage(e) {
        const { chunkX, chunkZ, solid, water, foliage, leaves, lamp, blockData } = e.data;
        const key = `${chunkX},${chunkZ}`;

        this.pendingChunks.delete(key);
        this.generatingChunks.delete(key);

        // Process next in queue
        this.processChunkQueue();

        // If chunk is no longer needed (player moved away fast), don't build mesh
        if (!this.activeChunks.has(key)) return;

        // Dispose existing mesh if any (for updates)
        const existingChunk = this.chunks.get(key);
        if (existingChunk) {
            if (existingChunk.solidMesh) existingChunk.solidMesh.dispose();
            if (existingChunk.waterMesh) existingChunk.waterMesh.dispose();
            if (existingChunk.foliageMesh) existingChunk.foliageMesh.dispose();
            if (existingChunk.leavesMesh) existingChunk.leavesMesh.dispose();
            if (existingChunk.lampMesh) existingChunk.lampMesh.dispose();
        }

        const xPos = chunkX * CONFIG.CHUNK_SIZE;
        const zPos = chunkZ * CONFIG.CHUNK_SIZE;

        const solidMesh = this.createMesh(solid, `chunk_solid_${key}`, this.materials.terrain, xPos, zPos);
        const waterMesh = this.createMesh(water, `chunk_water_${key}`, this.materials.water, xPos, zPos);
        const foliageMesh = this.createMesh(foliage, `chunk_foliage_${key}`, this.materials.foliage, xPos, zPos);
        const leavesMesh = this.createMesh(leaves, `chunk_leaves_${key}`, this.materials.leaves, xPos, zPos);
        const lampMesh = this.createMesh(lamp, `chunk_lamp_${key}`, this.materials.lamp, xPos, zPos);
        
        if (solidMesh) {
            solidMesh.chunkX = chunkX;
            solidMesh.chunkZ = chunkZ;
        }

        // Add to chunks map
        this.chunks.set(key, { 
            solidMesh, 
            waterMesh,
            foliageMesh,
            leavesMesh,
            lampMesh,
            isLoaded: true,
            blockData: new Uint8Array(blockData) 
        });
    }

    createMesh(data, name, material, x, z) {
        if (!data || data.positions.length === 0) return null;

        const mesh = new BABYLON.Mesh(name, this.scene);
        mesh.position.set(x, 0, z);
        
        const vertexData = new BABYLON.VertexData();
        
        vertexData.positions = data.positions;
        vertexData.normals = data.normals;
        vertexData.uvs = data.uvs;
        vertexData.indices = data.indices;
        vertexData.colors = data.colors;

        vertexData.applyToMesh(mesh);
        
        mesh.material = material;
        mesh.freezeWorldMatrix();
        mesh.isPickable = (material === this.materials.terrain); // Only terrain is pickable for now
        
        // Shadow integration
        mesh.receiveShadows = true;
        if (this.scene.shadowGenerator) {
            // Water doesn't cast shadows typically in this simple engine to avoid artifacts
            if (material !== this.materials.water) {
                this.scene.shadowGenerator.addShadowCaster(mesh);
            }
        }
        
        return mesh;
    }

    getLoadedChunkCount() {
        return this.chunks.size;
    }
    
    isChunkLoaded(worldX, worldZ) {
        const chunkX = Math.floor(worldX / CONFIG.CHUNK_SIZE);
        const chunkZ = Math.floor(worldZ / CONFIG.CHUNK_SIZE);
        const key = `${chunkX},${chunkZ}`;
        return this.chunks.has(key) && this.chunks.get(key).isLoaded;
    }

    getBlockAt(worldX, worldY, worldZ) {
        const chunkX = Math.floor(worldX / CONFIG.CHUNK_SIZE);
        const chunkZ = Math.floor(worldZ / CONFIG.CHUNK_SIZE);
        const key = `${chunkX},${chunkZ}`;

        const chunk = this.chunks.get(key);
        if (!chunk || !chunk.blockData) return BLOCK_TYPES.AIR;

        const localX = ((worldX % CONFIG.CHUNK_SIZE) + CONFIG.CHUNK_SIZE) % CONFIG.CHUNK_SIZE;
        const localZ = ((worldZ % CONFIG.CHUNK_SIZE) + CONFIG.CHUNK_SIZE) % CONFIG.CHUNK_SIZE;
        const localY = Math.floor(worldY);

        if (localY < 0 || localY >= CONFIG.CHUNK_HEIGHT) return BLOCK_TYPES.AIR;

        const index = localX + localZ * CONFIG.CHUNK_SIZE + localY * CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE;
        return chunk.blockData[index];
    }

    async setBlockAt(worldX, worldY, worldZ, blockType) {
        const chunkX = Math.floor(worldX / CONFIG.CHUNK_SIZE);
        const chunkZ = Math.floor(worldZ / CONFIG.CHUNK_SIZE);
        const key = `${chunkX},${chunkZ}`;

        const chunk = this.chunks.get(key);
        if (!chunk || !chunk.blockData) return;

        const localX = ((worldX % CONFIG.CHUNK_SIZE) + CONFIG.CHUNK_SIZE) % CONFIG.CHUNK_SIZE;
        const localZ = ((worldZ % CONFIG.CHUNK_SIZE) + CONFIG.CHUNK_SIZE) % CONFIG.CHUNK_SIZE;
        const localY = Math.floor(worldY);

        if (localY < 0 || localY >= CONFIG.CHUNK_HEIGHT) return;

        const index = localX + localZ * CONFIG.CHUNK_SIZE + localY * CONFIG.CHUNK_SIZE * CONFIG.CHUNK_SIZE;
        
        // Update local data immediately
        chunk.blockData[index] = blockType;

        // Update Mods Cache
        if (!this.chunkMods.has(key)) {
            this.chunkMods.set(key, new Map());
        }
        const mods = this.chunkMods.get(key);
        mods.set(index, blockType);

        // Save to Storage
        if (this.storage) {
            this.storage.saveChunkModifications(chunkX, chunkZ, mods).catch(console.error);
        }

        // Broadcast update to all workers
        this.workers.forEach(worker => {
             worker.postMessage({
                type: 'updateBlock',
                x: chunkX,
                z: chunkZ,
                localX,
                localY,
                localZ,
                blockType
            });
        });

        // Request regeneration of this chunk
        this.getWorker().postMessage({
            type: 'generate',
            x: chunkX,
            z: chunkZ,
            modifications: Object.fromEntries(mods) // Send all mods to be safe
        });
        
        // Also check neighbors if on boundary
        this.checkNeighborUpdates(chunkX, chunkZ, localX, localY, localZ);
    }

    checkNeighborUpdates(cx, cz, lx, ly, lz) {
        // If block is on the edge, we might need to update neighbor chunks
        if (lx === 0) this.requestUpdate(cx - 1, cz);
        if (lx === CONFIG.CHUNK_SIZE - 1) this.requestUpdate(cx + 1, cz);
        if (lz === 0) this.requestUpdate(cx, cz - 1);
        if (lz === CONFIG.CHUNK_SIZE - 1) this.requestUpdate(cx, cz + 1);
    }

    requestUpdate(cx, cz) {
        const key = `${cx},${cz}`;
        let modifications = null;
        
        if (this.chunkMods.has(key)) {
             const modsMap = this.chunkMods.get(key);
             if (modsMap.size > 0) {
                 modifications = Object.fromEntries(modsMap);
             }
        }

        this.getWorker().postMessage({
            type: 'generate',
            x: cx,
            z: cz,
            modifications: modifications
        });
    }

    raycast(origin, direction, maxDistance = 10) {
        const step = 0.05;
        let currentPos = origin.clone();
        let dist = 0;

        while (dist < maxDistance) {
            const blockX = Math.floor(currentPos.x);
            const blockY = Math.floor(currentPos.y);
            const blockZ = Math.floor(currentPos.z);

            const blockType = this.getBlockAt(blockX, blockY, blockZ);

            if (blockType !== BLOCK_TYPES.AIR && blockType !== BLOCK_TYPES.WATER) {
                const normal = this.getHitNormal(currentPos, blockX, blockY, blockZ);
                return {
                    position: new BABYLON.Vector3(blockX, blockY, blockZ),
                    point: currentPos.clone(),
                    normal: normal,
                    blockType
                };
            }

            currentPos.addInPlace(direction.scale(step));
            dist += step;
        }

        return null;
    }

    getHitNormal(hitPoint, blockX, blockY, blockZ) {
        const center = new BABYLON.Vector3(blockX + 0.5, blockY + 0.5, blockZ + 0.5);
        const dir = hitPoint.subtract(center);
        
        const absX = Math.abs(dir.x);
        const absY = Math.abs(dir.y);
        const absZ = Math.abs(dir.z);

        if (absX > absY && absX > absZ) {
            return new BABYLON.Vector3(Math.sign(dir.x), 0, 0);
        } else if (absY > absZ) {
            return new BABYLON.Vector3(0, Math.sign(dir.y), 0);
        } else {
            return new BABYLON.Vector3(0, 0, Math.sign(dir.z));
        }
    }
}
