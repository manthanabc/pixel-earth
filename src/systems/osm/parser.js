export class OSMParser {
    constructor(coordinateSystem) {
        this.coordinateSystem = coordinateSystem;
    }

    parse(data) {
        const nodes = new Map();
        const features = [];
        
        // First pass: Index nodes
        for (const el of data.elements) {
            if (el.type === 'node') {
                nodes.set(el.id, { lat: el.lat, lon: el.lon });
            }
        }

        // Second pass: Process ways
        for (const el of data.elements) {
            if (el.type === 'way' && el.nodes) {
                const points = el.nodes.map(id => {
                    const n = nodes.get(id);
                    if (!n) return null;
                    return this.coordinateSystem.toWorld(n.lat, n.lon);
                }).filter(p => p !== null);

                if (points.length < 2) continue;

                let type = 'unknown';
                let height = 0;
                let width = 0; // For roads

                if (el.tags.building) {
                    type = 'building';
                    // Parse levels or height
                    if (el.tags['building:levels']) {
                        height = parseInt(el.tags['building:levels']) * 3.5; // ~3.5m per floor
                    } else if (el.tags.height) {
                        height = parseFloat(el.tags.height);
                    } else {
                        height = 8; // Default 2 stories
                    }
                } else if (el.tags.highway) {
                    type = 'road';
                    width = this.getRoadWidth(el.tags.highway);
                } else if (el.tags.natural === 'water') {
                    type = 'water';
                } else if (el.tags.leisure === 'park' || el.tags.landuse === 'grass') {
                    type = 'park';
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
                    points,
                    tags: el.tags,
                    height,
                    width,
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
