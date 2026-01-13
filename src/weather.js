import * as BABYLON from '@babylonjs/core';

export class WeatherSystem {
    constructor(scene, player) {
        this.scene = scene;
        this.player = player;
        this.currentBiome = 'PLAINS';
        this.targetIntensity = 0;
        this.currentIntensity = 0;
        this.enabled = true;
        
        // Systems
        this.rainSystem = null;
        this.snowSystem = null;
        
        this.initSystems();
    }

    initSystems() {
        // Create textures procedurally
        const rainTexture = this.createRainTexture();
        const snowTexture = this.createSnowTexture();

        // --- Rain System ---
        // Use GPUParticleSystem for performance if supported
        if (BABYLON.GPUParticleSystem.IsSupported) {
            this.rainSystem = new BABYLON.GPUParticleSystem("rain", { capacity: 10000 }, this.scene);
        } else {
            this.rainSystem = new BABYLON.ParticleSystem("rain", 2000, this.scene);
        }

        this.rainSystem.particleTexture = rainTexture;
        this.rainSystem.emitter = this.player.camera; // Will follow camera
        
        // Emitter shape (Box around player)
        // We want rain to spawn above player
        this.rainSystem.minEmitBox = new BABYLON.Vector3(-20, 15, -20);
        this.rainSystem.maxEmitBox = new BABYLON.Vector3(20, 20, 20);
        
        this.rainSystem.color1 = new BABYLON.Color4(0.7, 0.8, 1.0, 0.5);
        this.rainSystem.color2 = new BABYLON.Color4(0.7, 0.8, 1.0, 0.5);
        this.rainSystem.colorDead = new BABYLON.Color4(0.7, 0.8, 1.0, 0.0);

        this.rainSystem.minSize = 0.1;
        this.rainSystem.maxSize = 0.2;
        this.rainSystem.minLifeTime = 1.0;
        this.rainSystem.maxLifeTime = 1.5;

        // Physics
        this.rainSystem.emitRate = 0; // Start off
        this.rainSystem.gravity = new BABYLON.Vector3(0, -50, 0);
        this.rainSystem.direction1 = new BABYLON.Vector3(0, -1, 0);
        this.rainSystem.direction2 = new BABYLON.Vector3(0, -1, 0);
        
        // Speed
        this.rainSystem.minEmitPower = 10;
        this.rainSystem.maxEmitPower = 20;
        this.rainSystem.updateSpeed = 0.01;
        
        // Billboard (Streak)
        this.rainSystem.isBillboardBased = true;
        this.rainSystem.billboardMode = BABYLON.ParticleSystem.BILLBOARDMODE_Y;

        this.rainSystem.start();


        // --- Snow System ---
        if (BABYLON.GPUParticleSystem.IsSupported) {
            this.snowSystem = new BABYLON.GPUParticleSystem("snow", { capacity: 10000 }, this.scene);
        } else {
            this.snowSystem = new BABYLON.ParticleSystem("snow", 2000, this.scene);
        }

        this.snowSystem.particleTexture = snowTexture;
        this.snowSystem.emitter = this.player.camera;
        
        this.snowSystem.minEmitBox = new BABYLON.Vector3(-25, 15, -25);
        this.snowSystem.maxEmitBox = new BABYLON.Vector3(25, 20, 25);
        
        this.snowSystem.color1 = new BABYLON.Color4(1.0, 1.0, 1.0, 0.8);
        this.snowSystem.color2 = new BABYLON.Color4(1.0, 1.0, 1.0, 0.8);
        this.snowSystem.colorDead = new BABYLON.Color4(1.0, 1.0, 1.0, 0.0);

        this.snowSystem.minSize = 0.1;
        this.snowSystem.maxSize = 0.3;
        this.snowSystem.minLifeTime = 2.0;
        this.snowSystem.maxLifeTime = 4.0;

        // Physics
        this.snowSystem.emitRate = 0; 
        this.snowSystem.gravity = new BABYLON.Vector3(0, -2, 0);
        this.snowSystem.direction1 = new BABYLON.Vector3(-1, -1, -1);
        this.snowSystem.direction2 = new BABYLON.Vector3(1, -1, 1);
        
        this.snowSystem.minEmitPower = 1;
        this.snowSystem.maxEmitPower = 3;
        
        this.snowSystem.start();
    }

    createRainTexture() {
        const size = 64;
        const texture = new BABYLON.DynamicTexture("rainTex", size, this.scene, false);
        const ctx = texture.getContext();
        
        ctx.fillStyle = "rgba(0,0,0,0)";
        ctx.clearRect(0, 0, size, size);
        
        // Draw streak
        ctx.strokeStyle = "rgba(255, 255, 255, 1)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(size/2, 0);
        ctx.lineTo(size/2, size);
        ctx.stroke();
        
        texture.update();
        return texture;
    }

    createSnowTexture() {
        const size = 64;
        const texture = new BABYLON.DynamicTexture("snowTex", size, this.scene, false);
        const ctx = texture.getContext();
        
        ctx.fillStyle = "rgba(0,0,0,0)";
        ctx.clearRect(0, 0, size, size);
        
        // Draw soft circle
        const gradient = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
        gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
        gradient.addColorStop(0.5, "rgba(255, 255, 255, 0.5)");
        gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
        
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
        
        texture.update();
        return texture;
    }

    update(dt, biome) {
        this.currentBiome = biome;
        
        // Determine target intensity based on biome
        let rainTarget = 0;
        let snowTarget = 0;
        const maxRate = 1500; // Particles per second

        // Simple weather logic: "It's always raining somewhere" 
        // Or we could have a global weather state passed in.
        // For now, let's say Forest/Plains always have light rain chance, 
        // Snow always has snow.
        
        // Let's make it deterministic based on time or just constant for now to show effect
        // Real implementation would have a global weather cycle
        const globalPrecipitation = this.enabled; // Only precipitate if enabled

        if (globalPrecipitation) {
            if (biome === 'SNOW') {
                snowTarget = maxRate;
                rainTarget = 0;
            } else if (biome === 'DESERT') {
                snowTarget = 0;
                rainTarget = 0; // No rain in desert
            } else {
                // Plains, Forest
                rainTarget = maxRate;
                snowTarget = 0;
            }
        }

        // Smooth transition for rain
        const rainRate = this.rainSystem.emitRate;
        if (Math.abs(rainRate - rainTarget) > 1) {
            this.rainSystem.emitRate += (rainTarget - rainRate) * dt * 2.0;
        }

        // Smooth transition for snow
        const snowRate = this.snowSystem.emitRate;
        if (Math.abs(snowRate - snowTarget) > 1) {
            this.snowSystem.emitRate += (snowTarget - snowRate) * dt * 2.0;
        }
        
        // Update emitter position to follow player perfectly
        // (GPUParticleSystem handles this if attached to mesh, but we attached to camera?)
        // Attach to camera works, but we want the box to be relative to camera position
        // The emitter is the camera, so box is relative to camera.
    }
}