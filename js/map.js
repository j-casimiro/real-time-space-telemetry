import * as THREE from 'three';
import { EARTH_RADIUS } from './constants.js';

/**
 * Fetches GeoJSON world land outlines, projects them onto a 3D sphere,
 * and adds them as a LineSegments child to the earth mesh.
 * @param {THREE.Mesh} earthMesh - The Earth parent mesh to attach the outlines to.
 * @returns {Promise<THREE.LineSegments|null>} The generated map lines object or null.
 */
export async function loadWorldMap(earthMesh) {
    try {
        const response = await fetch('https://d2ad6b4ur7yvpq.cloudfront.net/naturalearth-3.3.0/ne_110m_land.geojson');
        if (!response.ok) throw new Error(`HTTP status ${response.status}`);
        
        const geojson = await response.json();
        const points = [];

        // Converts latitude and longitude to 3D Cartesian coordinates
        function convertToVector3(lon, lat) {
            const radLat = (lat * Math.PI) / 180;
            const radLon = (lon * Math.PI) / 180;
            // Scale slightly above the earth's wireframe geometry (radius 5) to prevent z-fighting
            const r = EARTH_RADIUS * 1.005;
            const x = r * Math.cos(radLat) * Math.cos(radLon);
            const z = -r * Math.cos(radLat) * Math.sin(radLon); // Z axis alignment matches getSatellitePositionAt
            const y = r * Math.sin(radLat);
            return new THREE.Vector3(x, y, z);
        }

        // Processes an array of coordinate rings (outer boundary + inner holes)
        function processPolygon(polygonCoords) {
            polygonCoords.forEach(ring => {
                for (let i = 0; i < ring.length - 1; i++) {
                    const p1 = convertToVector3(ring[i][0], ring[i][1]);
                    const p2 = convertToVector3(ring[i + 1][0], ring[i + 1][1]);
                    points.push(p1, p2);
                }
            });
        }

        // Iterate through all land features
        geojson.features.forEach(feature => {
            if (!feature.geometry) return;
            const { type, coordinates } = feature.geometry;

            if (type === 'Polygon') {
                processPolygon(coordinates);
            } else if (type === 'MultiPolygon') {
                coordinates.forEach(polygonCoords => {
                    processPolygon(polygonCoords);
                });
            }
        });

        // Assemble combined line segments for top-tier GPU rendering performance
        const geometry = new THREE.BufferGeometry().setFromPoints(points);
        const material = new THREE.LineBasicMaterial({
            color: 0x00ff66,
            transparent: true,
            opacity: 0.35
        });

        const mapLines = new THREE.LineSegments(geometry, material);
        earthMesh.add(mapLines); // Attach directly as child of Earth so it spins automatically

        console.log(`Successfully loaded and rendered world map outlines (vertices: ${points.length})`);
        return mapLines;
    } catch (error) {
        console.warn("Failed to load world map outlines", error);
        return null;
    }
}
