export class CoordinateSystem {
    constructor() {
        this.origin = null; // { lat, lon }
        this.metersPerLat = 111132.92;
        this.metersPerLon = 111412.84; 
    }

    setOrigin(lat, lon) {
        this.origin = { lat, lon };
        // Calculate meters per degree longitude at this latitude
        // cos(lat) * earth_circumference / 360
        this.metersPerLon = Math.cos(lat * Math.PI / 180) * 40075000 / 360;
    }

    toLatLon(x, z) {
        if (!this.origin) return null;
        const dLat = z / this.metersPerLat;
        const dLon = x / this.metersPerLon;
        return {
            lat: this.origin.lat + dLat,
            lon: this.origin.lon + dLon
        };
    }

    toWorld(lat, lon) {
        if (!this.origin) return { x: 0, z: 0 };
        const z = (lat - this.origin.lat) * this.metersPerLat;
        const x = (lon - this.origin.lon) * this.metersPerLon;
        return { x, z };
    }
}
