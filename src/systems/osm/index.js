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
        
        // Elevation data
        this.elevation = null;
        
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
        this.elevation = null; // Clear elevation data for new location
        this.isLoaded = true;
        this.lastUpdatePos = { x: 0, z: 0 };
        
        console.log(`World Origin set to: ${lat}, ${lon}`);
    }

    async init() {
        // Check URL params for city
        const params = new URLSearchParams(window.location.search);
        const city = params.get('city') || 'pune';
        
        console.log(`Loading static OSM data for ${city}...`);
        
        try {
            const response = await fetch(`/data/${city}.json`);
            if (!response.ok) throw new Error(`Failed to load static data: ${response.status}`);
            
            const rawData = await response.json();
            
            // Handle new format with osm and elevation, or old format
            let osmData, elevationData;
            
            // Metadata check
            if (rawData.metadata && rawData.metadata.bounds) {
                const b = rawData.metadata.bounds;
                const centerLat = (b.minLat + b.maxLat) / 2;
                const centerLon = (b.minLon + b.maxLon) / 2;
                this.setOrigin(centerLat, centerLon);
            } else {
                // Fallback for Pune if no metadata (should not happen with new generator)
                this.setOrigin(18.520, 73.855);
            }

            if (rawData.osm) {
                osmData = rawData.osm;
                elevationData = rawData.elevation;
                console.log("Loaded combined OSM + Elevation data");
            } else {
                osmData = rawData;
                elevationData = null;
                console.log("Loaded OSM-only data (no elevation)");
            }
            
            // Store elevation data
            if (elevationData) {
                this.elevation = elevationData;
                console.log(`Elevation grid: ${elevationData.width}x${elevationData.height}, range: ${elevationData.minElevation?.toFixed(1)}m - ${elevationData.maxElevation?.toFixed(1)}m`);
            }
            
            // Parse features using the parser (which uses the coordinate system we just set)
            const features = this.parser.parse(osmData);
            console.log(`Loaded ${features.length} features from static file.`);
            
            // Distribute features into the grid map
            const gridSize = 0.005;
            
            for (const feature of features) {
                // We need to associate this feature with grid tiles it overlaps.
                // Since feature.points are in World Space (meters), convert back to Lat/Lon for grid keys?
                // Or just keep a global list for the static area?
                // For performance, spatial partitioning is better.
                
                // Simple approach: Use center point of feature
                const centerX = (feature.bounds.minX + feature.bounds.maxX) / 2;
                const centerZ = (feature.bounds.minZ + feature.bounds.maxZ) / 2;
                
                const centerGeo = this.coordinates.toLatLon(centerX, centerZ);
                if (centerGeo) {
                    const latGrid = Math.floor(centerGeo.lat / gridSize);
                    const lonGrid = Math.floor(centerGeo.lon / gridSize);
                    
                    // We might need to add to multiple tiles if it's large, but center is usually enough for 
                    // the 3x3 chunk loading logic in getFeaturesInChunk to catch it?
                    // getFeaturesInChunk checks 3x3 OSM tiles.
                    
                    const key = `${latGrid},${lonGrid}`;
                    if (!this.tileFeatures.has(key)) {
                        this.tileFeatures.set(key, []);
                        this.loadedTiles.add(key);
                    }
                    this.tileFeatures.get(key).push(feature);
                }
            }
            
            console.log(`Static data distributed into ${this.tileFeatures.size} tiles.`);
            
            // Notify world that data is loaded for the whole static bounds
            // Data bounds approx:
            const p1 = this.coordinates.toWorld(18.51, 73.84);
            const p2 = this.coordinates.toWorld(18.53, 73.86);
             
            if (this.onDataLoaded) {
                 this.onDataLoaded({ 
                     minX: Math.min(p1.x, p2.x), 
                     minZ: Math.min(p1.z, p2.z), 
                     maxX: Math.max(p1.x, p2.x), 
                     maxZ: Math.max(p1.z, p2.z) 
                 });
            }

        } catch (e) {
            console.error("Failed to load static OSM data:", e);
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

            // Define larger grid size (0.01 degrees ~ 1100m) to reduce requests
            const gridSize = 0.01;
            const radius = 0; // Only fetch the current tile (1 tile instead of 9)

            const centerLatGrid = Math.floor(centerGeo.lat / gridSize);
            const centerLonGrid = Math.floor(centerGeo.lon / gridSize);

            const tilesToFetch = [];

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

                        tilesToFetch.push({ key, minLat, minLon, maxLat, maxLon });
                    }
                }
            }

            // Fetch tiles sequentially to avoid rate limiting
            for (const tile of tilesToFetch) {
                console.log(`Streaming OSM tile ${tile.key}...`);
                await this.fetchTile(tile.key, tile.minLat, tile.minLon, tile.maxLat, tile.maxLon);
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
        const keepRadius = 3; // Keep tiles within ~3km
        const gridSize = 0.01; // Match streaming grid size
        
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

        // Use larger grid size (0.01 degrees ~ 1100m) to reduce requests
        const gridSize = 0.01;
        // Limit to just the center tile (1 request) for teleport
        const gridRadius = 0;

        const centerLatGrid = Math.floor(centerLat / gridSize);
        const centerLonGrid = Math.floor(centerLon / gridSize);

        const tilesToFetch = [];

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

                    tilesToFetch.push({ key, minLat, minLon, maxLat, maxLon });
                }
            }
        }

        if (tilesToFetch.length > 0) {
            console.log(`Fetching ${tilesToFetch.length} OSM tile(s)...`);
            
            // Fetch tiles sequentially
            for (const tile of tilesToFetch) {
                try {
                    await this.fetchTile(tile.key, tile.minLat, tile.minLon, tile.maxLat, tile.maxLon);
                } catch (e) {
                    console.warn(`Failed to fetch tile ${tile.key}:`, e.message);
                }
            }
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

        const gridSize = 0.01; // Match streaming grid size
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
    
    // Get elevation at world coordinates (meters)
    getElevation(worldX, worldZ) {
        if (!this.elevation) return 30; // Default sea level if no elevation data
        
        const elev = this.elevation;
        
        // Convert world coords to lat/lon
        const geo = this.toLatLon(worldX, worldZ);
        if (!geo) return 30;
        
        // Check bounds
        if (geo.lat < elev.minLat || geo.lat > elev.maxLat ||
            geo.lon < elev.minLon || geo.lon > elev.maxLon) {
            return 30;
        }
        
        // Calculate grid position
        const latRatio = (geo.lat - elev.minLat) / (elev.maxLat - elev.minLat);
        const lonRatio = (geo.lon - elev.minLon) / (elev.maxLon - elev.minLon);
        
        const gridX = Math.floor(lonRatio * elev.width);
        const gridY = Math.floor(latRatio * elev.height);
        
        // Clamp to grid bounds
        const x = Math.max(0, Math.min(elev.width - 1, gridX));
        const y = Math.max(0, Math.min(elev.height - 1, gridY));
        
        const idx = y * elev.width + x;
        const realElevation = elev.data[idx] || 560; // Pune average
        
        // Convert real-world elevation to game Y coordinate
        // Normalize: subtract minimum elevation and scale
        const minElev = elev.minElevation || 550;
        const gameY = 30 + (realElevation - minElev); // 30 is base game level
        
        return Math.floor(gameY);
    }
    
    // Get elevation data bounds in world coordinates
    getElevationBounds() {
        if (!this.elevation) return null;
        
        const p1 = this.toWorld(this.elevation.minLat, this.elevation.minLon);
        const p2 = this.toWorld(this.elevation.maxLat, this.elevation.maxLon);
        
        return {
            minX: Math.min(p1.x, p2.x),
            maxX: Math.max(p1.x, p2.x),
            minZ: Math.min(p1.z, p2.z),
            maxZ: Math.max(p1.z, p2.z)
        };
    }
}

export const osmSystem = new OSMSystem();
