export class OSMAPI {
    constructor() {
        this.overpassUrls = [
            'https://overpass-api.de/api/interpreter',
            'https://lz4.overpass-api.de/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter'
        ];
        this.currentUrlIndex = 0;
        this.nominatimUrl = 'https://nominatim.openstreetmap.org/search';
        
        // Rate limiting
        this.requestQueue = [];
        this.isProcessingQueue = false;
        this.minRequestInterval = 200; // Reduced from 1000ms to 200ms for faster loading with lightweight requests
        this.lastRequestTime = 0;
    }


    async fetchArea(minLat, minLon, maxLat, maxLon) {
        return new Promise((resolve, reject) => {
            this.requestQueue.push({
                minLat, minLon, maxLat, maxLon,
                resolve, reject
            });
            this.processQueue();
        });
    }

    async processQueue() {
        if (this.isProcessingQueue || this.requestQueue.length === 0) return;
        
        this.isProcessingQueue = true;

        while (this.requestQueue.length > 0) {
            const now = Date.now();
            const timeSinceLast = now - this.lastRequestTime;
            
            if (timeSinceLast < this.minRequestInterval) {
                await new Promise(r => setTimeout(r, this.minRequestInterval - timeSinceLast));
            }

            const req = this.requestQueue.shift();
            this.lastRequestTime = Date.now();

            try {
                const data = await this.executeFetch(req.minLat, req.minLon, req.maxLat, req.maxLon);
                req.resolve(data);
            } catch (e) {
                req.reject(e);
            }
        }

        this.isProcessingQueue = false;
    }

    async executeFetch(minLat, minLon, maxLat, maxLon) {
        // [timeout:10] to fail fast or [timeout:60] to wait longer? 
        // 504 is gateway timeout, usually meaning the backend script took too long.
        // Let's try setting a reasonable timeout in QL and maybe reducing data if needed.
        const query = `
            [out:json][timeout:25];
            (
              way["building"](${minLat},${minLon},${maxLat},${maxLon});
              relation["building"](${minLat},${minLon},${maxLat},${maxLon});
              
              way["highway"](${minLat},${minLon},${maxLat},${maxLon});
              
              way["natural"="water"](${minLat},${minLon},${maxLat},${maxLon});
              relation["natural"="water"](${minLat},${minLon},${maxLat},${maxLon});
              
              way["leisure"="park"](${minLat},${minLon},${maxLat},${maxLon});
              relation["leisure"="park"](${minLat},${minLon},${maxLat},${maxLon});
              
              way["landuse"](${minLat},${minLon},${maxLat},${maxLon});
              relation["landuse"](${minLat},${minLon},${maxLat},${maxLon});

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

        let lastError;
        
        // Try each server
        for (let i = 0; i < this.overpassUrls.length; i++) {
            const url = this.overpassUrls[(this.currentUrlIndex + i) % this.overpassUrls.length];
            
            try {
                console.log(`Fetching OSM data from ${url}...`);
                const response = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded'
                    },
                    body: "data=" + encodeURIComponent(query)
                });
                
                if (!response.ok) {
                    // If 429 (Too Many Requests) or 504 (Timeout), try next server
                    if (response.status === 429 || response.status === 504 || response.status >= 500) {
                        console.warn(`Server ${url} returned ${response.status}. Trying next...`);
                        continue;
                    }
                    throw new Error(`Overpass API error: ${response.status} ${response.statusText}`);
                }

                // If successful, update current index to prefer this server next time
                this.currentUrlIndex = (this.currentUrlIndex + i) % this.overpassUrls.length;
                return await response.json();
            } catch (e) {
                console.error(`Fetch failed for ${url}:`, e);
                lastError = e;
            }
        }
        
        throw lastError || new Error("All Overpass servers failed.");
    }

    async fetchElevation(locations) {
        // locations: array of {latitude, longitude}
        // Free API: https://api.open-elevation.com/api/v1/lookup
        // Limit: usually ~100 locations per request recommended
        
        const url = 'https://api.open-elevation.com/api/v1/lookup';
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ locations })
            });

            if (!response.ok) {
                // If API fails, return null so caller can use fallback
                console.warn(`Elevation API returned ${response.status}`);
                return null;
            }

            const data = await response.json();
            return data.results; // [{latitude, longitude, elevation}, ...]
        } catch (e) {
            console.warn("Elevation fetch failed:", e);
            return null;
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
