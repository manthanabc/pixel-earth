# MCEarth - Implementation Details

## Project Overview
A high-performance, open-world voxel game engine built with Babylon.js. The engine is designed to render "insanely vast worlds" by leveraging Web Workers, binary chunk data, and greedy meshing.

## Architecture

### 1. Core Engine
- **Framework**: Babylon.js 7.x
- **Build Tool**: Vite
- **Language**: Vanilla JavaScript (ES Modules)

### 2. World System (`src/world.js`)
- **Chunk-Based**: World is divided into 16x128x16 chunks.
- **Worker Pool**: Terrain generation and meshing are offloaded to a pool of Web Workers (`src/workers/chunkWorker.js`) to prevent main-thread freezing.
- **Priority Queue**: Chunk loading requests are prioritized by distance to player.
- **Concurrency Limiting**: Limits the number of active chunk generation tasks to avoid overwhelming workers.
- **Unload Hysteresis**: Chunks are unloaded at `RENDER_DISTANCE + 2` to prevent thrashing at the edge of the view.

### 3. Rendering Optimizations
- **Greedy Meshing**: Adjacent blocks of the same type and face direction are merged into single quads. This reduces vertex count by ~80-90%.
- **Face Culling**: Hidden faces between opaque blocks are not generated.
- **Shared Geometry**: Chunks are rendered as single meshes (Solid, Water, Foliage, Leaves).
- **Material Batching**:
    - **Terrain**: Single ShaderMaterial with vertex colors and detail noise texture.
    - **Water**: Custom ShaderMaterial with vertex displacement (waves), Fresnel transparency, and reflections.
    - **Foliage**: Custom ShaderMaterial with wind animation (vertex shader).
    - **Leaves**: Custom ShaderMaterial with swaying animation.
- **Texture Wrapping**: Detail textures use `WRAP_ADDRESSMODE` to tile correctly across greedy-meshed quads.

### 4. Terrain Generation (`src/terrainGen.js`)
- **Noise**: Simplex Noise (2D and 3D) via `simplex-noise` library.
- **Biomes**: Multi-noise system using Temperature and Humidity maps.
    - **PLAINS**: Flat, grassy.
    - **FOREST**: Hilly, trees, flowers.
    - **DESERT**: Sandy, cactus, dead bushes.
    - **SNOW**: Cold, snowy, ice on water.
- **Rivers**: Dedicated noise layer carves riverbeds.
- **Caves**: 3D Noise (Swiss cheese) for underground tunnels.
- **Ores**: 3D Noise/Random distribution for Coal, Iron, Gold.

### 5. Lighting & Atmosphere
- **Cascaded Shadow Maps (CSM)**: High-quality shadows near player, efficient coverage for distance.
- **Day/Night Cycle**: Dynamic sun/moon orbit, changing sky/fog colors.
- **God Rays**: Volumetric Light Scattering post-process on the Sun.
- **SSAO**: Screen Space Ambient Occlusion for depth.
- **Lens Flares**: Procedural lens flare system.
- **Dynamic Weather**: Rain and Snow particles adapted to biome.
- **Procedural Sky**: Dynamic starfield, scrolling clouds.

### 6. Player Controller (`src/player.js`)
- **Physics**: AABB Collision detection with sub-stepping for smooth movement.
- **Movement**: WASD, Jump, Sprint, Crouch.
- **Creative Mode**: Flying (toggle 'F'), No-clip.
- **Interactive**: Break/Place blocks with raycasting.
- **Visuals**:
    - View Bobbing
    - Dynamic FOV (sprint effect)
    - Camera Tilt (strafing)
    - Hand visualization

### 7. Audio (`src/sound.js`)
- **Procedural Audio**: All sounds (steps, break, place, wind, birds, crickets) are synthesized in real-time using Web Audio API. No external assets.
- **Ambience**: Biome-aware background loops (Wind, Nature).

## Key Decisions
1. **No Textures for Blocks**: Used Vertex Colors + Detail Noise instead of a texture atlas. This avoids texture bleeding and mipmap issues common in voxel games, and fits the "clean/minimal" aesthetic.
2. **Web Workers**: Essential for performance. Main thread only handles rendering and input.
3. **ShaderMaterials**: StandardMaterial was insufficient for the desired water/wind effects. Custom shaders provide total control over vertex animation.
4. **Binary Data**: Chunk data is transferred as `Uint8Array` to minimize serialization overhead.

## Performance Targets
- **FPS**: 60+ on mid-range hardware.
- **Render Distance**: 20+ chunks.
- **Load Time**: < 1s for initial chunks.

- **Fixes**:
    - **Spawn Safety**: Player physics paused until initial chunk is loaded (`isChunkLoaded`).
    - **Foliage**: Added `meshFoliage` to worker for Grass/Flowers cross-geometry.
    - **Shaders**: Fixed missing uniforms (`cloudTexture`, `time`) in foliage/leaves shaders.
    - **Audio**: Added explicit AudioContext resume on user interaction.
