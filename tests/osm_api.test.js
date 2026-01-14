import { OSMAPI } from '../src/systems/osm/api.js';
import assert from 'assert';

console.log("Testing OSMAPI...");

// Mock global fetch
const originalFetch = global.fetch;
let mockResponseData = {};
let lastFetchUrl = "";
let lastFetchOptions = null;

global.fetch = async (url, options) => {
    lastFetchUrl = url;
    lastFetchOptions = options;
    return {
        ok: true,
        json: async () => mockResponseData
    };
};

const api = new OSMAPI();

// Test 1: Geocode
mockResponseData = [{ lat: "40.7128", lon: "-74.0060", display_name: "New York" }];
const location = await api.geocode("New York");

assert.ok(lastFetchUrl.includes("nominatim"), "Should call Nominatim");
assert.strictEqual(location.lat, 40.7128);
assert.strictEqual(location.lon, -74.0060);
assert.strictEqual(location.name, "New York");

// Test 2: Geocode Coordinates
// Should NOT call fetch, just parse string
lastFetchUrl = "";
const coords = await api.geocode("10.5, -20.5");
assert.strictEqual(lastFetchUrl, "", "Should not fetch for coordinates");
assert.strictEqual(coords.lat, 10.5);
assert.strictEqual(coords.lon, -20.5);

// Test 3: Fetch Area
mockResponseData = { elements: [] };
await api.fetchArea(0, 0, 1, 1);

assert.strictEqual(lastFetchUrl, "https://overpass-api.de/api/interpreter", "Should call Overpass");
assert.strictEqual(lastFetchOptions.method, "POST");
assert.ok(lastFetchOptions.body.includes("data="), "Body should contain data param");
assert.ok(lastFetchOptions.headers['Content-Type'] === 'application/x-www-form-urlencoded', "Content-Type must be form-urlencoded");

// Restore fetch
global.fetch = originalFetch;

console.log("OSMAPI Tests Passed! ✅");
