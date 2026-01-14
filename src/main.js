import { Minimap } from './minimap.js';
import * as BABYLON from '@babylonjs/core';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';
import { LensFlareSystem } from '@babylonjs/core/LensFlares/lensFlareSystem';
import { LensFlare } from '@babylonjs/core/LensFlares/lensFlare';
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator';
import { VolumetricLightScatteringPostProcess } from '@babylonjs/core/PostProcesses/volumetricLightScatteringPostProcess';
import { createEnvironment } from './environment.js';
import { createSky, updateSkyQuality } from './sky.js';
import { createWorld } from './world.js';
import { createPlayer } from './player.js';
import { createMaterials, updateMaterialsTextures } from './materials.js';
import { ParticleManager } from './particles.js';
import { CONFIG, BIOME_COLORS } from './config.js';
import { storage } from './storage.js';
import { getBiome } from './terrainGen.js';
import { soundManager } from './sound.js';
import { WeatherSystem } from './weather.js';
import { osmSystem } from './systems/osm.js';

class Game {
    constructor() {
        this.canvas = document.getElementById('renderCanvas');
        this.engine = new BABYLON.Engine(this.canvas, true, {
            preserveDrawingBuffer: false,
            stencil: false,
            antialias: false,
            powerPreference: 'high-performance',
            adaptToDeviceRatio: true
        });

        this.scene = null;
        this.camera = null;
        this.world = null;
        this.player = null;
        this.materials = null;
        this.sky = null;
        this.particleManager = null;
        this.weather = null;
        
        // Day/Night Cycle
        this.sunLight = null;
        this.hemiLight = null;
        this.time = 0.2; // 0 to 1 (0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight)
        this.dayDuration = 1200; // Seconds for full day

        this.isLoaded = false;
        this.selectedBlockType = 1;
        this.isPaused = false;
        this.minimap = null;
    }

    async init() {
        this.updateLoadingProgress(5);

        // Create scene
        this.scene = new BABYLON.Scene(this.engine);
        this.scene.clearColor = new BABYLON.Color3(0.5, 0.7, 1.0);

        // Performance optimizations
        this.scene.autoClear = true;
        this.scene.autoClearDepthAndStencil = true;
        this.scene.skipPointerMovePicking = true;
        this.scene.skipFrustumClipping = false;

        this.updateLoadingProgress(10);

        // Create camera
        await this.createCamera();

        this.updateLoadingProgress(20);

        // Create lighting
        await this.createLighting();

        this.updateLoadingProgress(30);

        // Create environment (sky, fog, etc.)
        await createEnvironment(this.scene);

        // Create Sky System
        this.sky = createSky(this.scene);

        this.updateLoadingProgress(40);

        // Create materials
        this.materials = createMaterials(this.scene);

        // Create Particle Manager
        this.particleManager = new ParticleManager(this.scene);

        this.updateLoadingProgress(50);
        
        // Initialize storage
        await storage.init();

        // Initialize OSM
        this.updateLoadingProgress(60);
        await osmSystem.init();

        // Create world
        this.world = await createWorld(this.scene, this.materials, storage);

        this.updateLoadingProgress(90);

        // Create player
        this.player = createPlayer(this.scene, this.camera, this.world, this.particleManager);

        this.updateLoadingProgress(95);
        
        // Initialize Minimap
        try {
            this.minimap = new Minimap('minimap', this.player, osmSystem);
        } catch (e) {
            console.error("Minimap initialization failed:", e);
        }

        // Initialize Weather System
        // ... existing code ...
        this.weather = new WeatherSystem(this.scene, this.player);
        
        // Setup SSAO
        this.setupSSAO();
        
        // Setup Post Processing (Bloom, Tone Mapping)
        this.setupPostProcessing();
        
        // Setup Lens Flares
        this.setupLensFlares();

        // Setup God Rays
        this.setupGodRays();

        this.updateLoadingProgress(100);

        // Setup hotbar
        this.setupHotbar();
        
        // Setup Pause Menu
        this.setupPauseMenu();

        // Request pointer lock for mouse control
        this.canvas.addEventListener('click', () => {
            if (!this.isPaused) {
                this.canvas.requestPointerLock();
                if (soundManager && soundManager.ctx && soundManager.ctx.state === 'suspended') {
                    soundManager.ctx.resume();
                }
            }
        });

        // Handle pointer lock change
        document.addEventListener('pointerlockchange', () => {
            const isLocked = document.pointerLockElement === this.canvas;
            console.log('Pointer lock:', isLocked);
            if (!isLocked && !this.isPaused) {
                // If user pressed ESC naturally to exit lock, we should probably pause?
                // The browser handles ESC to exit pointer lock.
                // But we want our menu to open.
                // We'll handle ESC keydown separately.
                this.pauseGame();
            }
        });

        // Wait for initial chunk to load before hiding loading screen
        this.waitForInitialChunk();

        // Start render loop
        this.engine.runRenderLoop(() => {
            const dt = this.engine.getDeltaTime() / 1000;
            this.updateDayNightCycle(dt);
            this.animateWater(dt);
            
            // Streaming OSM Data
            if (this.player) {
                osmSystem.update(this.player.position.x, this.player.position.z);
            }
            
            // Update Minimap
            if (this.minimap) {
                this.minimap.update();
            }

            this.scene.render();
            this.updateUI();
        });

        // Handle resize
        window.addEventListener('resize', () => {
            this.engine.resize();
        });
    }

    waitForInitialChunk() {
        const checkInterval = setInterval(() => {
            if (this.world && this.world.isChunkLoaded(0, 0)) {
                clearInterval(checkInterval);
                
                // Hide loading screen
                const loadingScreen = document.getElementById('loadingScreen');
                if (loadingScreen) {
                    loadingScreen.classList.add('hidden');
                }
                this.isLoaded = true;
                console.log("Initial chunk loaded, game started.");
            }
        }, 100);
    }

    async createCamera() {
        this.camera = new BABYLON.UniversalCamera(
            'camera',
            new BABYLON.Vector3(0, 30, 0),
            this.scene
        );

        this.camera.setTarget(BABYLON.Vector3.Zero());
        this.camera.attachControl(this.canvas, true);
        this.camera.minZ = 0.1;
        this.camera.maxZ = CONFIG.RENDER_DISTANCE * CONFIG.CHUNK_SIZE * 1.5; 
        this.camera.fov = 1.2;
        this.camera.inertia = 0.9;
        this.camera.angularSensibility = 1000;
        this.camera.speed = 0.5;
        this.camera.keysUp.push(87); // W
        this.camera.keysDown.push(83); // S
        this.camera.keysLeft.push(65); // A
        this.camera.keysRight.push(68); // D
    }

    async createLighting() {
        // Hemisphere light for ambient
        this.hemiLight = new BABYLON.HemisphericLight(
            'hemiLight',
            new BABYLON.Vector3(0, 1, 0),
            this.scene
        );
        this.hemiLight.intensity = 0.7;
        this.hemiLight.diffuse = new BABYLON.Color3(0.95, 0.95, 1.0);
        this.hemiLight.groundColor = new BABYLON.Color3(0.3, 0.3, 0.35);

        // Directional light for sun
        this.sunLight = new BABYLON.DirectionalLight(
            'sunLight',
            new BABYLON.Vector3(-1, -2, -1),
            this.scene
        );
        this.sunLight.intensity = 1.0;
        this.sunLight.diffuse = new BABYLON.Color3(1.0, 0.98, 0.95);
        this.sunLight.position = new BABYLON.Vector3(50, 100, 50);

        // Enable shadows using Cascaded Shadow Maps (CSM) for large worlds
        // CSM is much better for open worlds as it distributes shadow map resolution based on distance
        try {
            const shadowGenerator = new CascadedShadowGenerator(2048, this.sunLight);
            shadowGenerator.lambda = 1; // Split cascades logarithmically
            shadowGenerator.darkness = 0.35;
            shadowGenerator.bias = 0.002;
            shadowGenerator.normalBias = 0.01;
            
            // CSM specific settings
            shadowGenerator.numCascades = 4; // 4 cascades is standard for quality
            shadowGenerator.cascadeBlendPercentage = 0.1; // Smooth transition between cascades
            shadowGenerator.autoCalcDepthBounds = true; // Essential for CSM to fit camera frustum
            
            // Filtering
            shadowGenerator.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM;
            shadowGenerator.usePercentageCloserFiltering = true; // PCF for soft edges
            
            // Set max distance for shadows (should match render distance roughly or be slightly less)
            shadowGenerator.shadowMaxZ = CONFIG.RENDER_DISTANCE * CONFIG.CHUNK_SIZE;
            
            this.scene.shadowGenerator = shadowGenerator;
        } catch (e) {
            console.warn("CSM initialization failed, falling back to standard shadows:", e);
            // Fallback
            const shadowGenerator = new BABYLON.ShadowGenerator(2048, this.sunLight);
            shadowGenerator.useBlurExponentialShadowMap = true;
            this.scene.shadowGenerator = shadowGenerator;
        }
    }

        setupSSAO() {
        // SSAO for depth and realism
        // Use try-catch to avoid crashing if WebGL capabilities are limited
        try {
            // Use 0.75 ratio for balance between performance and quality
            // 0.5 causes visible blocky patterns
            const ssaoRatio = {
                ssaoRatio: 0.75, 
                blurRatio: 0.75
            };

            const ssao = new SSAO2RenderingPipeline("ssao", this.scene, ssaoRatio);
            ssao.radius = 2.0;
            ssao.totalStrength = 1.0;
            ssao.expensiveBlur = true; // Essential to hide the noise pattern
            ssao.samples = 8;
            ssao.maxZ = 200;
            
            this.scene.postProcessRenderPipelineManager.attachCamerasToRenderPipeline("ssao", this.camera);
        } catch (e) {
            console.warn("SSAO initialization failed:", e);
        }
    }

    setupPostProcessing() {
        try {
            // Create default pipeline for bloom, tone mapping, etc.
            const pipeline = new DefaultRenderingPipeline(
                "defaultPipeline", // The name of the pipeline
                true, // Do you want the pipeline to use HDR texture?
                this.scene, // The scene instance
                [this.camera] // The list of cameras to be attached to
            );

            // Bloom
            pipeline.bloomEnabled = true;
            pipeline.bloomThreshold = 0.8;
            pipeline.bloomWeight = 0.3;
            pipeline.bloomKernel = 64;
            pipeline.bloomScale = 0.5;

            // Tone Mapping for realistic lighting range
            pipeline.imageProcessing.toneMappingEnabled = true;
            pipeline.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
            pipeline.imageProcessing.exposure = 1.0;
            
            // Chromatic Aberration (subtle)
            pipeline.chromaticAberrationEnabled = true;
            pipeline.chromaticAberration.aberrationAmount = 5;
            
            // Grain (very subtle)
            pipeline.grainEnabled = true;
            pipeline.grain.intensity = 5;
            
            // FXAA for anti-aliasing since we disabled MSAA
            pipeline.fxaaEnabled = true;
            
        } catch (e) {
            console.warn("Post-processing initialization failed:", e);
        }
    }

    setupLensFlares() {
        if (!this.sky || !this.sky.sunMesh) return;

        try {
            const lensFlareSystem = new LensFlareSystem("lensFlareSystem", this.sky.sunMesh, this.scene);
            
            // Generate a flare texture
            const flareTexture = this.createLensFlareTexture();
            
            // Add flares
            new LensFlare(0.2, 0, new BABYLON.Color3(1, 1, 1), flareTexture, lensFlareSystem);
            new LensFlare(0.5, 0.2, new BABYLON.Color3(0.5, 0.5, 1), flareTexture, lensFlareSystem);
            new LensFlare(0.2, 1.0, new BABYLON.Color3(1, 1, 1), flareTexture, lensFlareSystem);
            new LensFlare(0.4, 0.4, new BABYLON.Color3(1, 0.5, 1), flareTexture, lensFlareSystem);
            new LensFlare(0.1, 0.6, new BABYLON.Color3(1, 1, 1), flareTexture, lensFlareSystem);
            new LensFlare(0.3, 0.8, new BABYLON.Color3(1, 1, 1), flareTexture, lensFlareSystem);

        } catch (e) {
            console.warn("Lens flare initialization failed:", e);
        }
    }

    setupGodRays() {
        if (!this.sky || !this.sky.sunMesh) return;

        try {
            // Create the post-process
            // Ratio 0.5 for performance
            const godrays = new VolumetricLightScatteringPostProcess(
                'godrays',
                0.5,
                this.camera,
                this.sky.sunMesh,
                100,
                BABYLON.Texture.BILINEAR_SAMPLINGMODE,
                this.engine,
                false
            );

            // Configure parameters for a subtle, realistic look
            godrays.exposure = 0.95;
            godrays.decay = 0.96;
            godrays.weight = 0.4;
            godrays.density = 0.96;
            
            // Store reference to update later
            this.godrays = godrays;
            
            // Exclude skybox/ground from being occluded if needed, 
            // but generally we want chunks to occlude the sun.
            
        } catch (e) {
            console.warn("God rays initialization failed:", e);
        }
    }

    createLensFlareTexture() {
        const size = 512;
        const texture = new BABYLON.DynamicTexture("flareTexture", size, this.scene, false);
        const ctx = texture.getContext();
        
        // Clear
        ctx.fillStyle = "rgba(0,0,0,0)";
        ctx.clearRect(0, 0, size, size);
        
        // Draw glow
        const gradient = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
        gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
        gradient.addColorStop(0.2, "rgba(255, 255, 255, 0.8)");
        gradient.addColorStop(0.5, "rgba(255, 255, 255, 0.2)");
        gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
        
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
        
        // Draw starburst
        ctx.save();
        ctx.translate(size/2, size/2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
        
        for (let i = 0; i < 20; i++) {
            ctx.rotate(Math.PI / 10);
            ctx.fillRect(-1, -size/2, 2, size);
        }
        
        ctx.restore();
        
        texture.update();
        return texture;
    }

    updateDayNightCycle(dt) {
        // Advance time
        this.time += dt / this.dayDuration;
        if (this.time >= 1) this.time = 0;

        // Calculate sun position (circular arc)
        // 0.25 is noon (overhead)
        const angle = (this.time - 0.25) * Math.PI * 2;
        const sunX = Math.sin(angle);
        const sunY = Math.cos(angle);
        const sunZ = 0.2; // Slight tilt

        this.sunLight.direction = new BABYLON.Vector3(-sunX, -sunY, -sunZ);
        this.sunLight.direction.normalize();

        // Update Sky Meshes
        if (this.sky && this.camera) {
            const distance = 400;
            // Sun
            this.sky.sunMesh.position.x = this.camera.position.x + sunX * distance;
            this.sky.sunMesh.position.y = this.camera.position.y + sunY * distance;
            this.sky.sunMesh.position.z = this.camera.position.z + sunZ * distance;
            
            // Moon (Opposite)
            this.sky.moonMesh.position.x = this.camera.position.x - sunX * distance;
            this.sky.moonMesh.position.y = this.camera.position.y - sunY * distance;
            this.sky.moonMesh.position.z = this.camera.position.z - sunZ * distance;
            
            // Moon rotation to look at earth
            this.sky.moonMesh.lookAt(this.camera.position);

            // Clouds
            this.sky.cloudsMesh.position.x = this.camera.position.x;
            this.sky.cloudsMesh.position.z = this.camera.position.z;
            
            // Animate clouds texture
            if (this.sky.cloudMaterial && this.sky.cloudMaterial.opacityTexture) {
                this.sky.cloudMaterial.opacityTexture.uOffset += dt * 0.005;
            }

            // Animate Stars
            if (this.sky.starMesh) {
                this.sky.starMesh.rotation.y += dt * 0.005;
                
                // Fade stars in/out based on sun height
                // Visible when sunY < 0.2, max opacity when sunY < -0.2
                let starOpacity = 0;
                if (sunY < 0.2) {
                    starOpacity = BABYLON.Scalar.Clamp((0.2 - sunY) * 2, 0, 1);
                }
                
                if (this.sky.starMesh.material) {
                    this.sky.starMesh.material.alpha = starOpacity;
                }
            }
        }

        // Day/Night colors
        // Simple blend logic
        let intensity = 1.0;
        let skyColor = new BABYLON.Color3(0.5, 0.7, 1.0);
        let fogColor = new BABYLON.Color3(0.75, 0.85, 0.95);

        if (this.time > 0.45 && this.time < 0.55) {
            // Sunset/Dusk
            skyColor = new BABYLON.Color3(0.8, 0.5, 0.3);
            fogColor = new BABYLON.Color3(0.8, 0.6, 0.5);
            intensity = 0.5;
        } else if (this.time >= 0.55 || this.time < 0) {
            // Night
            skyColor = new BABYLON.Color3(0.05, 0.05, 0.1);
            fogColor = new BABYLON.Color3(0.1, 0.1, 0.15);
            intensity = 0.1;
        } else if (this.time > 0 && this.time < 0.1) {
            // Dawn
            skyColor = new BABYLON.Color3(0.8, 0.6, 0.5);
            fogColor = new BABYLON.Color3(0.8, 0.7, 0.6);
            intensity = 0.5;
        }

        // Smooth transition helper
        // (A robust system uses gradients, but this is simple)
        if (sunY < 0) {
             // Night time logic for lights
             this.sunLight.intensity = Math.max(0, 0.2 + sunY); // Fade out sun
        } else {
             this.sunLight.intensity = Math.min(1.2, 0.2 + sunY * 1.5);
        }

        // Update God Rays intensity
        if (this.godrays) {
            // Max intensity when sun is low but visible (0.1 to 0.5 range approx)
            if (sunY > 0) {
                // Peak at horizon (0), fade as it gets higher
                const factor = 1.0 - Math.min(sunY, 1.0);
                this.godrays.exposure = 0.6 * factor;
                this.godrays.weight = 0.5 * factor;
            } else {
                this.godrays.exposure = 0;
            }
        }

        // Update ambient
        this.hemiLight.intensity = Math.max(0.1, this.sunLight.intensity * 0.7);
        
        // Update background/fog
        // Get current biome for atmospheric tint
        let currentBiome = 'PLAINS';
        if (this.camera) {
             currentBiome = getBiome(this.camera.position.x, this.camera.position.z);
        }
        const biomeColors = BIOME_COLORS[currentBiome] || BIOME_COLORS.PLAINS;

        if (sunY > 0.1) {
             // Day - Use biome colors
             skyColor = new BABYLON.Color3(biomeColors.sky[0], biomeColors.sky[1], biomeColors.sky[2]);
             fogColor = new BABYLON.Color3(biomeColors.fog[0], biomeColors.fog[1], biomeColors.fog[2]);
        } else if (sunY < -0.1) {
             // Night
             skyColor = new BABYLON.Color3(0.05, 0.05, 0.1);
             fogColor = new BABYLON.Color3(0.05, 0.05, 0.1);
        } else {
             // Twilight (Sunset/Sunrise)
             // We can blend biome color with orange for unique sunsets per biome
             const sunsetBase = new BABYLON.Color3(0.8, 0.4, 0.2);
             const biomeSky = new BABYLON.Color3(biomeColors.sky[0], biomeColors.sky[1], biomeColors.sky[2]);
             
             skyColor = BABYLON.Color3.Lerp(biomeSky, sunsetBase, 0.7);
             fogColor = new BABYLON.Color3(0.7, 0.5, 0.4);
        }
        
        // Linear interpolation for smooth color transition could be added here
        // For now, direct update:
        this.scene.clearColor = BABYLON.Color3.Lerp(this.scene.clearColor, skyColor, dt * 0.5);
        this.scene.fogColor = BABYLON.Color3.Lerp(this.scene.fogColor, fogColor, dt * 0.5);

        // Update Water Sky Color
        if (this.materials && this.materials.water) {
            this.materials.water.setColor3("vSkyColor", this.scene.clearColor);
        }

        // Update Ambient Sound
        soundManager.updateAmbience(currentBiome, this.time, dt);

        // Update Weather
        if (this.weather) {
            this.weather.update(dt, currentBiome);
        }
    }

    animateWater(dt) {
        // Accumulate time
        if (!this.waterTime) this.waterTime = 0;
        this.waterTime += dt;

        if (this.materials) {
            const sunPos = this.sunLight ? this.sunLight.direction.scale(-1000) : new BABYLON.Vector3(0, 100, 0);

            // Update Water Material
            if (this.materials.water) {
                this.materials.water.setFloat("time", this.waterTime);
                this.materials.water.setVector3("sunPosition", sunPos);
            }

            // Update Foliage Material
            if (this.materials.foliage) {
                this.materials.foliage.setFloat("time", this.waterTime);
                this.materials.foliage.setVector3("sunPosition", sunPos);
                // Pass sun diffuse color intensity
                if (this.sunLight) {
                    this.materials.foliage.setColor3("vLightDiffuse", this.sunLight.diffuse.scale(this.sunLight.intensity));
                }
            }

            // Update Leaves Material
            if (this.materials.leaves) {
                this.materials.leaves.setFloat("time", this.waterTime);
                this.materials.leaves.setVector3("sunPosition", sunPos);
                if (this.sunLight) {
                    this.materials.leaves.setColor3("vLightDiffuse", this.sunLight.diffuse.scale(this.sunLight.intensity));
                }
            }
        }
    }

    setupHotbar() {
        const hotbar = document.getElementById('hotbar');
        const blockTypes = [
            { id: 1, name: 'Grass', color: '#58a855' },
            { id: 2, name: 'Dirt', color: '#8b6b4a' },
            { id: 3, name: 'Stone', color: '#7a7a7a' },
            { id: 4, name: 'Sand', color: '#e8d5a3' },
            { id: 5, name: 'Water', color: '#4a90d9' },
            { id: 6, name: 'Wood', color: '#6b4423' },
            { id: 7, name: 'Leaves', color: '#4a9c3d' },
            { id: 8, name: 'Cobblestone', color: '#6b6b6b' },
            { id: 9, name: 'Planks', color: '#a67c52' },
            { id: 10, name: 'Snow', color: '#f0f0f5' },
            { id: 11, name: 'Cactus', color: '#339933' },
            { id: 12, name: 'Sandstone', color: '#d9bf8c' },
            { id: 13, name: 'Ice', color: '#99ccff' },
            { id: 15, name: 'Tall Grass', color: '#4d9e4d' },
            { id: 16, name: 'Red Flower', color: '#e61919' },
            { id: 17, name: 'Yellow Flower', color: '#e6e619' },
            { id: 18, name: 'Dead Bush', color: '#664c33' },
            { id: 19, name: 'Coal Ore', color: '#404040' },
            { id: 20, name: 'Iron Ore', color: '#a68c80' },
            { id: 21, name: 'Gold Ore', color: '#d9bf4d' }
        ];

        // Clear existing
        hotbar.innerHTML = '';

        blockTypes.forEach((block, index) => {
            const slot = document.createElement('div');
            slot.className = 'hotbar-slot' + (index === 0 ? ' selected' : '');
            slot.dataset.blockId = block.id;

            const number = document.createElement('span');
            number.className = 'slot-number';
            number.textContent = (index + 1) % 10;
            slot.appendChild(number);

            const canvas = document.createElement('canvas');
            canvas.width = 16;
            canvas.height = 16;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = block.color;
            ctx.fillRect(0, 0, 16, 16);

            // Add subtle border
            ctx.strokeStyle = 'rgba(0,0,0,0.3)';
            ctx.lineWidth = 1;
            ctx.strokeRect(0, 0, 16, 16);

            slot.appendChild(canvas);
            hotbar.appendChild(slot);

            slot.addEventListener('click', () => {
                document.querySelectorAll('.hotbar-slot').forEach(s => s.classList.remove('selected'));
                slot.classList.add('selected');
                this.selectedBlockType = block.id;
                if (this.player) {
                    this.player.setSelectedBlockType(block.id);
                }
            });
        });

        // Keyboard shortcuts
        window.addEventListener('keydown', (e) => {
            const key = parseInt(e.key);
            if (!isNaN(key) && key >= 1 && key <= 9) { // Only 1-9
                const index = key - 1;
                if (index < blockTypes.length) {
                    const slots = document.querySelectorAll('.hotbar-slot');
                    slots.forEach(s => s.classList.remove('selected'));
                    slots[index].classList.add('selected');
                    this.selectedBlockType = blockTypes[index].id;
                    if (this.player) {
                        this.player.setSelectedBlockType(this.selectedBlockType);
                    }
                }
            }
            // 0 key for 10th item?
            if (e.key === '0') {
                const index = 9;
                if (index < blockTypes.length) {
                    const slots = document.querySelectorAll('.hotbar-slot');
                    slots.forEach(s => s.classList.remove('selected'));
                    slots[index].classList.add('selected');
                    this.selectedBlockType = blockTypes[index].id;
                    if (this.player) {
                        this.player.setSelectedBlockType(this.selectedBlockType);
                    }
                }
            }
        });
    }

    updateLoadingProgress(percent) {
        const progressBar = document.getElementById('loadingProgress');
        if (progressBar) progressBar.style.width = percent + '%';
    }

    updateUI() {
        if (!this.isLoaded) return;

        const fps = document.getElementById('fps');
        const position = document.getElementById('position');
        const chunks = document.getElementById('chunks');
        const latlon = document.getElementById('latlon');

        if (fps) fps.textContent = `${this.engine.getFps().toFixed(0)}`;

        if (this.player && position) {
            const pos = this.player.position;
            position.textContent = `${pos.x.toFixed(0)}, ${pos.y.toFixed(0)}, ${pos.z.toFixed(0)}`;
            
            if (latlon) {
                const geo = osmSystem.toLatLon(pos.x, pos.z);
                if (geo) {
                    latlon.textContent = `${geo.lat.toFixed(5)}, ${geo.lon.toFixed(5)}`;
                }
            }
        }

        if (this.world && chunks) {
            chunks.textContent = `${this.world.getLoadedChunkCount()}`;
        }
    }

    setupPauseMenu() {
        const pauseMenu = document.getElementById('pauseMenu');
        const btnResume = document.getElementById('btn-resume');
        const tabBtns = document.querySelectorAll('.tab-btn');
        const contents = document.querySelectorAll('.menu-content');

        // Resume Button
        btnResume.addEventListener('click', () => {
            this.resumeGame();
        });

        // Tabs
        tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const tabId = btn.dataset.tab;
                
                // Update buttons
                tabBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                // Update content
                contents.forEach(c => c.classList.remove('active'));
                document.getElementById(`tab-${tabId}`).classList.add('active');
            });
        });

        // --- Graphics Settings Listeners ---

        // Mouse Sensitivity
        const sliderSensitivity = document.getElementById('opt-sensitivity');
        const valSensitivity = document.getElementById('val-sensitivity');
        
        sliderSensitivity.addEventListener('input', (e) => {
            const val = parseInt(e.target.value);
            valSensitivity.textContent = val;
            if (this.camera) {
                // Base angularSensibility is 1000 (lower is faster)
                // Range 1-100. 
                // 1 = Very Slow (high sensibility val)
                // 50 = Normal (1000)
                // 100 = Very Fast (low sensibility val)
                
                // Map 1..100 to 4000..200
                // 1 -> 4000
                // 50 -> 1000
                // 100 -> 200
                
                // Inverse log scale works best for sensibility
                const sens = 4000 / (val / 12); 
                this.camera.angularSensibility = sens;
            }
        });

        // Render Distance        // Render Distance
        const sliderRenderDist = document.getElementById('opt-renderDist');
        const valRenderDist = document.getElementById('val-renderDist');
        
        sliderRenderDist.addEventListener('input', (e) => {
            const val = parseInt(e.target.value);
            valRenderDist.textContent = val;
            CONFIG.RENDER_DISTANCE = val;
            if (this.camera) {
                this.camera.maxZ = CONFIG.RENDER_DISTANCE * CONFIG.CHUNK_SIZE * 1.5;
                if (this.scene.shadowGenerator) {
                    this.scene.shadowGenerator.shadowMaxZ = CONFIG.RENDER_DISTANCE * CONFIG.CHUNK_SIZE;
                }
            }
            // Trigger world update immediately if possible
            if (this.world && this.player) {
                this.world.updateChunks(this.player.position.x, this.player.position.z);
            }
        });


        // Shadows
        const toggleShadows = document.getElementById('opt-shadows');
        toggleShadows.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            this.scene.shadowsEnabled = enabled;
        });

        // Bloom
        const toggleBloom = document.getElementById('opt-bloom');
        toggleBloom.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            if (this.scene.postProcessRenderPipelineManager) {
                if (enabled) {
                    this.scene.postProcessRenderPipelineManager.enableEffectInPipeline("defaultPipeline", "bloom", this.camera);
                } else {
                    this.scene.postProcessRenderPipelineManager.disableEffectInPipeline("defaultPipeline", "bloom", this.camera);
                }
            }
        });

        // SSAO
        const toggleSSAO = document.getElementById('opt-ssao');
        toggleSSAO.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            if (this.scene.postProcessRenderPipelineManager) {
                if (enabled) {
                    this.scene.postProcessRenderPipelineManager.attachCamerasToRenderPipeline("ssao", this.camera);
                } else {
                    this.scene.postProcessRenderPipelineManager.detachCamerasFromRenderPipeline("ssao", this.camera);
                }
            }
        });

        // God Rays
        const toggleGodRays = document.getElementById('opt-godrays');
        toggleGodRays.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            if (this.godrays) {
                if (enabled) {
                     this.scene.cameras.forEach(c => {
                         if (this.godrays._cameras.indexOf(c) === -1) {
                             this.camera.attachPostProcess(this.godrays);
                         }
                     });
                } else {
                     this.camera.detachPostProcess(this.godrays);
                }
            }
        });

        // Weather
        const toggleWeather = document.getElementById('opt-weather');
        toggleWeather.addEventListener('change', (e) => {
            if (this.weather) {
                this.weather.enabled = e.target.checked;
            }
        });

        // Particles
        const toggleParticles = document.getElementById('opt-particles');
        toggleParticles.addEventListener('change', (e) => {
            if (this.particleManager) {
                this.particleManager.enabled = e.target.checked;
            }
        });

        // Texture Quality
        const selectTexQuality = document.getElementById('opt-texQuality');
        selectTexQuality.addEventListener('change', (e) => {
            const quality = e.target.value;
            if (this.materials) {
                updateMaterialsTextures(this.scene, this.materials, quality);
            }
            if (this.sky) {
                updateSkyQuality(this.sky, this.scene, quality);
            }
        });

        // Fancy Leaves
        const toggleFancyLeaves = document.getElementById('opt-fancyLeaves');
        toggleFancyLeaves.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            if (this.materials && this.materials.leaves) {
                this.materials.leaves.setFloat("fancyLeaves", enabled ? 1.0 : 0.0);
            }
        });

        // Resolution Scale
        const selectRes = document.getElementById('opt-resolution');
        selectRes.addEventListener('change', (e) => {
            const scale = parseFloat(e.target.value);
            this.engine.setHardwareScalingLevel(1 / scale);
        });

        // --- World Tab ---
        const btnTeleport = document.getElementById('btn-teleport');
        const inputLocation = document.getElementById('input-location');

        btnTeleport.addEventListener('click', async () => {
            const query = inputLocation.value.trim();
            if (!query) return;

            btnTeleport.textContent = "SEARCHING...";
            btnTeleport.disabled = true;

            try {
                const result = await osmSystem.resolveLocation(query);
                
                if (result) {
                    console.log("Found location:", result);
                    btnTeleport.textContent = "TELEPORTING...";
                    
                    // Set origin
                    osmSystem.setOrigin(result.lat, result.lon);
                    
                    // Pre-fetch small area (just 3x3 grid = 9 tiles max)
                    await osmSystem.fetchArea(result.lat, result.lon, 300);
                    
                    // Reset World
                    if (this.world) {
                        this.world.reset();
                        // Move player to 0, 50, 0
                        if (this.player) {
                            this.player.position.set(0, 50, 0);
                            this.player.velocity.set(0, 0, 0);
                        }
                    }

                    
                    // Resume game
                    this.resumeGame();
                    
                    // Clear input
                    inputLocation.value = "";
                } else {
                    alert("Location not found!");
                }
            } catch (e) {
                console.error(e);
                alert("Error finding location: " + e.message);
            } finally {
                btnTeleport.textContent = "TELEPORT";
                btnTeleport.disabled = false;
            }
        });
    }

    pauseGame() {
        if (this.isPaused) return;
        this.isPaused = true;
        
        document.exitPointerLock();
        
        const pauseMenu = document.getElementById('pauseMenu');
        pauseMenu.classList.remove('hidden');
        
        // Pause logic (stop time?)
        // this.scene.activeCamera.detachControl();
        
        // Show mouse
    }

    resumeGame() {
        if (!this.isPaused) return;
        this.isPaused = false;
        
        const pauseMenu = document.getElementById('pauseMenu');
        pauseMenu.classList.add('hidden');
        
        // Resume logic
        this.canvas.requestPointerLock();
        // this.scene.activeCamera.attachControl(this.canvas, true);
    }
}

// Initialize game
const game = new Game();
game.init().catch(console.error);