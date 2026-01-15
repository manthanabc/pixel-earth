# MCEarth 🌍

A performant, real-world scale voxel engine built with **Babylon.js**. MCEarth combines the mechanics of Minecraft with real-world data from OpenStreetMap (OSM) to let you explore and build anywhere on Earth.

![Version](https://img.shields.io/badge/version-1.0.0-blue.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)

**🌐 Live Demo:** [https://manthanabc.github.io/Mcearth/](https://manthanabc.github.io/Mcearth/)

## ✨ Features

### 🗺️ Real-World Integration
*   **OpenStreetMap (OSM) Streaming**: Live streams building footprints, roads, parks, and water bodies from Overpass API.
*   **Real Elevation Data**: Fetches terrain height from open-elevation APIs to generate accurate landscapes.
*   **Procedural Hybrid**: Seamlessly blends real-world data with procedural generation for missing areas, creating vast mountains and rolling hills where data is sparse.
*   **Optimized Data Pipeline**: Uses optimized `out geom` queries and parallel fetching to load city data with minimal bandwidth.

### 🎮 Voxel Engine
*   **High Performance**: Multi-threaded chunk generation using Web Workers.
*   **Advanced Rendering**: Instanced meshes, frustum culling, and occlusion culling for stable FPS.
*   **Dynamic World**: Day/Night cycle, procedural clouds, and weather systems.
*   **Physics & Interaction**: smooth first-person controller, collision detection, and block placement/destruction.
*   **PBR Materials**: Physically based rendering for realistic lighting and textures.

## 🚀 Getting Started

### Prerequisites
*   Node.js (v16 or higher)
*   npm or yarn

### Installation

1.  Clone the repository:
    ```bash
    git clone https://github.com/manthanabc/Mcearth.git
    cd Mcearth
    ```

2.  Install dependencies:
    ```bash
    npm install
    ```

3.  Start the development server:
    ```bash
    npm run dev
    ```

4.  Open your browser at `http://localhost:5173`

## 🕹️ Controls

| Key | Action |
| --- | --- |
| **W, A, S, D** | Move |
| **Space** | Jump |
| **Shift** | Sprint |
| **Left Click** | Break Block |
| **Right Click** | Place Block |
| **1-9** | Select Block Type |
| **ESC** | Release Mouse Cursor |

## 🌍 Exploring the World

You can teleport to any location on Earth using URL parameters.

**Examples:**
*   **Pune, India (Default)**: `http://localhost:5173/`
*   **New York**: `http://localhost:5173/?lat=40.7128&lon=-74.0060`
*   **London**: `http://localhost:5173/?lat=51.5074&lon=-0.1278`
*   **Tokyo**: `http://localhost:5173/?lat=35.6762&lon=139.6503`

### Offline Data (Prefetching)
To reduce API calls during development, you can prefetch an area:

```bash
# Downloads data for a specific location to public/data/
node scripts/prefetch_osm.js --name mycity --lat 40.7128 --lon -74.0060 --radius 0.01
```

Then load it with `?city=mycity`.

## 🛠️ Tech Stack

*   **Engine**: [Babylon.js](https://www.babylonjs.com/) 7.x
*   **Build Tool**: [Vite](https://vitejs.dev/)
*   **Physics**: Havok Physics
*   **Data Sources**: 
    *   [Overpass API](https://overpass-api.de/) (OSM)
    *   [Open-Elevation](https://open-elevation.com/)
    *   [Nominatim](https://nominatim.org/) (Geocoding)
*   **Noise**: Simplex Noise (Procedural Terrain)

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1.  Fork the project
2.  Create your feature branch (`git checkout -b feature/AmazingFeature`)
3.  Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4.  Push to the branch (`git push origin feature/AmazingFeature`)
5.  Open a Pull Request

## 📄 License

Distributed under the MIT License. See `LICENSE` for more information.

## 🌐 Deployment

This project is deployed to GitHub Pages. To deploy changes:

```bash
# Build the project
npm run build

# Switch to gh-pages branch
git checkout gh-pages

# Copy built files
cp -r dist/* .
rm -rf dist

# Commit and push
git add -A
git commit -m "Deploy to GitHub Pages"
git push origin gh-pages

# Switch back to main
git checkout main
```

The live site will be available at: [https://manthanabc.github.io/Mcearth/](https://manthanabc.github.io/Mcearth/)
