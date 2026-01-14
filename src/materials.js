import * as BABYLON from '@babylonjs/core';
import { waterVertexShader, waterFragmentShader, foliageVertexShader, foliageFragmentShader, leavesVertexShader, leavesFragmentShader, terrainVertexShader, terrainFragmentShader } from './shaders.js';

function createNoiseTexture(scene, size, flat = false) {
    const noiseTexture = new BABYLON.DynamicTexture("noiseTexture", size, scene, false);
    const ctx = noiseTexture.getContext();
    
    // Fill with noise
    const imgData = ctx.createImageData(size, size);
    for (let i = 0; i < imgData.data.length; i += 4) {
        // Visual Noise (Subtle)
        const val = Math.floor(Math.random() * 40) + 215; // 215-255 range
        
        if (flat) {
            // Flat white for plain color mode
            imgData.data[i] = 255;
            imgData.data[i+1] = 255;
            imgData.data[i+2] = 255;
        } else {
            // Textured mode
            imgData.data[i] = val;
            imgData.data[i+1] = val;
            imgData.data[i+2] = val;
        }
        
        // Alpha Noise (Full range for cutouts)
        // Always generate this so leaves have holes even in Flat mode (if enabled)
        imgData.data[i+3] = Math.floor(Math.random() * 255);
    }
    ctx.putImageData(imgData, 0, 0);

    noiseTexture.update();
    noiseTexture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    noiseTexture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    return noiseTexture;
}

function createCloudTexture(scene, size) {
    const cloudTexture = new BABYLON.DynamicTexture("cloudTexture", size, scene, false);
    const cloudCtx = cloudTexture.getContext();
    
    // Fill background with black
    cloudCtx.fillStyle = "black";
    cloudCtx.fillRect(0, 0, size, size);
    
    // Scale density based on size relative to 128px baseline
    // 128px had 15 blobs.
    const baseline = 128;
    const blobCount = Math.max(3, Math.floor(15 * (size / baseline))); 
    
    // Draw white blobs
    for (let i = 0; i < blobCount; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const radius = (Math.random() * 20 + 10) * (size / baseline); // Scale radius
        
        const grad = cloudCtx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, "rgba(255, 255, 255, 1)");
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        
        cloudCtx.fillStyle = grad;
        cloudCtx.beginPath();
        cloudCtx.arc(x, y, radius, 0, Math.PI * 2);
        cloudCtx.fill();
    }
    cloudTexture.update();
    cloudTexture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    cloudTexture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    return cloudTexture;
}

export function updateMaterialsTextures(scene, materials, quality) {
    let size = 32; // Default Low
    let flat = false;
    
    if (quality === 'flat') {
        size = 16;
        flat = true;
    }
    if (quality === 'medium') size = 128;
    if (quality === 'high') size = 512;
    
    console.log(`Updating texture quality: ${quality} (${size}px) ${flat ? '[FLAT]' : ''}`);

    // Dispose old textures if they exist
    if (materials.noiseTexture) materials.noiseTexture.dispose();
    if (materials.cloudTexture) materials.cloudTexture.dispose();

    // Create new
    materials.noiseTexture = createNoiseTexture(scene, size, flat);
    materials.cloudTexture = createCloudTexture(scene, size); // Clouds always need some texture or they look invisible/weird. Keep low res for flat.

    // Update Materials
    // 1. Terrain
    if (materials.terrain) {
        materials.terrain.diffuseTexture = materials.noiseTexture;
    }
    
    // 2. Water
    if (materials.water) {
        materials.water.setTexture("noiseTexture", materials.noiseTexture);
        materials.water.setTexture("cloudTexture", materials.cloudTexture);
    }
    
    // 3. Foliage
    if (materials.foliage) {
        materials.foliage.setTexture("cloudTexture", materials.cloudTexture);
    }
    
    // 4. Leaves
    if (materials.leaves) {
        materials.leaves.setTexture("cloudTexture", materials.cloudTexture);
        // Bind noise texture for alpha cutout
        materials.leaves.setTexture("noiseTexture", materials.noiseTexture);
    }
}

export function createMaterials(scene) {
    const materials = {};

    // 1. Terrain Material
    const terrainMaterial = new BABYLON.StandardMaterial("terrainMaterial", scene);
    terrainMaterial.specularColor = new BABYLON.Color3(0, 0, 0); // Matte look
    terrainMaterial.useVertexColors = true;
    terrainMaterial.backFaceCulling = true;
    
    // 2. Water Material
    const waterMaterial = new BABYLON.ShaderMaterial("waterMaterial", scene, {
        vertexSource: waterVertexShader,
        fragmentSource: waterFragmentShader,
    },
    {
        attributes: ["position", "normal", "uv", "color"],
        uniforms: [
            "world", "worldViewProjection", "view", "projection", 
            "time", "cameraPosition", "sunPosition", "noiseTexture", "cloudTexture",
            "vFogInfos", "vFogColor", "vSkyColor"
        ],
        needAlphaBlending: true
    });

    waterMaterial.backFaceCulling = false; // Allow seeing from underwater
    waterMaterial.forceDepthWrite = true; // Write depth to solve sorting artifacts
    waterMaterial.setFloat("time", 0);
    waterMaterial.setVector3("sunPosition", new BABYLON.Vector3(50, 100, 50));
    waterMaterial.setColor3("vSkyColor", new BABYLON.Color3(0.5, 0.7, 1.0));
    
    waterMaterial.onBind = (mesh) => {
        const effect = waterMaterial.getEffect();
        if (effect) {
            effect.setFloat4("vFogInfos", 
                scene.fogMode, 
                scene.fogStart, 
                scene.fogEnd, 
                scene.fogDensity
            );
            effect.setColor3("vFogColor", scene.fogColor);
        }
    };
    
    // 3. Foliage Material
    const foliageMaterial = new BABYLON.ShaderMaterial("foliageMaterial", scene, {
        vertexSource: foliageVertexShader,
        fragmentSource: foliageFragmentShader,
    },
    {
        attributes: ["position", "normal", "uv", "color"],
        uniforms: [
            "world", "worldViewProjection", "view", "projection",
            "time", "sunPosition", "cloudTexture",
            "vFogInfos", "vFogColor", "vLightDiffuse"
        ],
        needAlphaBlending: false 
    });

    foliageMaterial.backFaceCulling = false;
    foliageMaterial.setFloat("time", 0);
    foliageMaterial.setVector3("sunPosition", new BABYLON.Vector3(50, 100, 50));

    foliageMaterial.onBind = (mesh) => {
        const effect = foliageMaterial.getEffect();
        if (effect) {
            effect.setFloat4("vFogInfos", 
                scene.fogMode, 
                scene.fogStart, 
                scene.fogEnd, 
                scene.fogDensity
            );
            effect.setColor3("vFogColor", scene.fogColor);
        }
    };

    // 4. Leaves Material
    const leavesMaterial = new BABYLON.ShaderMaterial("leavesMaterial", scene, {
        vertexSource: leavesVertexShader,
        fragmentSource: leavesFragmentShader,
    },
    {
        attributes: ["position", "normal", "uv", "color"],
        uniforms: [
            "world", "worldViewProjection", "view", "projection",
            "time", "sunPosition", "cloudTexture",
            "vFogInfos", "vFogColor", "vLightDiffuse",
            "fancyLeaves", "noiseTexture"
        ],
        needAlphaBlending: false
    });

    leavesMaterial.backFaceCulling = false; 
    leavesMaterial.setFloat("time", 0);
    leavesMaterial.setFloat("fancyLeaves", 1.0); // Default to fancy
    leavesMaterial.setVector3("sunPosition", new BABYLON.Vector3(50, 100, 50));
    
    leavesMaterial.onBind = (mesh) => {
        const effect = leavesMaterial.getEffect();
        if (effect) {
            effect.setFloat4("vFogInfos", 
                scene.fogMode, 
                scene.fogStart, 
                scene.fogEnd, 
                scene.fogDensity
            );
            effect.setColor3("vFogColor", scene.fogColor);
        }
    };

    // 5. Lamp Material (Emissive)
    const lampMaterial = new BABYLON.StandardMaterial("lampMaterial", scene);
    lampMaterial.diffuseColor = new BABYLON.Color3(1.0, 0.9, 0.6);
    lampMaterial.emissiveColor = new BABYLON.Color3(1.0, 0.9, 0.6);
    lampMaterial.specularColor = new BABYLON.Color3(0, 0, 0);
    lampMaterial.backFaceCulling = true;

    materials.terrain = terrainMaterial;
    materials.water = waterMaterial;
    materials.foliage = foliageMaterial;
    materials.leaves = leavesMaterial;
    materials.lamp = lampMaterial;

    
    // Initialize textures (Default to Low for performance as requested)
    updateMaterialsTextures(scene, materials, 'low');

    return materials;
}