export class SoundManager {
    constructor() {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.3; // Master volume
        this.masterGain.connect(this.ctx.destination);

        // Ambience nodes
        this.windGain = null;
        this.windNode = null;
        
        this.setupAmbience();
        this.lastChirpTime = 0;
        this.nextChirpInterval = 2000;
    }

    setupAmbience() {
        // Create Pink Noise for wind
        const bufferSize = this.ctx.sampleRate * 2;
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        
        // Pink noise approximation
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < bufferSize; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
            data[i] *= 0.11; 
            b6 = white * 0.115926;
        }

        this.windNode = this.ctx.createBufferSource();
        this.windNode.buffer = buffer;
        this.windNode.loop = true;

        // Filter wind to make it sound more like air
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 400;

        this.windGain = this.ctx.createGain();
        this.windGain.gain.value = 0; // Start silent

        this.windNode.connect(filter);
        filter.connect(this.windGain);
        this.windGain.connect(this.masterGain);
        this.windNode.start();
    }

    updateAmbience(biome, timeOfDay, dt) {
        if (this.ctx.state === 'suspended') return;

        const currentTime = this.ctx.currentTime;

        // Wind Logic: Stronger in Plains/Snow/Desert, Weaker in Forest
        // Also stronger at night
        let targetWindVol = 0.1;
        if (biome === 'SNOW' || biome === 'DESERT') targetWindVol = 0.3;
        if (biome === 'FOREST') targetWindVol = 0.05;
        
        // Smooth transition
        const currentWind = this.windGain.gain.value;
        this.windGain.gain.value = currentWind + (targetWindVol - currentWind) * dt * 0.5;

        // Procedural Events (Birds / Crickets)
        if (currentTime - this.lastChirpTime > this.nextChirpInterval / 1000) {
            this.lastChirpTime = currentTime;
            this.nextChirpInterval = 2000 + Math.random() * 5000; // Random interval

            const isDay = timeOfDay > 0.2 && timeOfDay < 0.8;

            if (isDay && biome === 'FOREST') {
                this.playBirdChirp();
            } else if (!isDay && (biome === 'PLAINS' || biome === 'FOREST')) {
                this.playCricket();
            }
        }
    }

    playBirdChirp() {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        // Bird chirp frequency envelope
        osc.frequency.setValueAtTime(1500 + Math.random() * 500, t);
        osc.frequency.linearRampToValueAtTime(2500 + Math.random() * 500, t + 0.1);
        osc.frequency.linearRampToValueAtTime(1500 + Math.random() * 500, t + 0.2);

        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.1, t + 0.05);
        gain.gain.linearRampToValueAtTime(0, t + 0.2);

        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.25);
    }

    playCricket() {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.value = 4000 + Math.random() * 200;

        // Pulse
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.05, t + 0.05);
        gain.gain.linearRampToValueAtTime(0, t + 0.1);
        
        // Double chirp
        gain.gain.setValueAtTime(0, t + 0.15);
        gain.gain.linearRampToValueAtTime(0.05, t + 0.2);
        gain.gain.linearRampToValueAtTime(0, t + 0.25);

        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.3);
    }

    playStep(material = 'grass') {
        if (this.ctx.state === 'suspended') this.ctx.resume();

        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();

        // Noise buffer for "crunch"
        const bufferSize = this.ctx.sampleRate * 0.1; // 0.1s
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }

        const noise = this.ctx.createBufferSource();
        noise.buffer = buffer;

        // Filter setup based on material
        let duration = 0.1;

        if (material === 'stone') {
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(800, t);
            gain.gain.setValueAtTime(0.3, t);
        } else if (material === 'wood') {
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(600, t);
            gain.gain.setValueAtTime(0.4, t);
        } else if (material === 'water') {
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(600, t);
            filter.frequency.linearRampToValueAtTime(300, t + 0.2); // Pitch drop
            filter.Q.value = 1;
            gain.gain.setValueAtTime(0.5, t);
            duration = 0.3;
        } else { // Grass/Dirt
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(400, t);
            gain.gain.setValueAtTime(0.2, t);
        }

        // Envelope
        gain.gain.exponentialRampToValueAtTime(0.01, t + duration);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);

        noise.start(t);
        noise.stop(t + duration);
    }

    playBreak() {
        if (this.ctx.state === 'suspended') this.ctx.resume();

        const t = this.ctx.currentTime;
        const gain = this.ctx.createGain();
        
        // Create multiple oscillators for a "crunch/crack" sound
        for (let i = 0; i < 3; i++) {
            const osc = this.ctx.createOscillator();
            osc.type = 'square';
            osc.frequency.setValueAtTime(100 + Math.random() * 200, t);
            osc.frequency.exponentialRampToValueAtTime(50, t + 0.1);
            
            osc.connect(gain);
            osc.start(t);
            osc.stop(t + 0.1);
        }

        // Add noise
        const bufferSize = this.ctx.sampleRate * 0.15;
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        const noise = this.ctx.createBufferSource();
        noise.buffer = buffer;
        const noiseGain = this.ctx.createGain();
        noiseGain.gain.setValueAtTime(0.5, t);
        noiseGain.gain.exponentialRampToValueAtTime(0.01, t + 0.15);
        
        noise.connect(noiseGain);
        noiseGain.connect(this.masterGain);
        noise.start(t);

        gain.gain.setValueAtTime(0.3, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.1);
        
        gain.connect(this.masterGain);
    }

    playPlace() {
        if (this.ctx.state === 'suspended') this.ctx.resume();

        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        // High pitched "thwip"
        osc.type = 'sine';
        osc.frequency.setValueAtTime(800, t);
        osc.frequency.exponentialRampToValueAtTime(100, t + 0.05);

        gain.gain.setValueAtTime(0.3, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.05);

        osc.connect(gain);
        gain.connect(this.masterGain);

        osc.start(t);
        osc.stop(t + 0.05);
    }
}

export const soundManager = new SoundManager();