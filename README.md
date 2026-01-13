# MCEarth - Voxel World Game

A performant Minecraft-like voxel game built with Babylon.js for the web.

## Features

- **Procedural Terrain Generation**: Uses simplex noise for natural-looking terrain with multiple biomes
- **Realistic Materials**: PBR materials for earth-like appearance
- **Clean Minimal Textures**: Procedurally generated textures
- **HDR Skybox**: Realistic environment with HDR lighting
- **Chunk System**: Efficient world loading with instanced meshes
- **First-Person Controller**: Smooth movement with collision detection
- **Block Interaction**: Place and break blocks
- **Multiple Biomes**: Plains, forests, and deserts
- **Tree Types**: Oak and pine trees

## Controls

- **WASD** - Move
- **Space** - Jump
- **Shift** - Sprint
- **Left Click** - Break block
- **Right Click** - Place block
- **1-9** - Select block type
- **ESC** - Release mouse

## Installation

```bash
npm install
```

## Development

```bash
npm run dev
```

## Build

```bash
npm run build
```

## Tech Stack

- Babylon.js 7.x - 3D engine
- Simplex Noise - Terrain generation
- Vite - Build tool
- PBR Materials - Realistic rendering
- Instanced Meshes - Performance optimization

## Performance

The game uses several optimization techniques:

- Chunk-based world loading
- Instanced meshes for blocks
- Frustum culling
- Occlusion culling (block visibility check)
- Efficient raycasting

## License

MIT
