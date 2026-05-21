import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EARTH_RADIUS } from './constants.js';

/**
 * Initializes and configures the Three.js 3D scene engine architecture.
 * @param {HTMLElement} container - The container DOM element for the WebGL canvas.
 * @returns {Object} { scene, camera, renderer, controls, cleanup }
 */
export function createScene(container) {
    const scene = new THREE.Scene();

    // Camera setup
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 0, 25);

    // WebGL Renderer
    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
        console.warn("WebGL not supported/available. Falling back to mock renderer.", e);
        renderer = {
            domElement: document.createElement('div'),
            setSize: () => {},
            setPixelRatio: () => {},
            render: () => {},
            dispose: () => {}
        };
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(renderer.domElement);

    // Interactive Camera Controls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.minDistance = EARTH_RADIUS + 2.0; // Limit zoom in (prevent clipping inside Earth)
    controls.maxDistance = EARTH_RADIUS * 10;   // Limit zoom out (prevent Earth from becoming a speck)

    // Handle browser resize cleanly
    const handleResize = () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return {
        scene,
        camera,
        renderer,
        controls,
        cleanup: () => {
            window.removeEventListener('resize', handleResize);
            renderer.dispose();
            container.removeChild(renderer.domElement);
        }
    };
}
