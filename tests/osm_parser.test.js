import { OSMParser } from '../src/systems/osm/parser.js';
import assert from 'assert';

console.log("Testing OSMParser...");

// Mock Coordinate System
class MockCoords {
    toWorld(lat, lon) {
        return { x: lon, z: lat }; // Simple pass-through for easy verification
    }
}

const parser = new OSMParser(new MockCoords());

// Mock Data
const mockData = {
    elements: [
        // Nodes
        { type: 'node', id: 1, lat: 0, lon: 0 },
        { type: 'node', id: 2, lat: 0, lon: 10 },
        { type: 'node', id: 3, lat: 10, lon: 10 },
        { type: 'node', id: 4, lat: 10, lon: 0 },
        
        // Building Way
        {
            type: 'way',
            id: 100,
            nodes: [1, 2, 3, 4, 1], // Closed loop
            tags: {
                building: 'yes',
                'building:levels': '3'
            }
        },
        
        // Road Way
        {
            type: 'way',
            id: 101,
            nodes: [1, 3], // Diagonal
            tags: {
                highway: 'primary'
            }
        },

        // Ignored node (no way)
        { type: 'node', id: 99, lat: 50, lon: 50 }
    ]
};

const features = parser.parse(mockData);

// Test 1: Feature Count
assert.strictEqual(features.length, 2, "Should parse 2 features (Building + Road)");

// Test 2: Building
const building = features.find(f => f.type === 'building');
assert.ok(building, "Building not found");
assert.strictEqual(building.height, 3 * 3.5, "Building height incorrect");
assert.strictEqual(building.points.length, 5, "Building should have 5 points");
// Check bounds
assert.strictEqual(building.bounds.minX, 0);
assert.strictEqual(building.bounds.maxX, 10);
assert.strictEqual(building.bounds.minZ, 0);
assert.strictEqual(building.bounds.maxZ, 10);

// Test 3: Road
const road = features.find(f => f.type === 'road');
assert.ok(road, "Road not found");
assert.strictEqual(road.width, 8, "Primary road width should be 8");
assert.strictEqual(road.points.length, 2, "Road should have 2 points");

console.log("OSMParser Tests Passed! ✅");
