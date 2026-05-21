import * as satellite from 'satellite.js';
import * as THREE from 'three';
import { EARTH_RADIUS, TLE_LINE1, TLE_LINE2 } from './constants.js';

// Initialize Satellite Record via satellite.js with fallback constants
let satrec = satellite.twoline2satrec(TLE_LINE1, TLE_LINE2);

/**
 * Returns the current active ISS satrec.
 * @returns {Object}
 */
export function getISSSatrec() {
    return satrec;
}

/**
 * Fetches the latest live TLE data for the ISS from Celestrak via a CORS proxy.
 * If successful, updates the satrec object.
 * @returns {Promise<boolean>} True if successfully fetched and updated, false otherwise.
 */
export async function fetchLatestTLE() {
    try {
        const response = await fetch('https://corsproxy.io/?https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE');
        if (!response.ok) throw new Error(`HTTP status ${response.status}`);
        const text = await response.text();
        const lines = text.trim().split('\n').map(line => line.trim());
        
        let line1, line2;
        if (lines.length >= 3) {
            line1 = lines[1];
            line2 = lines[2];
        } else if (lines.length === 2) {
            line1 = lines[0];
            line2 = lines[1];
        } else {
            throw new Error("Invalid TLE format received");
        }

        if (line1.startsWith('1 ') && line2.startsWith('2 ')) {
            satrec = satellite.twoline2satrec(line1, line2);
            console.log("Successfully loaded latest TLE from Celestrak:\n", line1, "\n", line2);
            return true;
        } else {
            throw new Error("Lines do not match TLE format standard");
        }
    } catch (error) {
        console.warn("Failed to fetch live TLE from Celestrak. Falling back to historical TLE.", error);
        return false;
    }
}

/**
 * Propagates satellite position at a given date using SGP4 mathematical models.
 * @param {Date} date
 * @param {Object} [customSatrec] - Optional custom satellite record to propagate
 * @returns {THREE.Vector3|null}
 */
export function getSatellitePositionAt(date, customSatrec = null) {
    const activeSatrec = customSatrec || satrec;
    const result = propagateSatellite(activeSatrec, date);
    if (!result) return null;

    const { positionGd } = result;

    // Convert Geodetic (Lat/Lon/Alt) data straight into 3D Cartesian Coordinate Vectors (X, Y, Z)
    const lat = positionGd.latitude;
    const lon = positionGd.longitude;
    // Scale altitude down relative to our Three.js Earth scale
    const altScale = EARTH_RADIUS + (positionGd.height / 6371);

    const x = altScale * Math.cos(lat) * Math.cos(lon);
    const z = -altScale * Math.cos(lat) * Math.sin(lon); // Inverted Z coordinate axis alignment for Three.js space
    const y = altScale * Math.sin(lat);

    return new THREE.Vector3(x, y, z);
}

// Cache DOM elements for telemetry updates to avoid repeated DOM lookups
let latEl = null;
let lonEl = null;
let altEl = null;
let velEl = null;

/**
 * Propagates a specific satellite and returns its geodetic position and ECI velocity.
 * @param {Object} satrec
 * @param {Date} date
 * @returns {Object|null}
 */
export function propagateSatellite(satrec, date) {
    const positionAndVelocity = satellite.propagate(satrec, date);
    const positionEci = positionAndVelocity.position;
    const velocityEci = positionAndVelocity.velocity;

    if (!positionEci || !velocityEci) return null;

    const gmst = satellite.gstime(date);
    const positionGd = satellite.eciToGeodetic(positionEci, gmst);

    return {
        positionGd,
        velocityEci
    };
}

/**
 * Calculates and updates the telemetry info in the DOM.
 * @param {Date} date
 */
export function updateTelemetryUI(date) {
    const result = propagateSatellite(satrec, date);

    if (result) {
        const { positionGd, velocityEci } = result;

        // Math translation: Convert Radians back to standard human-readable Degrees
        const latDeg = satellite.degreesLat(positionGd.latitude).toFixed(4);
        const lonDeg = satellite.degreesLong(positionGd.longitude).toFixed(4);
        const altKm = positionGd.height.toFixed(2);

        // Calculate orbital speed vector: magnitude of Velocity Vector component array
        const kmPerSec = Math.sqrt(
            Math.pow(velocityEci.x, 2) +
            Math.pow(velocityEci.y, 2) +
            Math.pow(velocityEci.z, 2)
        ).toFixed(2);

        // Lazily cache and update UI DOM element structures directly
        if (!latEl) latEl = document.getElementById('sat-lat');
        if (!lonEl) lonEl = document.getElementById('sat-lon');
        if (!altEl) altEl = document.getElementById('sat-alt');
        if (!velEl) velEl = document.getElementById('sat-vel');

        if (latEl) latEl.innerText = `${latDeg}°`;
        if (lonEl) lonEl.innerText = `${lonDeg}°`;
        if (altEl) altEl.innerText = `${altKm} km`;
        if (velEl) velEl.innerText = `${kmPerSec} km/s`;
    }
}

/**
 * Fetches and parses a TLE group from Celestrak.
 * @param {string} groupName - The category name on Celestrak
 * @returns {Promise<Array<{ name: string, satrec: Object }>|null>}
 */
export async function fetchTLEGroup(groupName) {
    try {
        const response = await fetch(`https://corsproxy.io/?https://celestrak.org/NORAD/elements/gp.php?GROUP=${groupName}&FORMAT=TLE`);
        if (!response.ok) throw new Error(`HTTP status ${response.status}`);
        const text = await response.text();
        const lines = text.trim().split('\n').map(line => line.trim()).filter(line => line.length > 0);

        const list = [];
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Look for TLE line 1 (starts with '1 ') and check bounds for name (i-1) and line 2 (i+1)
            if (line.startsWith('1 ') && i > 0 && i + 1 < lines.length) {
                const name = lines[i - 1];
                const line1 = line;
                const line2 = lines[i + 1];
                if (line2.startsWith('2 ')) {
                    try {
                        const rec = satellite.twoline2satrec(line1, line2);
                        list.push({
                            name: name,
                            line1: line1,
                            line2: line2,
                            satrec: rec
                        });
                    } catch (err) {
                        // Skip unparseable element sets
                    }
                }
            }
        }
        console.log(`Successfully fetched and parsed group '${groupName}' (${list.length} objects)`);
        return list;
    } catch (error) {
        console.warn(`Failed to fetch TLE group '${groupName}' from Celestrak.`, error);
        return null;
    }
}

let timeOffset = 0;

/**
 * Synchronizes the internal tracking clock with server time to adjust for client clock drift.
 * @returns {Promise<boolean>} True if sync succeeded, false otherwise.
 */
export async function synchronizeClock() {
    try {
        const start = performance.now();
        // Use a fast public API to check headers
        const response = await fetch('https://worldtimeapi.org/api/timezone/Etc/UTC', { method: 'HEAD' });
        const end = performance.now();
        if (response.ok) {
            const serverDateStr = response.headers.get('Date');
            if (serverDateStr) {
                const serverTime = new Date(serverDateStr).getTime();
                const latency = (end - start) / 2;
                timeOffset = (serverTime + latency) - Date.now();
                console.log(`Clock sync complete. Offset: ${timeOffset}ms (Latency: ${latency.toFixed(1)}ms)`);
                return true;
            }
        }
    } catch (e) {
        console.warn("Dynamic time synchronization failed. Defaulting to system time.", e);
    }
    return false;
}

/**
 * Gets the current synchronized UTC Date.
 * @returns {Date}
 */
export function getSyncedTime() {
    return new Date(Date.now() + timeOffset);
}

/**
 * Gets the offset between client clock and synchronized server clock in milliseconds.
 * @returns {number}
 */
export function getClockOffset() {
    return timeOffset;
}

/**
 * Calculates the age of a TLE record in days relative to the synchronized clock.
 * @param {Object} satrec
 * @returns {number}
 */
export function getTLEAgeInDays(satrec) {
    if (!satrec || typeof satrec.epochyr === 'undefined') return 0;
    const epochYear = satrec.epochyr < 57 ? 2000 + satrec.epochyr : 1900 + satrec.epochyr;
    const epochDate = new Date(Date.UTC(epochYear, 0, 1));
    epochDate.setTime(epochDate.getTime() + (satrec.epochdays - 1) * 24 * 60 * 60 * 1000);
    
    const now = getSyncedTime();
    const ageInMs = now.getTime() - epochDate.getTime();
    return ageInMs / (1000 * 60 * 60 * 24);
}
