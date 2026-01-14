import { OSMAPI } from './api.js';
import { CoordinateSystem } from './coordinates.js';
import { OSMParser } from './parser.js';

export class OSMSystem {
    constructor() {
        this.api = new OSMAPI();
        this.coordinates = new CoordinateSystem();
        this.parser = new OSMParser(this.coordinates);
        
        // key: "latGrid,lonGrid", value: [features]
        this.tileFeatures = new Map();
        
        // Set of loaded tile keys "latGrid,lonGrid"
        this.loadedTiles = new Set();
        
        this.isLoaded = false;
        
        // Streaming state
        this.lastUpdatePos = { x: 0, z: 0 };
        this.updateThreshold = 100; // Meters moved before checking for new tiles
        this.isFetching = false;
        this.pendingUpdates = false;
        
        this.onDataLoaded = null; // Callback (bounds) => {}
    }


    setOrigin(lat, lon) {
        this.coordinates.setOrigin(lat, lon);
        this.tileFeatures.clear();
        this.loadedTiles.clear();
        this.isLoaded = true;
        this.lastUpdatePos = { x: 0, z: 0 };
        
        console.log(`World Origin set to: ${lat}, ${lon}`);
    }

    async init() {
        // Prefetch Pune, India (18.5204, 73.8567) as default location
        if (!this.coordinates.origin) {
            console.log("Initializing default location (Pune)...");
            this.setOrigin(18.5204, 73.8567);
            try {
                // Fetch smaller radius (500m) to speed up initial load (approx 3x3 grid = 9 requests)
                // 9 requests * 1.0s delay = ~9s loading time
                await this.fetchArea(18.5204, 73.8567, 500);
            } catch (e) {
                console.warn("Initial OSM fetch failed, starting with empty world:", e);
            }
        }
    }

    // Called every frame or periodically from main loop
    update(playerX, playerZ) {
        if (!this.isLoaded) return;

        const dist = Math.sqrt(
            Math.pow(playerX - this.lastUpdatePos.x, 2) + 
            Math.pow(playerZ - this.lastUpdatePos.z, 2)
        );

        if (dist > this.updateThreshold) {
            this.lastUpdatePos = { x: playerX, z: playerZ };
            this.streamArea(playerX, playerZ);
            this.pruneDistantTiles(playerX, playerZ);
        }
    }

    async streamArea(x, z) {
        if (this.isFetching) {
            this.pendingUpdates = true;
            return;
        }

        this.isFetching = true;
        
        try {
            const centerGeo = this.toLatLon(x, z);
            if (!centerGeo) return;

            // Define grid size (0.005 degrees ~ 550m)
            const gridSize = 0.005;
            const radius = 1; // 1 grid cell radius (3x3 grid = ~1.5km x 1.5km)

            const centerLatGrid = Math.floor(centerGeo.lat / gridSize);
            const centerLonGrid = Math.floor(centerGeo.lon / gridSize);

            const promises = [];

            for (let i = -radius; i <= radius; i++) {
                for (let j = -radius; j <= radius; j++) {
                    const latGrid = centerLatGrid + i;
                    const lonGrid = centerLonGrid + j;
                    const key = `${latGrid},${lonGrid}`;

                    if (!this.loadedTiles.has(key)) {
                        this.loadedTiles.add(key);
                        
                        const minLat = latGrid * gridSize;
                        const minLon = lonGrid * gridSize;
                        const maxLat = (latGrid + 1) * gridSize;
                        const maxLon = (lonGrid + 1) * gridSize;

                        promises.push(this.fetchTile(key, minLat, minLon, maxLat, maxLon));
                    }
                }
            }

            if (promises.length > 0) {
                console.log(`Streaming ${promises.length} new OSM tiles...`);
                await Promise.all(promises);
            }

        } catch (e) {
            console.error("Stream update failed:", e);
        } finally {
            this.isFetching = false;
            if (this.pendingUpdates) {
                this.pendingUpdates = false;
                // Retry immediately if we moved while fetching
                this.update(this.lastUpdatePos.x, this.lastUpdatePos.z);
            }
        }
    }

    async fetchTile(key, minLat, minLon, maxLat, maxLon) {
        try {
            const data = await this.api.fetchArea(minLat, minLon, maxLat, maxLon);
            const newFeatures = this.parser.parse(data);
            
            this.tileFeatures.set(key, newFeatures);
            
            // Calculate world bounds of this tile to notify world
            if (this.onDataLoaded && newFeatures.length > 0) {
                 const p1 = this.coordinates.toWorld(minLat, minLon);
                 const p2 = this.coordinates.toWorld(maxLat, maxLon);
                 
                 const bMinX = Math.min(p1.x, p2.x);
                 const bMinZ = Math.min(p1.z, p2.z);
                 const bMaxX = Math.max(p1.x, p2.x);
                 const bMaxZ = Math.max(p1.z, p2.z);
                 
                 this.onDataLoaded({ minX: bMinX, minZ: bMinZ, maxX: bMaxX, maxZ: bMaxZ });
            }

        } catch (e) {
            console.warn(`Failed to fetch tile ${minLat},${minLon}`, e);
            // Remove from loadedTiles so we can retry later if visited again
            this.loadedTiles.delete(key);
        }
    }

    pruneDistantTiles(playerX, playerZ) {
        const keepRadius = 4; // Approx 2km
        const gridSize = 0.005;
        
        const centerGeo = this.toLatLon(playerX, playerZ);
        if (!centerGeo) return;
        
        const centerLatGrid = Math.floor(centerGeo.lat / gridSize);
        const centerLonGrid = Math.floor(centerGeo.lon / gridSize);
        
        const toRemove = [];
        
        for (const key of this.loadedTiles) {
            const [latGrid, lonGrid] = key.split(',').map(Number);
            
            const dLat = Math.abs(latGrid - centerLatGrid);
            const dLon = Math.abs(lonGrid - centerLonGrid);
            
            if (dLat > keepRadius || dLon > keepRadius) {
                toRemove.push(key);
            }
        }
        
        if (toRemove.length > 0) {
            // console.log(`Pruning ${toRemove.length} distant OSM tiles`);
            toRemove.forEach(key => {
                this.loadedTiles.delete(key);
                this.tileFeatures.delete(key);
            });
        }
    }

    async resolveLocation(query) {
        return await this.api.geocode(query);
    }


    async fetchArea(centerLat, centerLon, radiusMeters = 500) {
        if (!this.coordinates.origin) {
            this.setOrigin(centerLat, centerLon);
        }

        const gridSize = 0.005;
        const gridRadius = Math.ceil(radiusMeters / 550); 

        const centerLatGrid = Math.floor(centerLat / gridSize);
        const centerLonGrid = Math.floor(centerLon / gridSize);

        const promises = [];

        for (let i = -gridRadius; i <= gridRadius; i++) {
            for (let j = -gridRadius; j <= gridRadius; j++) {
                const latGrid = centerLatGrid + i;
                const lonGrid = centerLonGrid + j;
                const key = `${latGrid},${lonGrid}`;

                if (!this.loadedTiles.has(key)) {
                    this.loadedTiles.add(key);
                    
                    const minLat = latGrid * gridSize;
                    const minLon = lonGrid * gridSize;
                    const maxLat = (latGrid + 1) * gridSize;
                    const maxLon = (lonGrid + 1) * gridSize;

                    promises.push(this.fetchTile(key, minLat, minLon, maxLat, maxLon));
                }
            }
        }

        if (promises.length > 0) {
            console.log(`Initial Fetch: Streaming ${promises.length} tiles...`);
            await Promise.all(promises);
        }
    }

    getFeaturesInChunk(chunkX, chunkZ, chunkSize) {
        const minX = chunkX * chunkSize;
        const minZ = chunkZ * chunkSize;
        const maxX = minX + chunkSize;
        const maxZ = minZ + chunkSize;
        
        const buffer = 20;

        // Optimization: Calculate which OSM tile this chunk belongs to
        // and only check features from that tile and its neighbors.
        const centerX = (chunkX + 0.5) * chunkSize;
        const centerZ = (chunkZ + 0.5) * chunkSize;
        
        const centerGeo = this.toLatLon(centerX, centerZ);
        if (!centerGeo) return []; // Should not happen if origin is set

        const gridSize = 0.005;
        const latGrid = Math.floor(centerGeo.lat / gridSize);
        const lonGrid = Math.floor(centerGeo.lon / gridSize);
        
        const result = [];
        
        // Check 3x3 grid of OSM tiles around the chunk to catch features crossing tile boundaries
        for (let i = -1; i <= 1; i++) {
            for (let j = -1; j <= 1; j++) {
                const key = `${latGrid + i},${lonGrid + j}`;
                const features = this.tileFeatures.get(key);
                
                if (features) {
                    for (const f of features) {
                        if (!(f.bounds.maxX < minX - buffer ||
                                f.bounds.minX > maxX + buffer ||
                                f.bounds.maxZ < minZ - buffer ||
                                f.bounds.minZ > maxZ + buffer)) {
                            result.push(f);
                        }
                    }
                }
            }
        }
        
        return result;
    }

    // Proxy methods for compatibility if needed
    toLatLon(x, z) { return this.coordinates.toLatLon(x, z); }
    toWorld(lat, lon) { return this.coordinates.toWorld(lat, lon); }
}

export const osmSystem = new OSMSystem();
