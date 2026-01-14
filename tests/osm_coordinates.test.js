import { CoordinateSystem } from '../src/systems/osm/coordinates.js';
import assert from 'assert';

console.log("Testing CoordinateSystem...");

const coords = new CoordinateSystem();

// Test 1: Default state
assert.strictEqual(coords.origin, null, "Origin should be null initially");

// Test 2: Set Origin
const lat = 48.8584; // Paris
const lon = 2.2945;
coords.setOrigin(lat, lon);
assert.deepStrictEqual(coords.origin, { lat, lon }, "Origin not set correctly");

// Test 3: toWorld (Origin)
const worldOrigin = coords.toWorld(lat, lon);
assert.ok(Math.abs(worldOrigin.x) < 0.001, "Origin X should be 0");
assert.ok(Math.abs(worldOrigin.z) < 0.001, "Origin Z should be 0");

// Test 4: toWorld (Offset)
// Move 0.001 degrees North (Lat + 0.001)
const newLat = lat + 0.001;
const worldNorth = coords.toWorld(newLat, lon);
// 1 deg lat ~ 111132.92m -> 0.001 deg ~ 111.13m
const expectedZ = 0.001 * 111132.92;
assert.ok(Math.abs(worldNorth.z - expectedZ) < 1.0, `Expected Z ~ ${expectedZ}, got ${worldNorth.z}`);
assert.ok(Math.abs(worldNorth.x) < 0.001, "X should remain 0 for pure North movement");

// Test 5: toLatLon (Inverse)
const backToGeo = coords.toLatLon(worldNorth.x, worldNorth.z);
assert.ok(Math.abs(backToGeo.lat - newLat) < 0.000001, "Inverse Lat failed");
assert.ok(Math.abs(backToGeo.lon - lon) < 0.000001, "Inverse Lon failed");

console.log("CoordinateSystem Tests Passed! ✅");
