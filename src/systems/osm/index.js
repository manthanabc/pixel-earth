import { OSMAPI } from './api.js';
import { CoordinateSystem } from './coordinates.js';
import { OSMParser } from './parser.js';
import { calculateHeight } from '../../terrainGen.js';

export class OSMSystem {
    constructor() {
        this.api = new OSMAPI();
        this.coordinates = new CoordinateSystem();
        this.parser = new OSMParser(this.coordinates);
        
        // key: "latGrid,lonGrid", value: [features]
        this.tileFeatures = new Map();
        
        // Elevation tiles: key: "latGrid,lonGrid", value: { width, height, minLat, ... data: [] }
        this.elevationTiles = new Map();

        // Set of loaded tile keys "latGrid,lonGrid"
        this.loadedTiles = new Set();
        
        this.isLoaded = false;
        
        // Elevation data
        this.elevation = null;
        this.baseElevation = 550; // Default base elevation (Pune approx)
        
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
        this.elevationTiles.clear(); // Clear dynamic elevation tiles
        this.loadedTiles.clear();
        this.elevation = null; // Clear elevation data for new location
        this.baseElevation = null; // Reset base elevation, wait for data to calibrate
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
                this.baseElevation = elevationData.minElevation || 550;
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
            const radius = 1; // Fetch 3x3 area (1 neighbor in each direction) to ensure seamless view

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

                        tilesToFetch.push({ key, minLat, minLon, maxLat, maxLon, dist: i*i + j*j });
                    }
                }
            }

            // Prioritize center tiles
            tilesToFetch.sort((a, b) => a.dist - b.dist);

            // Fetch tiles in parallel blocks of 2 to speed up but not overwhelm
            // Or just sequential is fine if data is small now.
            // With 'out geom', response is much faster.
            
            const batchSize = 3; // Increased parallel batch size
            for (let i = 0; i < tilesToFetch.length; i += batchSize) {
                const batch = tilesToFetch.slice(i, i + batchSize);
                await Promise.all(batch.map(tile => {
                    console.log(`Streaming OSM tile ${tile.key}...`);
                    return this.fetchTile(tile.key, tile.minLat, tile.minLon, tile.maxLat, tile.maxLon);
                }));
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
            // Prepare elevation grid (approx 100m resolution for dynamic tiles)
            // 0.01 deg ~ 1111m. Reduce to 9 steps (10x10 = 100 points) to be safe with API limits (usually 100)
            const steps = 9; 
            const locations = [];
            for (let i = 0; i <= steps; i++) {
                for (let j = 0; j <= steps; j++) {
                    const lat = minLat + (i / steps) * (maxLat - minLat);
                    const lon = minLon + (j / steps) * (maxLon - minLon);
                    locations.push({ latitude: lat, longitude: lon });
                }
            }

            // Fetch OSM and Elevation in parallel
            const [osmData, elevResults] = await Promise.all([
                this.api.fetchArea(minLat, minLon, maxLat, maxLon),
                this.api.fetchElevation(locations)
            ]);

            // Process OSM
            const newFeatures = this.parser.parse(osmData);
            this.tileFeatures.set(key, newFeatures);
            
            // Process Elevation
            if (elevResults && elevResults.length === locations.length) {
                const elevData = new Float32Array(locations.length);
                let minTileElev = Infinity;
                
                for(let k = 0; k < elevResults.length; k++) {
                    const e = elevResults[k].elevation || 560;
                    elevData[k] = e;
                    if (e < minTileElev) minTileElev = e;
                }
                
                // Calibrate base elevation if not set (first dynamic load)
                if (this.baseElevation === null) {
                    this.baseElevation = minTileElev;
                    console.log(`Calibrated world base elevation to ${this.baseElevation}m`);
                }
                
                this.elevationTiles.set(key, {
                    width: steps + 1,
                    height: steps + 1,
                    minLat, minLon, maxLat, maxLon,
                    data: elevData
                });
            }

            // Calculate world bounds of this tile to notify world
            if (this.onDataLoaded) {
                 const p1 = this.coordinates.toWorld(minLat, minLon);
                 const p2 = this.coordinates.toWorld(maxLat, maxLon);
                 
                 const bMinX = Math.min(p1.x, p2.x);
                 const bMinZ = Math.min(p1.z, p2.z);
                 const bMaxX = Math.max(p1.x, p2.x);
                 const bMaxZ = Math.max(p1.z, p2.z);
                 
                 // Notify even if no features, so terrain can update? 
                 // Currently world only cares about chunks, but maybe useful.
                 if (newFeatures.length > 0) {
                     this.onDataLoaded({ minX: bMinX, minZ: bMinZ, maxX: bMaxX, maxZ: bMaxZ });
                 }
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
        // 1. Try static elevation data first (if we are within its bounds)
        if (this.elevation) {
            const elev = this.elevation;
            const geo = this.toLatLon(worldX, worldZ);
            
            if (geo && 
                geo.lat >= elev.minLat && geo.lat <= elev.maxLat &&
                geo.lon >= elev.minLon && geo.lon <= elev.maxLon) {
                
                return this.getInterpolatedElevationFromGrid(geo.lat, geo.lon, elev, this.baseElevation);
            }
        }
        
        // 2. Try dynamic elevation tiles
        const geo = this.toLatLon(worldX, worldZ);
        if (geo) {
            const gridSize = 0.01;
            const latGrid = Math.floor(geo.lat / gridSize);
            const lonGrid = Math.floor(geo.lon / gridSize);
            const key = `${latGrid},${lonGrid}`;
            
            const tile = this.elevationTiles.get(key);
            if (tile) {
                // Use consistent world baseline
                // If baseElevation not yet calibrated, use the tile's own data or fallback
                const base = this.baseElevation !== null ? this.baseElevation : (tile.data[0] || 560);
                return this.getInterpolatedElevationFromGrid(geo.lat, geo.lon, tile, base);
            }
        }

        // Fallback to procedural terrain if no real data is available
        // This ensures the world looks good even without OSM elevation
        return calculateHeight(worldX, worldZ);
    }
    
    getInterpolatedElevationFromGrid(lat, lon, grid, baseElev) {
        // Calculate grid position
        const latRatio = (lat - grid.minLat) / (grid.maxLat - grid.minLat);
        const lonRatio = (lon - grid.minLon) / (grid.maxLon - grid.minLon);
        
        // Map to grid coordinates (float)
        // Use (width - 1) because indices go from 0 to width-1
        const gridX = lonRatio * (grid.width - 1);
        const gridY = latRatio * (grid.height - 1);
        
        // Clamp to valid range
        const gx = Math.max(0, Math.min(grid.width - 1.001, gridX));
        const gy = Math.max(0, Math.min(grid.height - 1.001, gridY));
        
        // Integer parts (top-left)
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        
        // Neighbor (bottom-right)
        const x1 = Math.min(x0 + 1, grid.width - 1);
        const y1 = Math.min(y0 + 1, grid.height - 1);
        
        // Fractional parts for interpolation weights
        const dx = gx - x0;
        const dy = gy - y0;
        
        // Fetch 4 samples
        const h00 = grid.data[y0 * grid.width + x0];
        const h10 = grid.data[y0 * grid.width + x1];
        const h01 = grid.data[y1 * grid.width + x0];
        const h11 = grid.data[y1 * grid.width + x1];
        
        // Bilinear interpolation
        // Interpolate along X
        const h0 = h00 * (1 - dx) + h10 * dx;
        const h1 = h01 * (1 - dx) + h11 * dx;
        
        // Interpolate along Y
        const h = h0 * (1 - dy) + h1 * dy;
        
        // Static data/Tile data is absolute elevation (e.g. 560m)
        // Convert to Game Y: SEA_LEVEL + (Real - Base)
        const realElevation = h || 560; // fallback if NaN
        const minElev = baseElev || 560;
        
        return Math.floor(30 + (realElevation - minElev));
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
