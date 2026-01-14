import { OSMAPI } from './api.js';
import { CoordinateSystem } from './coordinates.js';
import { OSMParser } from './parser.js';

export class OSMSystem {
    constructor() {
        this.api = new OSMAPI();
        this.coordinates = new CoordinateSystem();
        this.parser = new OSMParser(this.coordinates);
        
        this.features = [];
        this.loadedTiles = new Set();
        this.isLoaded = false;
    }

    setOrigin(lat, lon) {
        this.coordinates.setOrigin(lat, lon);
        this.features = [];
        this.loadedTiles.clear();
        this.isLoaded = true;
        
        console.log(`World Origin set to: ${lat}, ${lon}`);
    }

    async resolveLocation(query) {
        return await this.api.geocode(query);
    }

    async fetchArea(centerLat, centerLon, radiusMeters = 500) {
        if (!this.coordinates.origin) {
            this.setOrigin(centerLat, centerLon);
        }

        const tileKey = `${Math.floor(centerLat * 100)},${Math.floor(centerLon * 100)}`;
        if (this.loadedTiles.has(tileKey)) return;
        this.loadedTiles.add(tileKey);

        const dLat = radiusMeters / this.coordinates.metersPerLat;
        const dLon = radiusMeters / this.coordinates.metersPerLon;
        
        const minLat = centerLat - dLat;
        const maxLat = centerLat + dLat;
        const minLon = centerLon - dLon;
        const maxLon = centerLon + dLon;

        try {
            const data = await this.api.fetchArea(minLat, minLon, maxLat, maxLon);
            const newFeatures = this.parser.parse(data);
            this.features.push(...newFeatures);
            console.log(`Loaded ${newFeatures.length} new OSM elements. Total: ${this.features.length}`);
        } catch (e) {
            console.error("Failed to fetch/parse area", e);
        }
    }

    getFeaturesInChunk(chunkX, chunkZ, chunkSize) {
        const minX = chunkX * chunkSize;
        const minZ = chunkZ * chunkSize;
        const maxX = minX + chunkSize;
        const maxZ = minZ + chunkSize;
        
        const buffer = 20;

        return this.features.filter(f => {
            return !(f.bounds.maxX < minX - buffer ||
                     f.bounds.minX > maxX + buffer ||
                     f.bounds.maxZ < minZ - buffer ||
                     f.bounds.minZ > maxZ + buffer);
        });
    }

    // Proxy methods for compatibility if needed
    toLatLon(x, z) { return this.coordinates.toLatLon(x, z); }
    toWorld(lat, lon) { return this.coordinates.toWorld(lat, lon); }
}

export const osmSystem = new OSMSystem();
