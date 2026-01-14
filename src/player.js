import * as BABYLON from '@babylonjs/core';
import { CONFIG, BLOCK_TYPES, isSolid, BLOCK_COLORS } from './config.js';
import { soundManager } from './sound.js';
import { calculateHeight } from './terrainGen.js';
import { osmSystem } from './systems/osm.js';

export function createPlayer(scene, camera, world, particleManager) {
    const player = {
        scene,
        camera,
        world,
        particleManager,

        // Physics properties
        position: new BABYLON.Vector3(0, 80, 0), // Default high, updated in init

        velocity: new BABYLON.Vector3(0, 0, 0),
        onGround: false,
        
        // Movement properties
        moveSpeed: 0.15,
        jumpForce: 0.25,
        gravity: 0.015,
        sprintMultiplier: 1.6,
        flySpeed: 0.5,
        isFlying: false,
        isUnderwater: false,
        
        // Audio properties
        stepDistance: 0,
        stepInterval: 2.5, // Distance between steps
        
        // Camera effects
        baseFov: 1.2,
        targetFov: 1.2,
        bobAngle: 0,
        tiltAngle: 0,

        // Input state
        keys: {},
        
        // Interaction
        selectedBlockType: BLOCK_TYPES.GRASS,
        highlightMesh: null,
        handMesh: null,
        paused: false,

        init() {
            // Determine spawn height
            const spawnX = 0;
            const spawnZ = 0;
            
            let groundHeight = CONFIG.SEA_LEVEL;
            
            // Try OSM elevation first
            if (osmSystem && osmSystem.isLoaded) {
                groundHeight = osmSystem.getElevation(spawnX, spawnZ);
                // If it returns exact SEA_LEVEL (30), it might be default/unloaded, 
                // but usually it's fine.
            } else {
                // Fallback to terrainGen
                groundHeight = calculateHeight(spawnX, spawnZ);
            }
            
            // Spawn above highest point (terrain or sea level)
            const spawnY = Math.max(groundHeight, CONFIG.SEA_LEVEL) + 5;
            
            this.position.x = spawnX;
            this.position.y = spawnY;
            this.position.z = spawnZ;

            // Position camera at player height
            this.camera.position = this.position.clone();
            this.camera.position.y += 1.7;
            
            console.log('Player initialized at position:', this.position);

            // Create highlight mesh

            this.createHighlightMesh();
            
            // Create hand mesh
            this.createHandMesh();

            // Setup input handlers
            this.setupInput();

            // Register update loop
            this.scene.registerBeforeRender(() => {
                if (!this.paused) {
                    this.update();
                }
            });
        },

        createHandMesh() {
            // Parent to camera so it moves with view
            // We use a root transform node to offset easier
            const handRoot = new BABYLON.TransformNode("handRoot", this.scene);
            handRoot.parent = this.camera;
            
            // Create a box representing the held block
            // Scale slightly to look like a block in hand
            this.handMesh = BABYLON.MeshBuilder.CreateBox("hand", { size: 0.35 }, this.scene);
            this.handMesh.parent = handRoot;
            
            // Position in bottom right corner of view
            this.handMesh.position = new BABYLON.Vector3(0.5, -0.5, 0.8);
            
            // Tilt it slightly
            this.handMesh.rotation = new BABYLON.Vector3(Math.PI / 8, Math.PI / 8, 0);
            
            this.handMesh.isPickable = false;
            this.handMesh.renderingGroupId = 1; // Render on top of world to prevent clipping
            
            const mat = new BABYLON.StandardMaterial("handMat", this.scene);
            mat.specularColor = new BABYLON.Color3(0.1, 0.1, 0.1);
            this.handMesh.material = mat;
            
            this.updateHandVisual();
        },

        updateHandVisual() {
            if (!this.handMesh) return;
            const color = BLOCK_COLORS[this.selectedBlockType];
            if (color) {
                 this.handMesh.material.diffuseColor = new BABYLON.Color3(color[0], color[1], color[2]);
            }
        },
        
        updateHand() {
            if (!this.handMesh) return;
            
            // Weapon bobbing effect
            if (this.velocity.length() > 0.02 && this.onGround) {
                const time = performance.now() * 0.01;
                // Bob up and down
                this.handMesh.position.y = -0.5 + Math.sin(time) * 0.03;
                // Sway left and right
                this.handMesh.position.x = 0.5 + Math.cos(time * 0.5) * 0.03;
            } else {
                // Return to rest
                this.handMesh.position.y = BABYLON.Scalar.Lerp(this.handMesh.position.y, -0.5, 0.1);
                this.handMesh.position.x = BABYLON.Scalar.Lerp(this.handMesh.position.x, 0.5, 0.1);
            }
        },

        createHighlightMesh() {
            this.highlightMesh = BABYLON.MeshBuilder.CreateBox("highlight", { size: 1.01 }, this.scene);
            const material = new BABYLON.StandardMaterial("highlightMat", this.scene);
            material.diffuseColor = new BABYLON.Color3(0, 0, 0);
            material.emissiveColor = new BABYLON.Color3(1, 1, 1);
            material.alpha = 0.2;
            material.wireframe = true;
            this.highlightMesh.material = material;
            this.highlightMesh.isPickable = false;
            this.highlightMesh.isVisible = false;
        },

        setupInput() {
            // Keyboard input
            window.addEventListener('keydown', (e) => {
                this.keys[e.code] = true;
                
                // Jump
                if (e.code === 'Space') {
                    if (this.isFlying) {
                        // Handled in update
                    } else if (this.onGround) {
                        this.velocity.y = this.jumpForce;
                        this.onGround = false;
                    } else if (this.isUnderwater) {
                        this.velocity.y = this.moveSpeed; // Swim up
                    }
                }

                // Toggle Fly
                if (e.code === 'KeyF') {
                    this.isFlying = !this.isFlying;
                    this.velocity.y = 0;
                    console.log("Flying:", this.isFlying);
                }
            });

            window.addEventListener('keyup', (e) => {
                this.keys[e.code] = false;
            });
            
            // Mouse click for block interaction
            this.scene.onPointerDown = (evt) => {
                if (document.pointerLockElement !== this.scene.getEngine().getRenderingCanvas()) return;
                
                if (evt.button === 0) {
                    // Left click - break block
                    this.breakBlock();
                } else if (evt.button === 2) {
                    // Right click - place block
                    this.placeBlock();
                }
            };
        },

        update() {
            // Check if chunk at player position is loaded
            // If not, freeze player to prevent falling into void
            if (!this.world.isChunkLoaded(this.position.x, this.position.z)) {
                return;
            }

            const dt = this.scene.getEngine().getDeltaTime() / 1000;

            // Check if underwater
            const headBlock = this.world.getBlockAt(
                Math.floor(this.camera.position.x),
                Math.floor(this.camera.position.y),
                Math.floor(this.camera.position.z)
            );
            
            const wasUnderwater = this.isUnderwater;
            this.isUnderwater = (headBlock === BLOCK_TYPES.WATER);
            
            // Visuals for underwater
            if (this.isUnderwater) {
                if (!wasUnderwater) {
                    // Just entered water
                    if (this.particleManager) {
                        this.particleManager.spawnSplashParticles(this.position);
                    }
                    // Play splash sound (reuse step sound for now or add specific one)
                    soundManager.playStep('water'); 
                }
                
                this.scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
                this.scene.fogDensity = 0.08; // Dense water
                this.scene.fogColor = new BABYLON.Color3(0.05, 0.2, 0.4); // Deep blue
            } else if (wasUnderwater && !this.isUnderwater) {
                // Just exited water
                if (this.particleManager) {
                    this.particleManager.spawnSplashParticles(this.position);
                }
                soundManager.playStep('water');

                // Restore defaults immediately
                // The environment loop will take over, but we reset roughly here
                this.scene.fogDensity = 0.002;
            }

            // Calculate movement direction based on camera orientation
            const forward = this.camera.getDirection(BABYLON.Vector3.Forward());
            const right = this.camera.getDirection(BABYLON.Vector3.Right());
            
            // Flatten for walking, keep for flying/swimming
            if (!this.isFlying && !this.isUnderwater) {
                forward.y = 0;
                right.y = 0;
            }
            
            // Safe normalize to avoid NaNs when looking straight up/down
            if (forward.lengthSquared() > 0.0001) {
                forward.normalize();
            } else {
                forward.setAll(0);
            }

            if (right.lengthSquared() > 0.0001) {
                right.normalize();
            } else {
                right.setAll(0);
            }
            
            let moveDirection = BABYLON.Vector3.Zero();

            if (this.keys['KeyW']) moveDirection.addInPlace(forward);
            if (this.keys['KeyS']) moveDirection.subtractInPlace(forward);
            if (this.keys['KeyD']) moveDirection.addInPlace(right);
            if (this.keys['KeyA']) moveDirection.subtractInPlace(right);
            
            // Normalize
            if (moveDirection.length() > 0) {
                moveDirection.normalize();
            }

            // Apply sprint
            let speed = this.moveSpeed;
            if (this.keys['ShiftLeft']) {
                speed *= this.sprintMultiplier;
            }
            
            if (this.isFlying) {
                speed = this.flySpeed;
                if (this.keys['ShiftLeft']) speed *= 2; // Fast fly
                
                this.velocity.x = moveDirection.x * speed;
                this.velocity.z = moveDirection.z * speed;
                this.velocity.y = moveDirection.y * speed; 
                
                // Vertical controls for flying
                if (this.keys['Space']) {
                    this.velocity.y = speed;
                } else if (this.keys['ControlLeft'] || this.keys['KeyC']) {
                    this.velocity.y = -speed;
                } else if (moveDirection.length() === 0) {
                     this.velocity.y *= 0.9;
                }
            } else if (this.isUnderwater) {
                // Swimming physics
                speed *= 0.7; // Slower in water
                
                // Move in look direction
                this.velocity.x = moveDirection.x * speed;
                this.velocity.y = moveDirection.y * speed;
                this.velocity.z = moveDirection.z * speed;
                
                // Buoyancy / sinking
                if (moveDirection.length() === 0) {
                    this.velocity.y -= 0.005; // Slow sink when idle
                }
                
                // Space to swim up (breathing)
                if (this.keys['Space']) {
                    this.velocity.y = speed; 
                }
                
                // Drag
                this.velocity.scaleInPlace(0.92);
                
            } else {
                // Walking physics
                this.velocity.x = moveDirection.x * speed;
                this.velocity.z = moveDirection.z * speed;

                // Apply gravity
                this.velocity.y -= this.gravity;
            }

            // Limit fall speed (terminal velocity)
            if (this.velocity.y < -0.8) {
                this.velocity.y = -0.8;
            }

            // Update position with collision
            // Pass 'true' for noCollision if flying
            this.updatePosition(this.isFlying);

            // Update camera position & effects
            this.updateCameraEffects(dt);

            // Update world chunks based on player position
            this.world.updateChunks(this.position.x, this.position.z);
            
            // Update block highlight
            this.updateHighlight();
            
            // Update hand animation
            this.updateHand();
        },

        updateCameraEffects(dt) {
            // 1. Base Camera Position
            this.camera.position.x = this.position.x;
            this.camera.position.z = this.position.z;
            let camY = this.position.y + 1.7;

            // Clamp camera pitch to prevent gimbal lock / flipping
            const limit = Math.PI / 2 * 0.95; // ~85 degrees
            if (this.camera.rotation.x < -limit) this.camera.rotation.x = -limit;
            if (this.camera.rotation.x > limit) this.camera.rotation.x = limit;

            // 2. View Bobbing
            if (this.onGround && this.velocity.length() > 0.02) {
                // Bob frequency depends on speed
                const speed = this.velocity.length();
                const freq = speed * 25; 
                this.bobAngle += dt * freq;
                
                // Sin wave for Y (up/down)
                const bobY = Math.sin(this.bobAngle) * 0.05;
                camY += bobY;
            } else {
                // Reset bob angle slowly or just keep it
                this.bobAngle = 0;
            }
            
            this.camera.position.y = camY;

            // 3. Dynamic FOV
            // Widen if sprinting or flying fast
            const isSprinting = this.keys['ShiftLeft'];
            const target = (isSprinting || (this.isFlying && isSprinting)) ? this.baseFov * 1.15 : this.baseFov;
            
            // Smooth lerp
            this.camera.fov = BABYLON.Scalar.Lerp(this.camera.fov, target, dt * 5);

            // 4. Strafe Tilt (Roll)
            let targetTilt = 0;
            if (this.keys['KeyA']) targetTilt = 0.05; // Tilt left
            if (this.keys['KeyD']) targetTilt = -0.05; // Tilt right
            
            this.tiltAngle = BABYLON.Scalar.Lerp(this.tiltAngle, targetTilt, dt * 8);
            this.camera.rotation.z = this.tiltAngle;
        },
        
        updateHighlight() {
            if (!this.highlightMesh) return;
            
            const ray = new BABYLON.Ray(
                this.camera.position,
                this.camera.getForwardRay().direction,
                6
            );

            const hit = this.world.raycast(ray.origin, ray.direction, 6);

            if (hit) {
                this.highlightMesh.isVisible = true;
                this.highlightMesh.position.x = hit.position.x + 0.5;
                this.highlightMesh.position.y = hit.position.y + 0.5;
                this.highlightMesh.position.z = hit.position.z + 0.5;
            } else {
                this.highlightMesh.isVisible = false;
            }
        },
        
        updatePosition(noCollision = false) {
            const oldPos = this.position.clone();
            const newPos = this.position.clone();

            if (noCollision) {
                newPos.addInPlace(this.velocity);
                this.position = newPos;
                return;
            }

            // Apply velocity with collision detection
            // We sub-step to prevent tunneling
            const steps = 4;

            let groundedThisFrame = false;

            for (let i = 0; i < steps; i++) {
                const stepX = this.velocity.x / steps;
                const stepY = this.velocity.y / steps;
                const stepZ = this.velocity.z / steps;

                // X movement
                newPos.x += stepX;
                if (this.checkCollision(newPos)) {
                    newPos.x -= stepX;
                    this.velocity.x = 0;
                }

                // Y movement
                newPos.y += stepY;
                if (this.checkCollision(newPos)) {
                    newPos.y -= stepY;

                    if (this.velocity.y < 0) {
                        groundedThisFrame = true;
                    } else {
                         // Hit head
                    }
                    this.velocity.y = 0;
                }

                // Z movement
                newPos.z += stepZ;
                if (this.checkCollision(newPos)) {
                    newPos.z -= stepZ;
                    this.velocity.z = 0;
                }
            }
            
            this.onGround = groundedThisFrame;

            this.position = newPos;

            // Footstep sounds
            if (this.onGround) {
                const dx = this.position.x - oldPos.x;
                const dz = this.position.z - oldPos.z;
                const distance = Math.sqrt(dx * dx + dz * dz);
                
                if (distance > 0) {
                    this.stepDistance += distance;
                    if (this.stepDistance >= this.stepInterval) {
                        this.stepDistance = 0;
                        this.playStepSound();
                    }
                }
            }
        },

        playStepSound() {
            // Get block below player
            const blockBelow = this.world.getBlockAt(
                Math.floor(this.position.x),
                Math.floor(this.position.y - 1),
                Math.floor(this.position.z)
            );

            let material = 'grass';
            if (blockBelow === BLOCK_TYPES.STONE || blockBelow === BLOCK_TYPES.COBBLESTONE || blockBelow === BLOCK_TYPES.BEDROCK) {
                material = 'stone';
            } else if (blockBelow === BLOCK_TYPES.WOOD || blockBelow === BLOCK_TYPES.PLANKS) {
                material = 'wood';
            }
            
            soundManager.playStep(material);
        },
        
        checkCollision(position) {
            const playerWidth = 0.3;
            const playerHeight = 1.8;

            // Check multiple points around the player
            const checkPoints = [
                // Bottom
                [position.x - playerWidth, position.y, position.z - playerWidth],
                [position.x + playerWidth, position.y, position.z - playerWidth],
                [position.x - playerWidth, position.y, position.z + playerWidth],
                [position.x + playerWidth, position.y, position.z + playerWidth],
                // Middle
                [position.x - playerWidth, position.y + playerHeight / 2, position.z - playerWidth],
                [position.x + playerWidth, position.y + playerHeight / 2, position.z - playerWidth],
                [position.x - playerWidth, position.y + playerHeight / 2, position.z + playerWidth],
                [position.x + playerWidth, position.y + playerHeight / 2, position.z + playerWidth],
                // Top
                [position.x - playerWidth, position.y + playerHeight, position.z - playerWidth],
                [position.x + playerWidth, position.y + playerHeight, position.z - playerWidth],
                [position.x - playerWidth, position.y + playerHeight, position.z + playerWidth],
                [position.x + playerWidth, position.y + playerHeight, position.z + playerWidth]
            ];

            for (const [x, y, z] of checkPoints) {
                const blockX = Math.floor(x);
                const blockY = Math.floor(y);
                const blockZ = Math.floor(z);

                const blockType = this.world.getBlockAt(blockX, blockY, blockZ);

                // Collision with solid blocks
                if (isSolid(blockType)) {
                    return true;
                }
            }

            return false;
        },
        
        breakBlock() {
            // Create ray from camera
            const ray = new BABYLON.Ray(
                this.camera.position,
                this.camera.getForwardRay().direction,
                6
            );

            // Use world's raycast
            const hit = this.world.raycast(ray.origin, ray.direction, 6);

            if (hit) {
                // Remove block
                this.world.setBlockAt(
                    hit.position.x,
                    hit.position.y,
                    hit.position.z,
                    BLOCK_TYPES.AIR
                );
                
                soundManager.playBreak();
                
                // Spawn particles
                if (this.particleManager) {
                    const center = new BABYLON.Vector3(
                        hit.position.x + 0.5, 
                        hit.position.y + 0.5, 
                        hit.position.z + 0.5
                    );
                    this.particleManager.spawnBlockBreakParticles(center, hit.blockType);
                }
            }
        },

        placeBlock() {
            // Create ray from camera
            const ray = new BABYLON.Ray(
                this.camera.position,
                this.camera.getForwardRay().direction,
                6
            );

            // Use world's raycast
            const hit = this.world.raycast(ray.origin, ray.direction, 6);

            if (hit) {
                // Calculate position for new block (adjacent to hit block)
                const newPos = hit.position.add(hit.normal);

                // Check if player is not in the way
                const playerBlockX = Math.floor(this.position.x);
                const playerBlockY = Math.floor(this.position.y);
                const playerBlockZ = Math.floor(this.position.z);

                // Don't place block where player is standing (basic check)
                // A better check would use the collision box
                if (Math.abs(newPos.x - playerBlockX) < 0.8 && 
                    Math.abs(newPos.z - playerBlockZ) < 0.8 &&
                    (newPos.y === playerBlockY || newPos.y === playerBlockY + 1)) {
                    return;
                }

                // Place block
                this.world.setBlockAt(
                    newPos.x,
                    newPos.y,
                    newPos.z,
                    this.selectedBlockType
                );
                
                soundManager.playPlace();
            }
        },
        
        setSelectedBlockType(type) {
            this.selectedBlockType = type;
            this.updateHandVisual();
        },
        
        dispose() {
            // Cleanup
        }
    };

    // Initialize player
    player.init();

    return player;
}
