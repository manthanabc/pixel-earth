export const terrainVertexShader = `
    precision highp float;

    // Attributes
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec2 uv;
    attribute vec4 color;

    // Uniforms
    uniform mat4 worldViewProjection;
    uniform mat4 world;
    uniform mat4 view;
    uniform float time;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    void main() {
        vec4 worldPos = world * vec4(position, 1.0);
        gl_Position = worldViewProjection * vec4(position, 1.0);

        vPositionW = vec3(worldPos);
        vNormalW = normalize(vec3(world * vec4(normal, 0.0)));
        vUV = uv;
        vColor = color;

        fFogDistance = (view * worldPos).z;
    }
`;

export const terrainFragmentShader = `
    precision highp float;

    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    uniform vec3 sunPosition;
    uniform vec4 vFogInfos;
    uniform vec3 vFogColor;
    
    uniform sampler2D noiseTexture; // Detail noise
    uniform sampler2D cloudTexture; // Cloud shadow noise
    uniform float time;

    float CalcFogFactor() {
        float fogCoeff = 1.0;
        float fogStart = vFogInfos.y;
        float fogEnd = vFogInfos.z;
        float fogDensity = vFogInfos.w;

        if (fFogDistance > fogStart) {
            fogCoeff = 1.0 / exp((fFogDistance * fogDensity) * (fFogDistance * fogDensity));
        }
        return clamp(fogCoeff, 0.0, 1.0);
    }

    void main() {
        vec3 lightDir = normalize(sunPosition - vPositionW);
        float ndotl = max(0.4, dot(vNormalW, lightDir));
        
        // Detail Texture
        // Map UVs directly? Or world based? 
        // Our greedy mesh has UVs scaled by size.
        vec4 detail = texture2D(noiseTexture, vUV);
        
        // Combine detail with vertex color (multiply or overlay)
        // Detail is 0.8 to 1.0 range approx from generation
        vec3 baseColor = vColor.rgb * detail.rgb;
        
        vec3 finalColor = baseColor * ndotl;

        // Cloud Shadows
        // Scroll cloud texture over world XZ
        float cloudScale = 0.002;
        float cloudSpeed = 0.5;
        vec2 cloudUV = vPositionW.xz * cloudScale + vec2(time * cloudSpeed * 0.01, 0.0);
        vec4 cloudVal = texture2D(cloudTexture, cloudUV);
        
        // If cloud is white (high value), we are in shadow? Or reverse?
        // Let's say bright parts of texture are clouds.
        // We darken if cloudVal is high.
        float shadow = smoothstep(0.4, 0.6, cloudVal.r); 
        // 0 = no shadow, 1 = full shadow
        
        // Apply shadow (dim by 20-30%)
        finalColor = mix(finalColor, finalColor * 0.7, shadow);

        // Apply Fog
        float fog = CalcFogFactor();
        finalColor = mix(vFogColor, finalColor, fog);

        gl_FragColor = vec4(finalColor, 1.0);
    }
`;

export const waterVertexShader = `
    precision highp float;

    // Attributes
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec2 uv;
    attribute vec4 color;

    // Uniforms
    uniform mat4 worldViewProjection;
    uniform mat4 world;
    uniform mat4 view; // Needed for fog calculation (camera relative)
    uniform float time;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    void main() {
        vec3 p = position;
        
        // Use color.r to distinguish Water (approx 0.2) from Ice (approx 0.6)
        // If red channel < 0.4, it's water.
        float isWater = 1.0 - step(0.4, color.r);
        
        // Wave animation only for water
        float wave = (sin(p.x * 0.5 + time) * 0.08 + 
                     sin(p.z * 0.4 + time * 0.8) * 0.08 + 
                     sin((p.x + p.z) * 0.2 + time * 1.5) * 0.05) * isWater;
                     
        p.y += wave;

        vec4 worldPos = world * vec4(p, 1.0);
        gl_Position = worldViewProjection * vec4(p, 1.0);

        vPositionW = vec3(worldPos);
        vNormalW = normalize(vec3(world * vec4(normal, 0.0)));
        vUV = uv;
        vColor = color;

        // Fog distance (distance from camera in view space, or just distance)
        fFogDistance = (view * worldPos).z; 
    }
`;

export const waterFragmentShader = `
    precision highp float;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    // Uniforms
    uniform vec3 cameraPosition;
    uniform sampler2D noiseTexture;
    uniform float time;
    uniform vec3 sunPosition;
    uniform sampler2D cloudTexture;

    // Fog Uniforms (Babylon standard names)

    uniform vec4 vFogInfos; // x: mode, y: start, z: end, w: density
    uniform vec3 vFogColor;
    
    // Dynamic Sky Color for reflections
    uniform vec3 vSkyColor;

    // Helper for fog
    float CalcFogFactor() {
        float fogCoeff = 1.0;
        float fogStart = vFogInfos.y;
        float fogEnd = vFogInfos.z;
        float fogDensity = vFogInfos.w;

        if (fFogDistance > fogStart) {
            // Mode 0: None, 1: Linear, 2: Exp, 3: Exp2
            // We assume Exp2 based on environment.js
            fogCoeff = 1.0 / exp((fFogDistance * fogDensity) * (fFogDistance * fogDensity));
        }
        return clamp(fogCoeff, 0.0, 1.0);
    }

    void main() {
        vec3 viewDir = normalize(cameraPosition - vPositionW);
        
        // Perturb normal
        vec2 noiseUV = vUV * 2.0 + vec2(time * 0.05, time * 0.03);
        vec4 noiseVal = texture2D(noiseTexture, noiseUV);
        vec3 normal = normalize(vNormalW + vec3(noiseVal.r - 0.5, 0.0, noiseVal.g - 0.5) * 0.3);

        // Fresnel
        float fresnel = dot(viewDir, normal);
        fresnel = clamp(1.0 - fresnel, 0.0, 1.0);
        fresnel = pow(fresnel, 3.0);

        // Specular
        vec3 lightDir = normalize(sunPosition - vPositionW);
        vec3 halfDir = normalize(lightDir + viewDir);
        float spec = pow(max(0.0, dot(normal, halfDir)), 128.0);

        // Base color from vertex
        vec3 baseColor = vColor.rgb;
        
        float isWater = 1.0 - step(0.4, vColor.r);
        
        vec4 finalOutput;

        // Water specific visual tweaks
        if (isWater > 0.5) {
             // Darken for deep water effect using noise
             baseColor = mix(baseColor * 0.6, baseColor, noiseVal.b * 0.5 + 0.5);
             
             // Cloud Shadows
             float cloudScale = 0.002;
             float cloudSpeed = 0.5;
             vec2 cloudUV = vPositionW.xz * cloudScale + vec2(time * cloudSpeed * 0.01, 0.0);
             vec4 cloudVal = texture2D(cloudTexture, cloudUV);
             float shadow = smoothstep(0.4, 0.6, cloudVal.r); 

             // Sky reflection
             vec3 color = mix(baseColor, vSkyColor, fresnel * 0.6);
             
             // Apply shadow
             color = mix(color, color * 0.7, shadow);

             // Specular
             color += vec3(spec);
             
             // Alpha
             float alpha = 0.75 + fresnel * 0.25;
             finalOutput = vec4(color, alpha);
        } else {
            // Ice rendering (more matte, less transparent)
            vec3 color = mix(baseColor, vSkyColor, fresnel * 0.3);
            
            // Cloud Shadows on Ice
            float cloudScale = 0.002;
            float cloudSpeed = 0.5;
            vec2 cloudUV = vPositionW.xz * cloudScale + vec2(time * cloudSpeed * 0.01, 0.0);
            vec4 cloudVal = texture2D(cloudTexture, cloudUV);
            float shadow = smoothstep(0.4, 0.6, cloudVal.r); 
            color = mix(color, color * 0.8, shadow);

            finalOutput = vec4(color, 0.9);
        }

        // Apply Fog
        float fog = CalcFogFactor();
        finalOutput.rgb = mix(vFogColor, finalOutput.rgb, fog);

        gl_FragColor = finalOutput;
    }
`;

export const foliageVertexShader = `
    precision highp float;

    // Attributes
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec2 uv;
    attribute vec4 color;

    // Uniforms
    uniform mat4 worldViewProjection;
    uniform mat4 world;
    uniform mat4 view;
    uniform float time;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    void main() {
        vec3 p = position;

        // Wind animation
        // Only move top vertices (uv.y > 0.5)
        float isTop = step(0.5, uv.y);
        
        // Simple wind based on position and time
        float wind = sin(time * 2.0 + p.x * 0.5 + p.z * 0.5) * 0.1 * isTop;
        p.x += wind;
        
        // Secondary movement for more randomness
        float wind2 = cos(time * 3.0 + p.z) * 0.05 * isTop;
        p.z += wind2;

        vec4 worldPos = world * vec4(p, 1.0);
        gl_Position = worldViewProjection * vec4(p, 1.0);

        vPositionW = vec3(worldPos);
        vNormalW = normalize(vec3(world * vec4(normal, 0.0)));
        vUV = uv;
        vColor = color;

        // Fog distance
        fFogDistance = (view * worldPos).z;
    }
`;

export const foliageFragmentShader = `
    precision highp float;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    // Uniforms
    uniform vec3 sunPosition;
    uniform vec3 vLightDiffuse; // Sun Color/Intensity
    uniform vec4 vFogInfos;
    uniform vec3 vFogColor;
    uniform sampler2D cloudTexture;
    uniform float time;

    // Helper for fog
    float CalcFogFactor() {
        float fogCoeff = 1.0;
        float fogStart = vFogInfos.y;
        float fogEnd = vFogInfos.z;
        float fogDensity = vFogInfos.w;

        if (fFogDistance > fogStart) {
            fogCoeff = 1.0 / exp((fFogDistance * fogDensity) * (fFogDistance * fogDensity));
        }
        return clamp(fogCoeff, 0.0, 1.0);
    }

    void main() {
        // Basic lighting
        vec3 lightDir = normalize(sunPosition - vPositionW);
        
        // Foliage lighting
        float ndotl = max(0.4, dot(vNormalW, lightDir));
        vec3 color = vColor.rgb * ndotl * vLightDiffuse; // Apply light color

        // Cloud Shadows
        float cloudScale = 0.002;
        float cloudSpeed = 0.5;
        vec2 cloudUV = vPositionW.xz * cloudScale + vec2(time * cloudSpeed * 0.01, 0.0);
        vec4 cloudVal = texture2D(cloudTexture, cloudUV);
        float shadow = smoothstep(0.4, 0.6, cloudVal.r); 
        color = mix(color, color * 0.6, shadow);

        // Apply Fog
        float fog = CalcFogFactor();
        color = mix(vFogColor, color, fog);

        gl_FragColor = vec4(color, 1.0);
    }
`;


export const leavesVertexShader = `
    precision highp float;

    // Attributes
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec2 uv;
    attribute vec4 color;

    // Uniforms
    uniform mat4 worldViewProjection;
    uniform mat4 world;
    uniform mat4 view;
    uniform float time;

    // Varying
    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    void main() {
        vec3 p = position;

        // Wind animation for leaves
        // Leaves sway based on world position and time
        // We want the whole block to move slightly? Or just vertices?
        // Distortion looks better if vertices move.
        
        float wind = sin(time * 1.5 + p.x * 0.5 + p.y + p.z * 0.5) * 0.05;
        float wind2 = cos(time * 2.0 + p.z * 0.8) * 0.03;
        
        p.x += wind;
        p.z += wind2;
        p.y += abs(wind + wind2) * 0.5; // Slight bob up

        vec4 worldPos = world * vec4(p, 1.0);
        gl_Position = worldViewProjection * vec4(p, 1.0);

        vPositionW = vec3(worldPos);
        vNormalW = normalize(vec3(world * vec4(normal, 0.0)));
        vUV = uv;
        vColor = color;

        fFogDistance = (view * worldPos).z;
    }
`;

export const leavesFragmentShader = `
    precision highp float;

    varying vec2 vUV;
    varying vec3 vPositionW;
    varying vec3 vNormalW;
    varying vec4 vColor;
    varying float fFogDistance;

    uniform vec3 sunPosition;
    uniform vec3 vLightDiffuse;
    uniform vec4 vFogInfos;
    uniform vec3 vFogColor;
    uniform sampler2D cloudTexture;
    uniform sampler2D noiseTexture; // Add noise for alpha cutout
    uniform float time;
    uniform float fancyLeaves; // 0.0 = Opaque, 1.0 = Transparent cutouts
    
    // Add noise texture for consistency with terrain?
    // For now, simple vertex color is fine for stylized look

    float CalcFogFactor() {
        float fogCoeff = 1.0;
        float fogStart = vFogInfos.y;
        float fogEnd = vFogInfos.z;
        float fogDensity = vFogInfos.w;

        if (fFogDistance > fogStart) {
            fogCoeff = 1.0 / exp((fFogDistance * fogDensity) * (fFogDistance * fogDensity));
        }
        return clamp(fogCoeff, 0.0, 1.0);
    }

    void main() {
        // Alpha Test for Fancy Leaves
        if (fancyLeaves > 0.5) {
            vec4 noise = texture2D(noiseTexture, vUV * 2.0);
            
            // Use Alpha channel for cutout so it works even in Flat mode (where RGB is white)
            if (noise.a < 0.45) {
                discard;
            }
        }

        vec3 lightDir = normalize(sunPosition - vPositionW);
        
        // Standard Lambert lighting
        float ndotl = max(0.4, dot(vNormalW, lightDir));
        
        // Specular highlight for leaves (waxy look)
        vec3 viewDir = normalize(-vPositionW); // Approx view dir
        
        vec3 color = vColor.rgb * ndotl * vLightDiffuse;
        
        // Cloud Shadows
        float cloudScale = 0.002;
        float cloudSpeed = 0.5;
        vec2 cloudUV = vPositionW.xz * cloudScale + vec2(time * cloudSpeed * 0.01, 0.0);
        vec4 cloudVal = texture2D(cloudTexture, cloudUV);
        float shadow = smoothstep(0.4, 0.6, cloudVal.r); 
        color = mix(color, color * 0.6, shadow);

        // Slightly darker bottom/interior? 
        // We rely on SSAO for that usually.

        // Apply Fog
        float fog = CalcFogFactor();
        color = mix(vFogColor, color, fog);

        gl_FragColor = vec4(color, 1.0);
    }
`;