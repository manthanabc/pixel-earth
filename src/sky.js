import * as BABYLON from '@babylonjs/core';

function createCloudNoiseTexture(scene, size) {
    const texture = new BABYLON.DynamicTexture("cloudNoise", size, scene, false);
    const ctx = texture.getContext();
    
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, size, size);
    
    // Draw simple cloud shapes
    ctx.fillStyle = "white";
    // Adjust blur based on size
    const blurAmount = Math.max(1, Math.floor(20 * (size / 512)));
    ctx.filter = `blur(${blurAmount}px)`;
    
    // Scale parameters
    const blobCount = 40;
    const baseRadius = 20 * (size / 512); // Min radius
    const varRadius = 60 * (size / 512);  // Var radius
    
    for (let i = 0; i < blobCount; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const radius = Math.random() * varRadius + baseRadius;
        
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Wrap around for seamless (simple approximation)
        ctx.beginPath();
        ctx.arc(x + size, y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - size, y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + size, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y - size, radius, 0, Math.PI * 2);
        ctx.fill();
    }
    
    texture.update();
    texture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    texture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    return texture;
}

export function updateSkyQuality(sky, scene, quality) {
    let size = 64; // Default Low
    if (quality === 'flat') size = 32;
    if (quality === 'medium') size = 256;
    if (quality === 'high') size = 512;
    
    // Update Cloud Material texture
    if (sky.cloudMaterial) {
        if (sky.cloudMaterial.opacityTexture) {
            sky.cloudMaterial.opacityTexture.dispose();
        }
        sky.cloudMaterial.opacityTexture = createCloudNoiseTexture(scene, size);
        sky.cloudMaterial.opacityTexture.getAlphaFromRGB = true;
    }
}

export function createSky(scene) {
    // 1. Sun Mesh
    const sunMesh = BABYLON.MeshBuilder.CreateSphere("sun", { diameter: 15, segments: 16 }, scene);
    const sunMat = new BABYLON.StandardMaterial("sunMat", scene);
    sunMat.emissiveColor = new BABYLON.Color3(1, 0.9, 0.5);
    sunMat.disableLighting = true;
    sunMesh.material = sunMat;
    sunMesh.position = new BABYLON.Vector3(0, -100, 0); // Start hidden
    sunMesh.isPickable = false;

    // 2. Moon Mesh
    const moonMesh = BABYLON.MeshBuilder.CreateBox("moon", { size: 12 }, scene);
    const moonMat = new BABYLON.StandardMaterial("moonMat", scene);
    moonMat.emissiveColor = new BABYLON.Color3(0.9, 0.9, 1.0);
    moonMat.diffuseTexture = new BABYLON.Texture("https://assets.babylonjs.com/environments/moon.jpg", scene);
    moonMat.disableLighting = true;
    moonMesh.material = moonMat;
    moonMesh.position = new BABYLON.Vector3(0, -100, 0);
    moonMesh.isPickable = false;

    // 3. Clouds
    // We use a large sphere or cylinder with a noise texture
    const cloudsMesh = BABYLON.MeshBuilder.CreateGround("clouds", { width: 1000, height: 1000 }, scene);
    cloudsMesh.position.y = 100;
    
    const cloudMat = new BABYLON.StandardMaterial("cloudMat", scene);
    
    cloudMat.diffuseColor = new BABYLON.Color3(1, 1, 1);
    cloudMat.emissiveColor = new BABYLON.Color3(1, 1, 1); // Clouds glow slightly
    cloudMat.specularColor = new BABYLON.Color3(0, 0, 0);
    cloudMat.backFaceCulling = false;
    cloudMat.alpha = 0.8;
    cloudMat.disableLighting = true; // Flat shading for stylized look
    
    cloudsMesh.material = cloudMat;
    cloudsMesh.isPickable = false;
    
    // 4. Starfield (Textured Sphere)
    const starMesh = BABYLON.MeshBuilder.CreateSphere("stars", { diameter: 800, segments: 32 }, scene);
    const starMat = new BABYLON.StandardMaterial("starMat", scene);
    
    // Create dynamic texture for stars (Keep high res for stars as they are points? Or reduce?)
    // Let's keep stars separate or maybe reduce them too if needed. 
    // For now, let's leave stars as is (2048) or reduce slightly to 1024 for performance?
    // User asked for "lower texture quality a lot".
    // Let's reduce default star texture to 512.
    const starTexture = new BABYLON.DynamicTexture("starTex", 512, scene, false);
    const starCtx = starTexture.getContext();
    
    // Transparent background
    starCtx.fillStyle = "rgba(0,0,0,0)";
    starCtx.clearRect(0, 0, 512, 512);
    
    // Draw stars
    starCtx.fillStyle = "white";
    for(let i=0; i<1000; i++) { // Reduced count
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const size = Math.random() * 1.5 + 0.5;
        const opacity = Math.random();
        
        starCtx.globalAlpha = opacity;
        starCtx.beginPath();
        starCtx.arc(x, y, size, 0, Math.PI * 2);
        starCtx.fill();
    }
    starTexture.update();
    
    starMat.emissiveTexture = starTexture;
    starMat.opacityTexture = starTexture; // Use same texture for opacity (white = opaque, clear = transparent)
    starMat.disableLighting = true;
    starMat.backFaceCulling = false; // Render inside
    starMat.alpha = 0; // Start invisible, controlled by day/night cycle
    
    starMesh.material = starMat;
    starMesh.isPickable = false;
    starMesh.infiniteDistance = true; // Always stays with camera
    
    // Rotate slowly
    starMesh.rotation.y = 0;

    const sky = {
        sunMesh,
        moonMesh,
        cloudsMesh,
        cloudMaterial: cloudMat,
        starMesh
    };
    
    // Initialize with Low quality by default
    updateSkyQuality(sky, scene, 'low');

    return sky;
}