export class Minimap {
    constructor(canvasId, player, osmSystem) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) {
            console.warn("Minimap canvas not found");
            return;
        }
        this.ctx = this.canvas.getContext('2d', { alpha: false });
        this.player = player;
        this.osmSystem = osmSystem;
        
        this.size = 240;
        this.zoom = 1.5; // Meters per pixel (lower = zoomed in)
        
        // Colors - match block colors from config.js
        this.colors = {
            background: '#1e293b',    // Slate 800 - default ground
            player: '#ef4444',        // Red 500
            
            // Buildings
            building_default: '#b3b3b3', // Concrete gray
            building_residential: '#d4886e', // Brick-ish
            building_commercial: '#8b9bb4',  // Blue-gray office
            building_industrial: '#6e6e6e',  // Dark stone
            building_retail: '#d4b483',      // Tan/Beige
            
            // specific materials
            material_brick: '#994d33',
            material_plaster: '#e6e0d1',
            material_metal: '#a6b3bf',
            material_glass: '#99ccff',
            material_wood: '#a67c52',
            material_stone: '#808080',

            road: '#262630',          // Asphalt dark
            water: '#3380cc',         // Blue water
            park: '#59a659',          // Grass green
            forest: '#408033',        // Darker green for forest
            sand: '#f2d9a6',          // Sand color
            residential: '#668c59',   // Manicured grass
            commercial: '#a6a6ab',    // Paved urban
            industrial: '#807373',    // Dirty concrete
            parking: '#404040',       // Dark gray parking
            default: '#59a659'        // Default grass
        };
    }

    update() {
        if (!this.canvas || !this.ctx || !this.player || !this.osmSystem) return;
        if (!this.player.position) return;

        const ctx = this.ctx;
        const w = this.size;
        const h = this.size;
        const halfW = w / 2;
        const halfH = h / 2;

        // Clear
        ctx.fillStyle = this.colors.background;
        ctx.fillRect(0, 0, w, h);

        const px = this.player.position.x;
        const pz = this.player.position.z;
        
        // Get player rotation - handle both camera rotation and player rotation
        let py = 0;
        if (this.player.camera && this.player.camera.rotation) {
            py = this.player.camera.rotation.y;
        }

        // Save context for transform
        ctx.save();
        
        // Map Transform:
        // Center the map on the player
        // We want (px, pz) to be at (halfW, halfH)
        // Orientation: North Up.
        // World Z+ is North. Canvas Y- is Up.
        // So we need to flip the Y axis (scale Y by -1).
        
        const scale = 1 / this.zoom; // pixels per meter
        
        ctx.translate(halfW, halfH);
        ctx.scale(scale, -scale); // Flip Y to match World Z -> North Up
        ctx.translate(-px, -pz); // Move world so player is at 0,0 (relative to center)

        // Calculate view bounds in world coordinates to cull features
        // Visible width/height in world units = w * zoom
        const viewRadius = (w * this.zoom) / 2; 
        const minX = px - viewRadius * 1.5;
        const maxX = px + viewRadius * 1.5;
        const minZ = pz - viewRadius * 1.5;
        const maxZ = pz + viewRadius * 1.5;

        // Draw OSM Features
        try {
            if (this.osmSystem.tileFeatures && this.osmSystem.tileFeatures.size > 0) {
                for (const [key, features] of this.osmSystem.tileFeatures) {
                    if (!features || !Array.isArray(features)) continue;
                    
                    for (const f of features) {
                        if (!f || !f.bounds || !f.points) continue;
                        
                        // Bounds check
                        if (f.bounds.maxX < minX || f.bounds.minX > maxX || f.bounds.maxZ < minZ || f.bounds.minZ > maxZ) {
                            continue;
                        }

                        // Set Color based on feature type
                        ctx.fillStyle = this.colors.default;
                        ctx.strokeStyle = this.colors.road;
                        
                        switch (f.type) {
                            case 'water':
                                ctx.fillStyle = this.colors.water;
                                break;
                            case 'building':
                                // Prioritize explicit material
                                if (f.material === 'brick') ctx.fillStyle = this.colors.material_brick;
                                else if (f.material === 'plaster') ctx.fillStyle = this.colors.material_plaster;
                                else if (f.material === 'metal') ctx.fillStyle = this.colors.material_metal;
                                else if (f.material === 'glass') ctx.fillStyle = this.colors.material_glass;
                                else if (f.material === 'wood') ctx.fillStyle = this.colors.material_wood;
                                else if (f.material === 'stone') ctx.fillStyle = this.colors.material_stone;
                                // Fallback to subtype
                                else if (f.subtype === 'apartments' || f.subtype === 'residential' || f.subtype === 'house') {
                                    ctx.fillStyle = this.colors.building_residential;
                                } else if (f.subtype === 'commercial' || f.subtype === 'office') {
                                    ctx.fillStyle = this.colors.building_commercial;
                                } else if (f.subtype === 'industrial') {
                                    ctx.fillStyle = this.colors.building_industrial;
                                } else if (f.subtype === 'retail' || f.subtype === 'shop') {
                                    ctx.fillStyle = this.colors.building_retail;
                                } else {
                                    ctx.fillStyle = this.colors.building_default;
                                }
                                break;
                            case 'park':
                                ctx.fillStyle = this.colors.park;
                                break;
                            case 'forest':
                                ctx.fillStyle = this.colors.forest;
                                break;
                            case 'sand':
                                ctx.fillStyle = this.colors.sand;
                                break;
                            case 'residential':
                                ctx.fillStyle = this.colors.residential;
                                break;
                            case 'commercial':
                                ctx.fillStyle = this.colors.commercial;
                                break;
                            case 'industrial':
                                ctx.fillStyle = this.colors.industrial;
                                break;
                            case 'parking':
                                ctx.fillStyle = this.colors.parking;
                                break;
                            case 'road':
                                ctx.strokeStyle = this.colors.road;
                                break;
                        }

                        ctx.beginPath();
                        
                        if (f.type === 'road') {
                            ctx.lineWidth = f.width || 4; // Road width in meters
                            if (f.points.length > 0) {
                                ctx.moveTo(f.points[0].x, f.points[0].z);
                                for (let i = 1; i < f.points.length; i++) {
                                    ctx.lineTo(f.points[i].x, f.points[i].z);
                                }
                            }
                            ctx.stroke();
                        } else {
                            // Polygon (Buildings, Water, Parks, Parking Areas, etc.)
                            if (f.points.length > 0) {
                                ctx.moveTo(f.points[0].x, f.points[0].z);
                                for (let i = 1; i < f.points.length; i++) {
                                    ctx.lineTo(f.points[i].x, f.points[i].z);
                                }
                                ctx.closePath();
                                ctx.fill();
                            }
                        }
                    }
                }
            }
        } catch (e) {
            console.warn("Minimap draw error:", e);
        }

        ctx.restore();

        // Draw Player Icon (Arrow)
        // Draw separate from world transform to keep it fixed size or rotating nicely
        ctx.save();
        ctx.translate(halfW, halfH);
        
        // Rotation: 
        // We want arrow to point in player direction.
        // Map is North Up.
        // If Player Rotation Y=0 (North), Arrow should point Up.
        // Canvas Up is -Y.
        // ctx.rotate rotates clockwise.
        // If Y=PI/2 (East), Arrow points Right.
        
        ctx.rotate(py); 
        
        ctx.fillStyle = this.colors.player;
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 4;
        
        ctx.beginPath();
        // Arrow pointing Up (-Y)
        ctx.moveTo(0, -6);
        ctx.lineTo(5, 6);
        ctx.lineTo(0, 4);
        ctx.lineTo(-5, 6);
        ctx.closePath();
        ctx.fill();
        
        ctx.restore();
        
        // Cardinal Directions (Static overlay)
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('N', halfW, 16);
    }
}