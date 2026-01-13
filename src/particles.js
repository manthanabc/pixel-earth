import * as BABYLON from '@babylonjs/core';
import { BLOCK_COLORS } from './config.js';

export class ParticleManager {
    constructor(scene) {
        this.scene = scene;
        this.sps = new BABYLON.SolidParticleSystem("sps", scene, { updatable: true });
        
        // Create the particle shape (a small cube)
        const box = BABYLON.MeshBuilder.CreateBox("p", { size: 0.2 }, scene);
        this.sps.addShape(box, 500); // Pool of 500 particles
        box.dispose();
        
        const mesh = this.sps.buildMesh();
        mesh.hasVertexAlpha = true;
        
        // Material for particles (vertex colored)
        const material = new BABYLON.StandardMaterial("particleMat", scene);
        material.specularColor = BABYLON.Color3.Black();
        material.ambientColor = new BABYLON.Color3(0.5, 0.5, 0.5);
        material.backFaceCulling = true;
        mesh.material = material;
        
        this.sps.initParticles = () => {
            for (let p = 0; p < this.sps.nbParticles; p++) {
                this.sps.particles[p].isVisible = false;
                this.sps.particles[p].life = 0;
            }
        };
        
        this.sps.initParticles();
        this.sps.setParticles();
        
        this.enabled = true;
        
        // Update loop
        this.scene.registerBeforeRender(() => {
            this.update();
        });
    }
    
    spawnBlockBreakParticles(position, blockType) {
        if (!this.enabled) return;
        if (blockType === 0) return;
        
        const color = BLOCK_COLORS[blockType];
        if (!color) return;
        
        const bColor = new BABYLON.Color4(color[0], color[1], color[2], 1.0);
        
        // Spawn roughly 8-12 particles
        const count = 12;
        let spawned = 0;
        
        for (let p = 0; p < this.sps.nbParticles; p++) {
            const particle = this.sps.particles[p];
            if (!particle.isVisible) {
                particle.isVisible = true;
                particle.position.copyFrom(position);
                
                // Randomize start position slightly within block
                particle.position.x += (Math.random() - 0.5) * 0.8;
                particle.position.y += (Math.random() - 0.5) * 0.8;
                particle.position.z += (Math.random() - 0.5) * 0.8;
                
                // Random velocity (explosion)
                particle.velocity.x = (Math.random() - 0.5) * 0.2;
                particle.velocity.y = (Math.random() * 0.2) + 0.1; // Slight up boost
                particle.velocity.z = (Math.random() - 0.5) * 0.2;
                
                particle.color = bColor;
                particle.life = 1.0; // Seconds
                particle.scale.x = particle.scale.y = particle.scale.z = Math.random() * 0.2 + 0.1;
                
                spawned++;
                if (spawned >= count) break;
            }
        }
        
        this.sps.setParticles();
    }

    spawnSplashParticles(position) {
        if (!this.enabled) return;
        // Splash color (white/blue foam)
        const color = new BABYLON.Color4(0.8, 0.9, 1.0, 0.8);
        const count = 20;
        let spawned = 0;

        for (let p = 0; p < this.sps.nbParticles; p++) {
            const particle = this.sps.particles[p];
            if (!particle.isVisible) {
                particle.isVisible = true;
                particle.position.copyFrom(position);
                
                // Spread
                particle.position.x += (Math.random() - 0.5) * 0.5;
                particle.position.z += (Math.random() - 0.5) * 0.5;
                
                // Velocity (Up and out)
                particle.velocity.x = (Math.random() - 0.5) * 0.3;
                particle.velocity.y = (Math.random() * 0.3) + 0.2;
                particle.velocity.z = (Math.random() - 0.5) * 0.3;
                
                particle.color = color;
                particle.life = 0.5 + Math.random() * 0.3;
                particle.scale.x = particle.scale.y = particle.scale.z = Math.random() * 0.15 + 0.05;
                
                spawned++;
                if (spawned >= count) break;
            }
        }
        
        this.sps.setParticles();
    }
    
    update() {
        if (!this.enabled) return;
        const dt = this.scene.getEngine().getDeltaTime() / 1000;
        let hasActive = false;
        
        for (let p = 0; p < this.sps.nbParticles; p++) {
            const particle = this.sps.particles[p];
            
            if (particle.isVisible) {
                hasActive = true;
                
                // Gravity
                particle.velocity.y -= 0.8 * dt;
                
                // Move
                particle.position.x += particle.velocity.x;
                particle.position.y += particle.velocity.y;
                particle.position.z += particle.velocity.z;
                
                // Rotate
                particle.rotation.x += particle.velocity.z * 2;
                particle.rotation.y += particle.velocity.x * 2;
                
                // Life
                particle.life -= dt;
                if (particle.life <= 0) {
                    particle.isVisible = false;
                    particle.scale.x = particle.scale.y = particle.scale.z = 0; // Hide
                } else if (particle.life < 0.3) {
                    // Fade out size
                    const scale = particle.life / 0.3;
                    particle.scale.scaleInPlace(0.9);
                }
            }
        }
        
        if (hasActive) {
            this.sps.setParticles();
        }
    }
}
