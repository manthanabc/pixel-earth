import * as BABYLON from '@babylonjs/core';
import { CONFIG } from './config.js';

export async function createEnvironment(scene) {
    // Calculate fog density based on render distance
    // We want the fog to be thick at the edge of the render distance
    const viewDistance = CONFIG.RENDER_DISTANCE * CONFIG.CHUNK_SIZE;
    
    // Exponential fog density calculation
    // factor = exp(-(density * distance)^2)
    // We want factor ~0.05 at viewDistance
    // ln(0.05) ~= -3
    // (density * viewDistance)^2 = 3
    // density = sqrt(3) / viewDistance
    const density = Math.sqrt(3) / viewDistance;

    scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
    scene.fogDensity = density;
    scene.fogColor = new BABYLON.Color3(0.75, 0.85, 0.95); // Slightly brighter sky color

    // Remove static skybox to allow dynamic day/night cycle
    // We rely on the clear color and our custom sky elements (Sun, Moon, Stars)
    scene.clearColor = scene.fogColor;

    return null;
}
