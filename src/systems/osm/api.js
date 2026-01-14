export class OSMAPI {
    constructor() {
        this.overpassUrl = 'https://overpass-api.de/api/interpreter';
        this.nominatimUrl = 'https://nominatim.openstreetmap.org/search';
    }

    async fetchArea(minLat, minLon, maxLat, maxLon) {
        const query = `
            [out:json];
            (
              way["building"](${minLat},${minLon},${maxLat},${maxLon});
              way["highway"](${minLat},${minLon},${maxLat},${maxLon});
              way["natural"="water"](${minLat},${minLon},${maxLat},${maxLon});
              way["leisure"="park"](${minLat},${minLon},${maxLat},${maxLon});
              relation["building"](${minLat},${minLon},${maxLat},${maxLon});
            );
            (._;>;);
            out body;
        `;

        try {
            console.log("Fetching OSM data...");
            const response = await fetch(this.overpassUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: "data=" + encodeURIComponent(query)
            });
            
            if (!response.ok) {
                 throw new Error(`Overpass API error: ${response.status} ${response.statusText}`);
            }

            return await response.json();
        } catch (e) {
            console.error("OSM Fetch failed:", e);
            throw e;
        }
    }

    async geocode(query) {
        // Check if query is coordinates (Lat, Lon)
        const coordMatch = query.match(/^(-?\d+(\.\d+)?),\s*(-?\d+(\.\d+)?)$/);
        if (coordMatch) {
            return {
                lat: parseFloat(coordMatch[1]),
                lon: parseFloat(coordMatch[3]),
                name: `Coordinates: ${coordMatch[1]}, ${coordMatch[3]}`
            };
        }

        try {
            const url = `${this.nominatimUrl}?format=json&q=${encodeURIComponent(query)}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Geocoding error: ${res.status}`);
            const data = await res.json();
            if (data && data.length > 0) {
                return {
                    lat: parseFloat(data[0].lat),
                    lon: parseFloat(data[0].lon),
                    name: data[0].display_name
                };
            }
        } catch (e) {
            console.error("Geocoding failed:", e);
        }
        return null;
    }
}
