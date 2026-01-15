import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const getArg = (name, def) => {
    const idx = args.indexOf(`--${name}`);
    return idx !== -1 ? args[idx + 1] : def;
};

// Default: Pune Area (Central area)
const latArg = getArg('lat', '18.520');
const lonArg = getArg('lon', '73.855');
const radiusArg = getArg('radius', '0.005'); // Degrees (approx 500m)
const nameArg = getArg('name', 'pune');

const centerLat = parseFloat(latArg);
const centerLon = parseFloat(lonArg);
const radius = parseFloat(radiusArg);

const minLat = centerLat - radius;
const minLon = centerLon - radius;
const maxLat = centerLat + radius;
const maxLon = centerLon + radius;

// Elevation grid resolution (meters between samples)
const ELEVATION_RESOLUTION = 30; // 30 meter grid to reduce API calls

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const ELEVATION_URL = 'https://api.open-elevation.com/api/v1/lookup';

console.log("=== MCEarth Data Prefetcher ===");
console.log(`Target: ${nameArg}`);
console.log(`Center: ${centerLat}, ${centerLon}`);
console.log(`BBox: ${minLat.toFixed(4)},${minLon.toFixed(4)} to ${maxLat.toFixed(4)},${maxLon.toFixed(4)}`);

const outDir = path.resolve(__dirname, '../public/data');
const outFile = path.join(outDir, `${nameArg}.json`);

async function fetchOSMData() {
    console.log("\n[1/2] Fetching OSM data from Overpass API...");
    
    const osmQuery = `
        [out:json][timeout:60];
        (
          way["building"](${minLat},${minLon},${maxLat},${maxLon});
          way["highway"](${minLat},${minLon},${maxLat},${maxLon});
          way["natural"="water"](${minLat},${minLon},${maxLat},${maxLon});
          way["leisure"](${minLat},${minLon},${maxLat},${maxLon});
          way["landuse"](${minLat},${minLon},${maxLat},${maxLon});
          way["amenity"](${minLat},${minLon},${maxLat},${maxLon});
          way["shop"](${minLat},${minLon},${maxLat},${maxLon});
          way["office"](${minLat},${minLon},${maxLat},${maxLon});
          way["tourism"](${minLat},${minLon},${maxLat},${maxLon});
          way["natural"="sand"](${minLat},${minLon},${maxLat},${maxLon});
          way["natural"="wood"](${minLat},${minLon},${maxLat},${maxLon});
          way["natural"="scrub"](${minLat},${minLon},${maxLat},${maxLon});
        );
        out geom;
    `;
    
    const response = await fetch(OVERPASS_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'McEarth-Prefetcher/1.0'
        },
        body: "data=" + encodeURIComponent(osmQuery)
    });

    if (!response.ok) {
        throw new Error(`Overpass HTTP error: ${response.status}`);
    }

    const data = await response.json();
    console.log(`  Received ${data.elements?.length || 0} OSM elements.`);
    return data;
}

async function fetchElevationGrid() {
    console.log("\n[2/2] Fetching elevation data...");
    
    // Calculate grid dimensions
    const metersPerLatDegree = 111132.92;
    const metersPerLonDegree = Math.cos((minLat + maxLat) / 2 * Math.PI / 180) * 40075000 / 360;
    
    const widthMeters = (maxLon - minLon) * metersPerLonDegree;
    const heightMeters = (maxLat - minLat) * metersPerLatDegree;
    
    const gridWidth = Math.ceil(widthMeters / ELEVATION_RESOLUTION);
    const gridHeight = Math.ceil(heightMeters / ELEVATION_RESOLUTION);
    
    console.log(`  Grid size: ${gridWidth} x ${gridHeight} (${gridWidth * gridHeight} points)`);
    console.log(`  Area: ${widthMeters.toFixed(0)}m x ${heightMeters.toFixed(0)}m`);
    
    // Build location list
    const locations = [];
    for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
            const lat = minLat + (y / gridHeight) * (maxLat - minLat);
            const lon = minLon + (x / gridWidth) * (maxLon - minLon);
            locations.push({ latitude: lat, longitude: lon });
        }
    }
    
    // Fetch in batches (API limit is 100 per request)
    const BATCH_SIZE = 100;
    const elevations = new Float32Array(locations.length);
    
    for (let i = 0; i < locations.length; i += BATCH_SIZE) {
        const batch = locations.slice(i, i + BATCH_SIZE);
        const progress = ((i / locations.length) * 100).toFixed(1);
        process.stdout.write(`\r  Fetching elevations... ${progress}%`);
        
        try {
            const response = await fetch(ELEVATION_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ locations: batch })
            });
            
            if (!response.ok) {
                console.warn(`\n  Warning: Elevation API returned ${response.status}, using fallback`);
                // Fallback to flat elevation
                for (let j = 0; j < batch.length; j++) {
                    elevations[i + j] = 560; // Pune's average elevation ~560m
                }
            } else {
                const data = await response.json();
                for (let j = 0; j < data.results.length; j++) {
                    elevations[i + j] = data.results[j].elevation || 560;
                }
            }
        } catch (e) {
            console.warn(`\n  Warning: Elevation fetch failed, using fallback: ${e.message}`);
            for (let j = 0; j < batch.length; j++) {
                elevations[i + j] = 560;
            }
        }
        
        // Rate limit: wait 1.5 seconds between requests
        await new Promise(r => setTimeout(r, 1500));
    }
    
    console.log("\r  Fetching elevations... 100%   ");
    
    // Calculate min/max for normalization info
    let minElev = Infinity, maxElev = -Infinity;
    for (const e of elevations) {
        if (e < minElev) minElev = e;
        if (e > maxElev) maxElev = e;
    }
    
    console.log(`  Elevation range: ${minElev.toFixed(1)}m - ${maxElev.toFixed(1)}m`);
    
    return {
        width: gridWidth,
        height: gridHeight,
        resolution: ELEVATION_RESOLUTION,
        minLat, minLon, maxLat, maxLon,
        minElevation: minElev,
        maxElevation: maxElev,
        data: Array.from(elevations) // Convert to regular array for JSON
    };
}

async function main() {
    try {
        if (!fs.existsSync(outDir)) {
            fs.mkdirSync(outDir, { recursive: true });
        }
        
        // Check if we have existing OSM data we can reuse
        let osmData = null;
        if (fs.existsSync(outFile)) {
            console.log("\nFound existing data file, checking format...");
            try {
                const existing = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
                if (existing.osm) {
                    osmData = existing.osm;
                    console.log("  Reusing existing OSM data");
                } else if (existing.elements) {
                    osmData = existing;
                    console.log("  Converting old format OSM data");
                }
            } catch (e) {
                console.log("  Could not parse existing file, will refetch");
            }
        }
        
        // Fetch OSM if not available
        if (!osmData) {
            osmData = await fetchOSMData();
        } else {
            console.log("\n[1/2] Using cached OSM data");
        }
        
        // Fetch elevation data
        const elevationData = await fetchElevationGrid();
        
        // Combine into single file
        const combinedData = {
            osm: osmData,
            elevation: elevationData,
            metadata: {
                bounds: { minLat, minLon, maxLat, maxLon },
                generatedAt: new Date().toISOString()
            }
        };
        
        fs.writeFileSync(outFile, JSON.stringify(combinedData));
        
        console.log(`\n=== Complete ===`);
        console.log(`Saved to: ${outFile}`);
        console.log(`Size: ${(fs.statSync(outFile).size / 1024 / 1024).toFixed(2)} MB`);
        
    } catch (error) {
        console.error("\nFetch failed:", error);
        process.exit(1);
    }
}

main();
