export class OSMParser {
    constructor(coordinateSystem) {
        this.coordinateSystem = coordinateSystem;
    }

    parse(data) {
        const nodes = new Map();
        const features = [];
        
        // Safety check
        if (!data || !data.elements) {
            console.warn("OSMParser: No elements in data");
            return features;
        }
        
        // Helper to process geometry points
        const processPoints = (geometry) => {
            if (!geometry) return null;
            return geometry.map(pt => {
                return this.coordinateSystem.toWorld(pt.lat, pt.lon);
            }).filter(p => p !== null);
        };

        // Process elements (Ways and Relations)
        for (const el of data.elements) {
            if (el.type === 'way' || el.type === 'relation') {
                if (!el.tags) continue;

                let points = null;

                // Handle 'out geom' format
                if (el.geometry) {
                    points = processPoints(el.geometry);
                } 
                // Fallback for old format (nodes) - mainly for backward compatibility if needed
                else if (el.nodes && nodes.size > 0) {
                     points = el.nodes.map(id => {
                        const n = nodes.get(id);
                        if (!n) return null;
                        return this.coordinateSystem.toWorld(n.lat, n.lon);
                    }).filter(p => p !== null);
                }

                if (!points || points.length < 2) continue;

                let type = 'unknown';
                let subtype = null;
                let height = 0;
                let width = 0; // For roads

                if (el.tags.building) {
                    type = 'building';
                    
                    // Determine subtype for better visualization
                    if (el.tags.building && el.tags.building !== 'yes') {
                        subtype = el.tags.building;
                    } else if (el.tags.amenity) {
                        subtype = el.tags.amenity; // school, hospital, parking, etc.
                    } else if (el.tags.office) {
                        subtype = el.tags.office; // 'it', 'government', etc.
                    } else if (el.tags.shop) {
                        subtype = el.tags.shop; // 'supermarket', 'clothes', etc.
                    } else if (el.tags.tourism) {
                        subtype = el.tags.tourism; // 'hotel', 'museum', 'attraction'
                    } else if (el.tags.landuse) {
                        subtype = el.tags.landuse;
                    }

                    // Parse levels or height
                    if (el.tags['building:levels']) {
                        height = parseInt(el.tags['building:levels']) * 3.5; // ~3.5m per floor
                    } else if (el.tags.height) {
                        height = parseFloat(el.tags.height);
                    } else {
                        // Default height based on subtype
                        if (subtype === 'apartments' || subtype === 'office') height = 12;
                        else if (subtype === 'industrial') height = 10;
                        else if (subtype === 'house' || subtype === 'residential') height = 6;
                        else height = 8; // Default 2 stories
                    }

                    // Parse Material/Color hints
                    let material = null;
                    if (el.tags['building:material']) material = el.tags['building:material'];
                    else if (el.tags['building:colour']) {
                        const col = el.tags['building:colour'].toLowerCase();
                        if (col.includes('red') || col.includes('brown') || col.includes('brick')) material = 'brick';
                        else if (col.includes('white') || col.includes('beige') || col.includes('cream')) material = 'plaster';
                        else if (col.includes('glass') || col.includes('blue')) material = 'glass';
                        else if (col.includes('metal') || col.includes('silver') || col.includes('grey')) material = 'metal';
                        else if (col.includes('wood')) material = 'wood';
                        else if (col.includes('stone') || col.includes('grey')) material = 'stone';
                    }
                    
                    // Store variant for worker
                    if (material === 'brick' && !subtype) subtype = 'residential'; // fallback hint

                } else if (el.tags.highway) {
                    type = 'road';
                    width = this.getRoadWidth(el.tags.highway);
                } else if (el.tags.natural === 'water' || el.tags.water) {
                    type = 'water';
                } else if (el.tags.leisure === 'park' || el.tags.landuse === 'grass' || el.tags.landuse === 'village_green') {
                    type = 'park';
                } else if (el.tags.natural === 'sand' || el.tags.natural === 'beach') {
                    type = 'sand';
                } else if (el.tags.natural === 'wood' || el.tags.natural === 'scrub' || el.tags.landuse === 'forest') {
                    type = 'forest';
                } else if (el.tags.landuse === 'industrial') {
                    type = 'industrial';
                } else if (el.tags.landuse === 'commercial' || el.tags.landuse === 'retail') {
                    type = 'commercial';
                } else if (el.tags.landuse === 'residential') {
                    type = 'residential';
                } else if (el.tags.landuse === 'cemetery') {
                    type = 'cemetery';
                } else if (el.tags.amenity === 'parking') {
                    type = 'parking';
                } else if (el.tags.tourism === 'attraction' || el.tags.tourism === 'museum' || el.tags.tourism === 'zoo') {
                     type = 'commercial'; // Treat as commercial area
                     subtype = el.tags.tourism;
                } else if (el.tags.amenity) {
                    // Generic amenity handling for areas (schools, hospitals, etc)
                    type = 'commercial';
                    subtype = el.tags.amenity;
                } else if (el.tags.leisure === 'garden' || el.tags.leisure === 'playground') {
                    type = 'park';
                } else if (el.tags.leisure === 'pitch' || el.tags.leisure === 'stadium' || el.tags.leisure === 'sports_centre') {
                    type = 'sport';
                } else {
                    // Skip unknown types to reduce noise
                    continue;
                }

                // Add bounding box for fast culling
                let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
                for (const p of points) {
                    minX = Math.min(minX, p.x);
                    minZ = Math.min(minZ, p.z);
                    maxX = Math.max(maxX, p.x);
                    maxZ = Math.max(maxZ, p.z);
                }

                features.push({
                    id: el.id,
                    type,
                    subtype,
                    points,
                    tags: el.tags,
                    height,
                    width,
                    material: material, // Use the parsed/inferred material
                    color: el.tags['building:colour'] || null,
                    bounds: { minX, minZ, maxX, maxZ }
                });
            }
        }
        return features;
    }

    getRoadWidth(type) {
        switch(type) {
            case 'motorway': return 12;
            case 'trunk': return 10;
            case 'primary': return 8;
            case 'secondary': return 7;
            case 'tertiary': return 6;
            case 'residential': return 5;
            case 'service': return 3;
            default: return 4;
        }
    }
}
