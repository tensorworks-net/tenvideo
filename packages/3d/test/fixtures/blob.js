// A custom object for the tests: a ball whose colour and size are told to it each frame.
import { Mesh, MeshBasicMaterial, SphereGeometry } from 'three';

export default ({ THREE }) => {
  if (THREE.Mesh !== Mesh) throw new Error("the module's three is not the engine's");
  const material = new MeshBasicMaterial({ toneMapped: false });
  const object = new Mesh(new SphereGeometry(1, 32, 16), material);
  return { object, update: ({ color, size }) => { material.color.set(color); object.scale.setScalar(size); } };
};
