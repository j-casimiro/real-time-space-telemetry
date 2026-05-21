import * as THREE from 'three';
import { EARTH_RADIUS, TLE_LINE1, TLE_LINE2 } from './constants.js';
import { createScene } from './scene.js';
import { getSatellitePositionAt, updateTelemetryUI, fetchLatestTLE, propagateSatellite, fetchTLEGroup, getISSSatrec, synchronizeClock, getSyncedTime, getTLEAgeInDays, getClockOffset } from './orbit.js';
import { loadWorldMap } from './map.js';
import * as satellite from 'satellite.js';

// Setup Three.js 3D Engine Architecture
const container = document.getElementById('canvas-container');
const { scene, camera, renderer, controls } = createScene(container);

// --- Construct the Celestial Elements ---
// Earth Dimensions (Scaled down: 1 units in Three.js = ~1274k meters)
const earthGeometry = new THREE.SphereGeometry(EARTH_RADIUS, 64, 64);

// Create an elegant, matrix/wireframe-style Earth for high-tech aesthetic
const earthMaterial = new THREE.MeshBasicMaterial({
    color: 0x082410,
    wireframe: true,
    transparent: true,
    opacity: 0.45
});
const earth = new THREE.Mesh(earthGeometry, earthMaterial);
scene.add(earth);

// Load and project world map outlines onto the Earth sphere
loadWorldMap(earth);

// Add a subtle solid inner core so you can't see straight through the backside wireframes
const coreMaterial = new THREE.MeshBasicMaterial({ color: 0x020a04 });
const core = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS - 0.02, 32, 32), coreMaterial);
scene.add(core);

// Create the Satellite Visual Indicator (Glowing tracking node)
const satGeometry = new THREE.SphereGeometry(0.12, 16, 16);
const satMaterial = new THREE.MeshBasicMaterial({ color: 0x00ff66 }); // Neon green
const satMesh = new THREE.Mesh(satGeometry, satMaterial);
earth.add(satMesh); // Add as child of earth so it rotates in sync

// Create an arrow indicator for satellite travel direction
const arrowHelper = new THREE.ArrowHelper(
    new THREE.Vector3(1, 0, 0), // Initial dummy direction
    new THREE.Vector3(0, 0, 0), // Initial dummy position
    0.4,                        // Length
    0x00ff66,                   // Color: neon green
    0.12,                       // Head length
    0.08                        // Head width
);
earth.add(arrowHelper); // Add to earth so it rotates in sync

// Create an orbital path tracer ring
const pathMaterial = new THREE.LineBasicMaterial({ color: 0x00ff66, transparent: true, opacity: 0.25 });
const pathGeometry = new THREE.BufferGeometry();

// Helper to calculate and update orbital tracer points
function updateOrbitPath() {
    const pathPoints = [];
    const now = getSyncedTime();
    for (let i = 0; i < 90; i++) {
        const futureTime = new Date(now.getTime() + i * 60000);
        const pos = getSatellitePositionAt(futureTime);
        if (pos) pathPoints.push(pos);
    }
    pathGeometry.setFromPoints(pathPoints);
}

// Initial render with fallback TLE
updateOrbitPath();
const orbitPathLine = new THREE.Line(pathGeometry, pathMaterial);
earth.add(orbitPathLine); // Add as child of earth so the path rotates in sync

// Asynchronously fetch latest live TLE and update path when loaded
fetchLatestTLE().then(success => {
    if (success) {
        updateOrbitPath();
    }
});

// --- Category Setup and State Management ---
const satellitesList = [];
const debrisList = [];

// Global tracking mesh scale state
let currentBaseScale = 1.0;

// Define ISS tracker object
const issObject = {
    id: "25544",
    name: "ISS (ZARYA)",
    type: "ISS",
    mesh: satMesh,
    get satrec() { return getISSSatrec(); },
    color: 0x00ff66
};
satMesh.userData = { satObj: issObject };

// --- High-Performance Particle Engine Setup (THREE.Points) ---
// Using Points reduces draw calls from 10,000+ to just 5.
const MAX_POINTS = 5000;

function createPreallocatedGeometry() {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(MAX_POINTS * 3);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setDrawRange(0, 0); // Initially draw nothing
    return geometry;
}

const satellitesPoints = new THREE.Points(createPreallocatedGeometry(), new THREE.PointsMaterial({
    color: 0x00ffcc,
    size: 0.16,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.8
}));
satellitesPoints.frustumCulled = false; // Prevent culling when zoomed in close to the Earth
earth.add(satellitesPoints);

const debrisPoints = new THREE.Points(createPreallocatedGeometry(), new THREE.PointsMaterial({
    color: 0xffaa00,
    size: 0.12,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.7
}));
debrisPoints.frustumCulled = false; // Prevent culling when zoomed in close to the Earth
earth.add(debrisPoints);

// Single high-light indicator mesh (rendered on top of selected node)
const highlightGeometry = new THREE.SphereGeometry(0.14, 16, 16);
const highlightMaterial = new THREE.MeshBasicMaterial({ color: 0xffff00 });
const highlightMesh = new THREE.Mesh(highlightGeometry, highlightMaterial);
highlightMesh.visible = false;
earth.add(highlightMesh);


// Helper to populate metadata list and re-initialize particle geometry buffers
function loadCategoryData(data, type, color, targetList, pointsObject) {
    if (selectedObject && selectedObject.type === type) {
        deselectObject();
    }

    targetList.length = 0;

    data.forEach(item => {
        const satObj = {
            id: item.satrec.satnum ? String(item.satrec.satnum).trim() : "UNKNOWN",
            name: item.name,
            type: type,
            satrec: item.satrec,
            color: color
        };
        targetList.push(satObj);
    });

    // Update existing buffer geometry array for point locations in place
    const count = targetList.length;
    const geometry = pointsObject.geometry;
    const positions = geometry.attributes.position.array;

    const now = getSyncedTime();
    targetList.forEach((sat, index) => {
        if (index < MAX_POINTS) {
            const pos = getSatellitePositionAt(now, sat.satrec) || new THREE.Vector3(0, 0, 0);
            positions[index * 3] = pos.x;
            positions[index * 3 + 1] = pos.y;
            positions[index * 3 + 2] = pos.z;
        }
    });

    geometry.setDrawRange(0, Math.min(count, MAX_POINTS));
    geometry.attributes.position.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    pointsObject.visible = (type === 'Satellite') ? toggleSatellites.checked : toggleDebris.checked;
}

// --- Interactive Selection (Raycasting) ---
let selectedObject = null;
let selectedObjectIndex = -1;
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

function selectObject(satObj, index = -1) {
    selectedObject = satObj;
    selectedObjectIndex = index;

    const detailsCard = document.getElementById('details-card');
    if (detailsCard) {
        detailsCard.style.display = 'block';
    }

    updateHighlightPosition();
    highlightMesh.visible = true;

    updateSelectedTelemetry(getSyncedTime());
}

function deselectObject() {
    selectedObject = null;
    selectedObjectIndex = -1;
    highlightMesh.visible = false;
    const detailsCard = document.getElementById('details-card');
    if (detailsCard) {
        detailsCard.style.display = 'none';
    }
}

function updateHighlightPosition() {
    if (!selectedObject) return;

    if (selectedObject.type === 'ISS') {
        highlightMesh.position.copy(satMesh.position);
    } else {
        const points = selectedObject.type === 'Satellite' ? satellitesPoints : debrisPoints;
        if (points.geometry && points.geometry.attributes.position) {
            const positions = points.geometry.attributes.position.array;
            const idx = selectedObjectIndex * 3;
            if (idx < positions.length) {
                highlightMesh.position.set(
                    positions[idx],
                    positions[idx + 1],
                    positions[idx + 2]
                );
            }
        }
    }
}

function updateSelectedTelemetry(date) {
    if (!selectedObject) return;

    const result = propagateSatellite(selectedObject.satrec, date);

    if (result) {
        const { positionGd, velocityEci } = result;
        const latDeg = satellite.degreesLat(positionGd.latitude).toFixed(4);
        const lonDeg = satellite.degreesLong(positionGd.longitude).toFixed(4);
        const altKm = positionGd.height.toFixed(2);

        const kmPerSec = Math.sqrt(
            Math.pow(velocityEci.x, 2) +
            Math.pow(velocityEci.y, 2) +
            Math.pow(velocityEci.z, 2)
        ).toFixed(2);

        document.getElementById('details-name').innerText = selectedObject.name;
        document.getElementById('details-id').innerText = selectedObject.id;
        document.getElementById('details-cat').innerText = selectedObject.type;
        document.getElementById('details-lat').innerText = `${latDeg}°`;
        document.getElementById('details-lon').innerText = `${lonDeg}°`;
        document.getElementById('details-alt').innerText = `${altKm} km`;
        document.getElementById('details-vel').innerText = `${kmPerSec} km/s`;
    } else {
        document.getElementById('details-name').innerText = selectedObject.name;
        document.getElementById('details-id').innerText = selectedObject.id;
        document.getElementById('details-cat').innerText = selectedObject.type;
        document.getElementById('details-lat').innerText = `N/A`;
        document.getElementById('details-lon').innerText = `N/A`;
        document.getElementById('details-alt').innerText = `N/A`;
        document.getElementById('details-vel').innerText = `N/A`;
    }
}

// Raycaster Trigger Function
function onPointerClick(event) {
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    // Increase pointer threshold for Points intersection to make clicking easy
    raycaster.params.Points.threshold = 0.15;

    const targets = [];
    if (toggleIss.checked) targets.push(satMesh);
    if (toggleSatellites.checked) targets.push(satellitesPoints);
    if (toggleDebris.checked) targets.push(debrisPoints);

    const intersects = raycaster.intersectObjects(targets);

    if (intersects.length > 0) {
        const intersect = intersects[0];
        const obj = intersect.object;

        if (obj === satMesh) {
            selectObject(issObject);
        } else if (obj === satellitesPoints) {
            const index = intersect.index;
            const satObj = satellitesList[index];
            if (satObj) {
                selectObject(satObj, index);
            }
        } else if (obj === debrisPoints) {
            const index = intersect.index;
            const satObj = debrisList[index];
            if (satObj) {
                selectObject(satObj, index);
            }
        }
    } else {
        deselectObject();
    }
}

// --- Wire up HTML Controls & Event Listeners ---
const toggleIss = document.getElementById('toggle-iss');
const toggleSatellites = document.getElementById('toggle-satellites');
const toggleDebris = document.getElementById('toggle-debris');

toggleIss.addEventListener('change', () => {
    const checked = toggleIss.checked;
    issObject.mesh.visible = checked;
    arrowHelper.visible = checked;
    orbitPathLine.visible = checked;
    if (!checked) {
        if (labelEl) labelEl.style.display = 'none';
        if (selectedObject && selectedObject.type === 'ISS') {
            deselectObject();
        }
    }
});

toggleSatellites.addEventListener('change', () => {
    const checked = toggleSatellites.checked;
    satellitesPoints.visible = checked;
    if (!checked) {
        if (selectedObject && selectedObject.type === 'Satellite') {
            deselectObject();
        }
    }
});

toggleDebris.addEventListener('change', () => {
    const checked = toggleDebris.checked;
    debrisPoints.visible = checked;
    if (!checked) {
        if (selectedObject && selectedObject.type === 'Debris') {
            deselectObject();
        }
    }
});

const detailsClose = document.getElementById('details-close');
if (detailsClose) {
    detailsClose.addEventListener('click', e => {
        e.stopPropagation();
        deselectObject();
    });
}

// Raycaster Drag Protection Listeners
let startX = 0, startY = 0;
container.addEventListener('pointerdown', e => {
    startX = e.clientX;
    startY = e.clientY;
});
container.addEventListener('pointerup', e => {
    const dist = Math.sqrt(Math.pow(e.clientX - startX, 2) + Math.pow(e.clientY - startY, 2));
    if (dist < 5) onPointerClick(e);
});


// --- Fetch Live Catalog Feeds Asynchronously ---
const satelliteGroups = ['stations', 'visual', 'weather', 'resource', 'science', 'amateur', 'iridium'];
const debrisGroups = ['iridium-33-debris', 'cosmos-2251-debris', 'fengyun-1c-debris', 'cosmos-1408-debris'];

// Helper to parse lists of objects with { name, line1, line2 }
function parseTLEList(list) {
    return list.map(item => {
        try {
            const satrec = satellite.twoline2satrec(item.line1, item.line2);
            return {
                name: item.name,
                satrec: satrec
            };
        } catch (err) {
            return null;
        }
    }).filter(item => item !== null);
}

// Helper to update the TLE source and age display in the UI
function updateTelemetrySourceUI(type, source, ageInDays) {
    const elementId = type === 'Satellite' ? 'status-sats' : 'status-debris';
    const el = document.getElementById(elementId);
    if (el) {
        const ageText = ageInDays.toFixed(1) + 'd';
        let statusColor = '#00ff66'; // green
        let statusText = 'OK';
        
        if (ageInDays >= 1.5) {
            statusColor = '#ffaa00'; // orange
            statusText = 'Stale';
        }
        if (source.includes('Failed')) {
            statusColor = '#ff3333'; // red
            statusText = 'Failed';
        }
        
        el.innerHTML = `${source} (<span style="color: ${statusColor}; font-weight: bold;">${ageText} ${statusText}</span>)`;
    }
}

// Function to load catalog group (tries localStorage, then local JSON, then live Celestrak)
function loadCatalogGroup(localPath, internetGroups, type, color, targetList, pointsObject) {
    // Helper function to perform live Celestrak fetch with optional fallback
    function attemptLiveFetch(fallbackParsed, fallbackRawList, fallbackAgeInDays) {
        updateTelemetrySourceUI(type, 'Fetching Live...', 0);
        const fetchPromises = internetGroups.map(group => fetchTLEGroup(group));
        
        Promise.all(fetchPromises).then(results => {
            const combined = [];
            const seenIds = new Set();
            const rawListForCache = [];

            results.forEach(list => {
                if (list) {
                    list.forEach(item => {
                        const id = item.satrec.satnum ? String(item.satrec.satnum).trim() : null;
                        if (id && !seenIds.has(id)) {
                            seenIds.add(id);
                            combined.push(item);
                            rawListForCache.push({
                                name: item.name,
                                line1: item.line1,
                                line2: item.line2
                            });
                        }
                    });
                }
            });

            if (combined.length > 0) {
                loadCategoryData(combined, type, color, targetList, pointsObject);
                const ageInDays = getTLEAgeInDays(combined[0].satrec);
                updateTelemetrySourceUI(type, 'Live Celestrak', ageInDays);
                console.log(`Loaded merged ${type} catalog from Celestrak: ${combined.length} unique objects (Age: ${ageInDays.toFixed(2)} days).`);
                
                // Save to localStorage
                const cacheData = {
                    timestamp: getSyncedTime().getTime(),
                    list: rawListForCache
                };
                localStorage.setItem(`orbitx_cache_${type}`, JSON.stringify(cacheData));
            } else {
                throw new Error("No items returned from live Celestrak feeds.");
            }
        }).catch(err => {
            console.warn(`Live fetch for ${type} failed:`, err);
            if (fallbackParsed && fallbackParsed.length > 0) {
                loadCategoryData(fallbackParsed, type, color, targetList, pointsObject);
                updateTelemetrySourceUI(type, 'Offline Fallback', fallbackAgeInDays);
                console.log(`Loaded stale ${type} catalog from local JSON as historical fallback (Age: ${fallbackAgeInDays.toFixed(2)} days).`);
            } else {
                updateTelemetrySourceUI(type, 'Fetch Failed', 0);
                console.error(`Failed to fetch ${type} catalog from all sources, no fallback available.`);
            }
        });
    }

    // 1. Try browser localStorage first (instant, works offline, avoids rate limits)
    const cached = localStorage.getItem(`orbitx_cache_${type}`);
    if (cached) {
        try {
            const cacheData = JSON.parse(cached);
            const now = getSyncedTime().getTime();
            const ageInDays = (now - cacheData.timestamp) / (1000 * 60 * 60 * 24);
            if (ageInDays < 1.5) {
                const parsed = parseTLEList(cacheData.list);
                if (parsed.length > 0) {
                    loadCategoryData(parsed, type, color, targetList, pointsObject);
                    updateTelemetrySourceUI(type, 'Browser Cache', ageInDays);
                    console.log(`Loaded ${type} catalog from localStorage (Age: ${ageInDays.toFixed(2)} days).`);
                    return;
                }
            } else {
                console.log(`localStorage cache for ${type} is stale (${ageInDays.toFixed(2)} days old). Checking local file...`);
            }
        } catch (e) {
            console.warn(`Failed to read localStorage cache for ${type}`, e);
        }
    }

    // 2. Try fetching from local JSON server (packaged with the app)
    fetch(localPath)
        .then(response => {
            if (!response.ok) throw new Error(`HTTP status ${response.status}`);
            return response.json();
        })
        .then(rawList => {
            const parsed = parseTLEList(rawList);
            if (parsed.length > 0) {
                const ageInDays = getTLEAgeInDays(parsed[0].satrec);
                if (ageInDays < 1.5) {
                    loadCategoryData(parsed, type, color, targetList, pointsObject);
                    updateTelemetrySourceUI(type, 'Local JSON', ageInDays);
                    console.log(`Loaded ${type} catalog from local server (Age: ${ageInDays.toFixed(2)} days).`);
                    
                    // Save to localStorage
                    const cacheData = {
                        timestamp: getSyncedTime().getTime() - (ageInDays * 1000 * 60 * 60 * 24),
                        list: rawList
                    };
                    localStorage.setItem(`orbitx_cache_${type}`, JSON.stringify(cacheData));
                } else {
                    console.log(`Local JSON for ${type} is stale (${ageInDays.toFixed(2)} days old). Triggering live fetch...`);
                    attemptLiveFetch(parsed, rawList, ageInDays);
                }
            } else {
                throw new Error("Local JSON is empty");
            }
        })
        .catch(e => {
            console.warn(`Local database for ${type} unavailable (${e.message}). Attempting live Celestrak fetch...`);
            attemptLiveFetch(null, null, 0);
        });
}

// Trigger clock synchronization, then load datasets
synchronizeClock().then(synced => {
    const offset = getClockOffset();
    const offsetSec = (offset / 1000).toFixed(2);
    const clockEl = document.getElementById('status-clock');
    if (clockEl) {
        if (synced) {
            clockEl.innerHTML = `${offset >= 0 ? '+' : ''}${offsetSec}s (<span style="color: #00ff66; font-weight: bold;">Synced</span>)`;
        } else {
            clockEl.innerHTML = `+0.00s (<span style="color: #ffaa00; font-weight: bold;">System Time</span>)`;
        }
    }

    // Trigger parallel fetches
    loadCatalogGroup('./data/active.json', satelliteGroups, 'Satellite', 0x00ffcc, satellitesList, satellitesPoints);
    loadCatalogGroup('./data/debris.json', debrisGroups, 'Debris', 0xffaa00, debrisList, debrisPoints);
}).catch(err => {
    console.error("Error during initialization:", err);
    const clockEl = document.getElementById('status-clock');
    if (clockEl) {
        clockEl.innerHTML = `+0.00s (<span style="color: #ff3333; font-weight: bold;">Error</span>)`;
    }
    // Ensure fetches still run even in case of critical error
    loadCatalogGroup('./data/active.json', satelliteGroups, 'Satellite', 0x00ffcc, satellitesList, satellitesPoints);
    loadCatalogGroup('./data/debris.json', debrisGroups, 'Debris', 0xffaa00, debrisList, debrisPoints);
});

// --- Real-time Animation Loop ---
const tempV = new THREE.Vector3();
const dirV = new THREE.Vector3();
const labelEl = document.getElementById('sat-label');
let frameCount = 0;

function animate() {
    requestAnimationFrame(animate);

    const currentTime = getSyncedTime();

    // Calculate dynamic base scale based on camera distance so markers shrink when zoomed in
    const cameraDist = camera.position.length();
    currentBaseScale = Math.min(Math.max(cameraDist / 25.0, 0.25), 3.0);

    // Dynamic zoom resizing of point primitives to keep them small when close to earth
    satellitesPoints.material.size = 0.16 * currentBaseScale;
    debrisPoints.material.size = 0.12 * currentBaseScale;

    // 1. Update ISS Position and Direction Arrow
    if (toggleIss.checked) {
        const satPosition = getSatellitePositionAt(currentTime);

        if (satPosition) {
            satMesh.position.copy(satPosition);

            // Set dynamic scale for ISS if it's not the selected object
            if (!selectedObject || selectedObject.type !== 'ISS') {
                satMesh.scale.setScalar(currentBaseScale);
            }

            // Update velocity direction arrow position and orientation
            arrowHelper.position.copy(satPosition);
            const nextTime = new Date(currentTime.getTime() + 15000); // Look 15s ahead for stable direction
            const nextPos = getSatellitePositionAt(nextTime);
            if (nextPos) {
                dirV.subVectors(nextPos, satPosition).normalize();
                arrowHelper.setDirection(dirV);
            }

            // Project 3D satellite position to 2D screen coordinates for the HTML overlay label
            satMesh.getWorldPosition(tempV);

            // Hide if behind the horizon of the Earth core (simple dot product check relative to camera)
            const dot = tempV.dot(camera.position);
            if (labelEl) {
                if (dot < 0) {
                    labelEl.style.display = 'none';
                } else {
                    labelEl.style.display = 'block';
                    tempV.project(camera);
                    const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
                    const y = (tempV.y * -0.5 + 0.5) * window.innerHeight;
                    labelEl.style.transform = `translate(-50%, -130%) translate(${x}px, ${y}px)`;
                }
            }
        }
    }

    // 2. Propagate Active Satellites (Sliced over 5 frames to maintain 60fps with thousands of items)
    if (toggleSatellites.checked && satellitesPoints.geometry && satellitesPoints.geometry.attributes.position) {
        const step = 5;
        const positions = satellitesPoints.geometry.attributes.position.array;

        satellitesList.forEach((sat, index) => {
            if (index < MAX_POINTS && (index % step === frameCount % step)) {
                const pos = getSatellitePositionAt(currentTime, sat.satrec);
                if (pos) {
                    positions[index * 3] = pos.x;
                    positions[index * 3 + 1] = pos.y;
                    positions[index * 3 + 2] = pos.z;
                }
            }
        });

        satellitesPoints.geometry.attributes.position.needsUpdate = true;
    }

    // 3. Propagate Space Debris (Sliced over 5 frames to maintain 60fps with thousands of items)
    if (toggleDebris.checked && debrisPoints.geometry && debrisPoints.geometry.attributes.position) {
        const step = 5;
        const positions = debrisPoints.geometry.attributes.position.array;

        debrisList.forEach((deb, index) => {
            if (index < MAX_POINTS && (index % step === frameCount % step)) {
                const pos = getSatellitePositionAt(currentTime, deb.satrec);
                if (pos) {
                    positions[index * 3] = pos.x;
                    positions[index * 3 + 1] = pos.y;
                    positions[index * 3 + 2] = pos.z;
                }
            }
        });

        debrisPoints.geometry.attributes.position.needsUpdate = true;
    }

    // 4. Update Pulsing Visual Highlight for Selected Object
    if (selectedObject) {
        updateHighlightPosition();

        const pulseTime = currentTime.getTime() * 0.006;
        const pulseScale = currentBaseScale * (1.5 + 0.3 * Math.sin(pulseTime));
        highlightMesh.scale.setScalar(pulseScale);
    }

    // Throttle telemetry card updates to once every 15 frames (~250ms at 60fps) to prevent DOM repaint bottleneck
    if (frameCount % 15 === 0) {
        if (toggleIss.checked) {
            updateTelemetryUI(currentTime);
        }
        if (selectedObject) {
            updateSelectedTelemetry(currentTime);
        }
    }
    frameCount++;

    controls.update();
    renderer.render(scene, camera);
}

// Fire up the animation loop!
animate();
