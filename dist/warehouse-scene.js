import * as THREE from 'three';
import {OrbitControls} from './vendor/three/OrbitControls.js';

const floorWidth = 15;
const floorDepth = 10;
const markerHeight = 1.36;

function buildWarehouse(scene) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const materials = Object.fromEntries(Object.entries({
    foundation:0x3c3655, floor:0x69667e, wall:0x514969, post:0x302945,
    shelf:0x8b77c0, cardboard:0xc69c71, tote:0x90a3d3, lane:0xccb7ed,
    loading:0x53506a, marker:0xc5b7ed
  }).map(([name, color]) => [name, new THREE.MeshLambertMaterial({color})]));

  function box(material, x, y, z, width, height, depth) {
    const mesh = new THREE.Mesh(geometry, materials[material]);
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    scene.add(mesh);
  }

  box('foundation', 0, -0.26, 0, floorWidth + 0.22, 0.38, floorDepth + 0.22);
  box('floor', 0, -0.045, 0, floorWidth, 0.09, floorDepth);
  box('wall', 0, 0.43, -4.89, 15, 0.86, 0.22);
  box('wall', -7.39, 0.43, -0.1, 0.22, 0.86, 9.58);

  for (const x of [-4.7, -0.95, 2.75]) {
    for (const z of [-3.3, -1, 1.3]) {
      for (const edge of [-0.48, 0.48]) {
        box('post', x + edge, 0.86, z, 0.1, 1.72, 0.1);
      }
    }
    for (const y of [0.2, 0.74, 1.28]) {
      box('shelf', x, y, -1, 1.08, 0.1, 4.72);
      for (const [index, z] of [-2.9, -2.1, -0.54, 0.48].entries()) {
        const material = index % 2 === 0 ? 'cardboard' : 'tote';
        box(material, x, y + 0.22, z, 0.74, 0.34, 0.55);
      }
    }
  }

  for (const x of [-5.2, 4.8]) {
    box('loading', x, 0.018, 3.17, 2.7, 0.034, 1.91);
    box('lane', x, 0.043, 4.13, 2.7, 0.014, 0.06);
    box('cardboard', x + 0.78, 0.3, 3.53, 0.76, 0.58, 0.68);
  }
  for (const x of [-2.8, 0.9, 4.8]) {
    for (const z of [-3.95, -2.9, -1.85, -0.8, 0.25, 1.3]) {
      box('lane', x, 0.012, z, 0.055, 0.014, 0.57);
    }
  }

  return {
    addMarker(x, z) {
      box('post', x, markerHeight / 2, z, 0.1, markerHeight, 0.1);
      box('marker', x, markerHeight, z, 0.28, 0.24, 0.28);
    },
    dispose() {
      geometry.dispose();
      for (const material of Object.values(materials)) material.dispose();
    }
  };
}

export function mountWarehouseScene(section, sensors) {
  const viewport = section.querySelector('[data-warehouse-viewport]');
  const toolbar = section.querySelector('.warehouse-controls');
  const presets = [...toolbar.querySelectorAll('[data-camera]')];
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x26203a);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
  const positions = {
    isometric:new THREE.Vector3(12, 13, 15),
    top:new THREE.Vector3(0, 24, 0.4)
  };
  camera.position.copy(positions.isometric);

  const renderer = new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.4, 0);
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.minPolarAngle = 0.01;
  controls.maxPolarAngle = Math.PI / 2.32;
  controls.update();

  const sun = new THREE.DirectionalLight(0xffe6cc, 2.1);
  sun.position.set(4, 8, 5);
  scene.add(new THREE.HemisphereLight(0xe9e0ff, 0x433551, 1.4), sun);
  const model = buildWarehouse(scene);
  const markers = sensors.map(({id, x, z}) => {
    model.addMarker(x, z);
    return {
      button:viewport.querySelector(`.warehouse-marker[data-id="${id}"]`),
      point:new THREE.Vector3(x, markerHeight + 0.35, z)
    };
  });
  const projected = new THREE.Vector3();
  let width;
  let height;
  let disposed = false;

  function draw() {
    if (!width || !height) return;
    renderer.render(scene, camera);
    // Position the HTML buttons over their sensor posts in the 3D view.
    for (const {button, point} of markers) {
      projected.copy(point).project(camera);
      button.style.left = `${(projected.x + 1) * width / 2}px`;
      button.style.top = `${(1 - projected.y) * height / 2}px`;
    }
    for (const button of presets) {
      const active = camera.position.distanceToSquared(positions[button.dataset.camera]) < 0.00001;
      button.setAttribute('aria-pressed', String(active));
    }
  }

  function resize() {
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const halfHeight = Math.max(6.7, 9.55 / aspect);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw();
  }

  function changePreset(event) {
    const button = event.target.closest('[data-camera]');
    if (!button) return;
    camera.position.copy(positions[button.dataset.camera]);
    controls.update();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resizeObserver.disconnect();
    toolbar.removeEventListener('click', changePreset);
    toolbar.hidden = true;
    canvas.removeEventListener('webglcontextlost', dispose);
    controls.removeEventListener('change', draw);
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    model.dispose();
    canvas.remove();
    viewport.classList.remove('has-3d');
    for (const {button} of markers) {
      button.style.removeProperty('left');
      button.style.removeProperty('top');
    }
  }

  const resizeObserver = new ResizeObserver(resize);
  try {
    resize();
    viewport.prepend(canvas);
    viewport.classList.add('has-3d');
    toolbar.hidden = false;
    resizeObserver.observe(viewport);
    controls.addEventListener('change', draw);
    toolbar.addEventListener('click', changePreset);
    canvas.addEventListener('webglcontextlost', dispose);
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
