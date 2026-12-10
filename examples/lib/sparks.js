// A custom object for @tensorworks-net/tenvideo-3d (see custom() there): a cloud of small lights drifting round the middle of
// a scene. It runs in the engine's page, with the engine's three.js; update() sets it from its values and the
// time alone, so a frame is the same whenever it is drawn.
//
//   custom(new URL('./lib/sparks.js', import.meta.url).pathname, { props: { color: '#ffd9a0', size: 0.05, speed: 6 } })
export default ({ THREE }) => {
  const count = 900, positions = new Float32Array(count * 3);
  // (its own numbers, the same every time: the page's Math.random would make every render different)
  let seed = 7;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const turn = random() * Math.PI * 2, out = 2.5 + random() * 7.5;
    positions.set([Math.cos(turn) * out, random() * 5, Math.sin(turn) * out], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({ size: 0.05, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const object = new THREE.Points(geometry, material);
  return {
    object,
    update({ color = '#ffffff', size = 0.05, speed = 6, opacity = 0.9 }, time) {
      material.color.set(color);
      material.size = size;
      material.opacity = opacity;
      object.rotation.y = (time * speed * Math.PI) / 180;
      object.position.y = Math.sin(time * 0.6) * 0.15;
    }
  };
};
