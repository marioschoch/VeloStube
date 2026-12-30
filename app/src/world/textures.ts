/** Shared tileable textures (tools/world-assets/ground.py), loaded once and kept for the lifetime of the page. */
import * as THREE from 'three';

const URLS = {
  ground: new URL('./assets/ground.webp', import.meta.url).href,
  road: new URL('./assets/road.webp', import.meta.url).href,
  noise: new URL('./assets/noise.webp', import.meta.url).href,
};
type Id = keyof typeof URLS;

function placeholder(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** Uniforms holding the textures: neutral grey until the files are there. */
export const textureUniforms = {
  tGround: { value: placeholder() as THREE.Texture },
  tRoad: { value: placeholder() as THREE.Texture },
  tNoise: { value: placeholder() as THREE.Texture },
};

let loading: Promise<void> | null = null;

export function loadTextures(anisotropy: number): Promise<void> {
  if (loading) return loading;
  const loader = new THREE.TextureLoader();
  const one = async (id: Id, u: { value: THREE.Texture }) => {
    const t = await loader.loadAsync(URLS[id]);
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    u.value.dispose();
    u.value = t;
  };
  loading = Promise.all([
    one('ground', textureUniforms.tGround),
    one('road', textureUniforms.tRoad),
    one('noise', textureUniforms.tNoise),
  ]).then(() => undefined);
  loading.catch(() => (loading = null));
  return loading;
}

/** A second WebGL context (leaving and re-entering a ride) uploads the same images again. */
export function reuploadTextures(): void {
  for (const u of Object.values(textureUniforms)) u.value.needsUpdate = true;
}
