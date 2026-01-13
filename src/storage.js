const DB_NAME = 'MCEarthDB';
const DB_VERSION = 1;
const STORE_NAME = 'chunks';

export class StorageManager {
    constructor() {
        this.db = null;
        this.isReady = false;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (event) => {
                console.error("Database error: " + event.target.errorCode);
                reject(event.target.error);
            };

            request.onsuccess = (event) => {
                this.db = event.target.result;
                this.isReady = true;
                console.log("Storage initialized");
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                }
            };
        });
    }

    async saveChunkModifications(chunkX, chunkZ, modifications) {
        if (!this.isReady) return;

        const id = `${chunkX},${chunkZ}`;
        const transaction = this.db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);

        // modifications is a Map: index -> blockType
        // We need to convert it to a plain object or array to store it
        const modsObj = {};
        for (const [index, block] of modifications) {
            modsObj[index] = block;
        }

        const data = {
            id: id,
            modifications: modsObj,
            lastUpdated: Date.now()
        };

        return new Promise((resolve, reject) => {
            const request = store.put(data);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async loadChunkModifications(chunkX, chunkZ) {
        if (!this.isReady) return null;

        const id = `${chunkX},${chunkZ}`;
        const transaction = this.db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);

        return new Promise((resolve, reject) => {
            const request = store.get(id);
            request.onsuccess = () => {
                const result = request.result;
                if (result && result.modifications) {
                    // Convert back to Map
                    const map = new Map();
                    for (const key in result.modifications) {
                        map.set(parseInt(key), result.modifications[key]);
                    }
                    resolve(map);
                } else {
                    resolve(null);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }
    
    async clearWorld() {
        if (!this.isReady) return;
        
        const transaction = this.db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        store.clear();
        console.log("World data cleared");
    }
}

export const storage = new StorageManager();
