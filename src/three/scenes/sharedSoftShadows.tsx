import { useEffect, useId } from "react";
import { useThree } from "@react-three/fiber";
import { BasicShadowMap, ShaderChunk, type Camera, type Scene, type WebGLRenderer } from "three";

/**
 * Ombres douces à pénombre (PCSS), partagées entre toutes les scènes ouvertes.
 *
 * Le `SoftShadows` de drei réécrit le morceau de shader global de three.js à
 * partir de sa valeur du moment : deux fiches à l'écran en même temps (une qui
 * s'ouvre pendant que l'autre se ferme) l'injectaient donc deux fois, et le
 * shader ne compilait plus (« randRGB » défini en double, ombres perdues).
 * Ici, le morceau est toujours rebâti depuis l'original, gardé au chargement
 * du module, et rendu à l'original quand la dernière scène s'en va.
 *
 * Code du shader repris de @react-three/drei 10.7.9 (`core/softShadows.js`,
 * licence MIT, intégration @N8Programs).
 */

type Params = { size: number; samples: number; focus: number };

const PRISTINE = ShaderChunk.shadowmap_pars_fragment;
const users = new Map<string, Params>();
let applied: string | null = null;

/** Rebâtit le morceau de shader global d'après la première scène encore ouverte. */
function applyChunk() {
  const first = users.values().next().value as Params | undefined;
  if (!first) {
    ShaderChunk.shadowmap_pars_fragment = PRISTINE;
    applied = null;
    return;
  }
  const key = `${first.size}|${first.samples}|${first.focus}`;
  if (key === applied) return;
  const patched = patchChunk(PRISTINE, first);
  if (!patched) return;
  ShaderChunk.shadowmap_pars_fragment = patched;
  applied = key;
}

/** Morceau de shader avec PCSS, ou null si le point d'injection est introuvable. */
export function patchChunk(original: string, params: Params): string | null {
  const packedDepth = !original.includes("sampler2DShadow");
  const marker = "if ( frustumTest ) {";
  const start = original.lastIndexOf("float getShadow( sampler2D shadowMap");
  const at = original.indexOf(marker, start);
  if (start < 0 || at < 0) return null;
  const end = at + marker.length;
  const hasIntensity = original.slice(start, end).includes("shadowIntensity");
  const ret = hasIntensity
    ? "return mix( 1.0, PCSS( shadowMap, shadowCoord ), shadowIntensity );"
    : "return PCSS( shadowMap, shadowCoord );";
  return (original.slice(0, end) + "\n" + ret + original.slice(end))
    .replace("#ifdef USE_SHADOWMAP", "#ifdef USE_SHADOWMAP\n" + pcss(params, packedDepth));
}

/** Recompile les matériaux d'une scène avec le morceau de shader courant. */
function recompile(gl: WebGLRenderer, scene: Scene, camera: Camera) {
  scene.traverse((object) => {
    const material = (object as { material?: unknown }).material;
    if (!material) return;
    const list = (Array.isArray(material) ? material : [material]) as { dispose?: () => void; needsUpdate: boolean }[];
    for (const m of list) {
      gl.properties.remove(m as never);
      m.dispose?.();
      m.needsUpdate = true;
    }
  });
  if (gl.info.programs) gl.info.programs.length = 0;
  gl.compile(scene, camera);
}

export function SharedSoftShadows({ size = 25, samples = 10, focus = 0 }: Partial<Params>) {
  const id = useId();
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    users.set(id, { size, samples, focus });
    applyChunk();
    // PCF passe par un échantillonneur de comparaison sans accès à la
    // profondeur brute : PCSS a besoin de la carte d'ombre « Basic »
    const originalType = gl.shadowMap.type;
    if (PRISTINE.includes("sampler2DShadow")) gl.shadowMap.type = BasicShadowMap;
    recompile(gl, scene, camera);
    return () => {
      users.delete(id);
      applyChunk();
      gl.shadowMap.type = originalType;
    };
  }, [id, gl, scene, camera, size, samples, focus]);
  return null;
}

function pcss({ focus, size, samples }: Params, packedDepth: boolean) {
  const depthSample = packedDepth
    ? "unpackRGBAToDepth( texture2D( shadowMap, uv + offset ) )"
    : "texture2D( shadowMap, uv + offset ).r";
  return `
#define PENUMBRA_FILTER_SIZE float(${size})
#define RGB_NOISE_FUNCTION(uv) (randRGB(uv))
vec3 randRGB(vec2 uv) {
  return vec3(
    fract(sin(dot(uv, vec2(12.75613, 38.12123))) * 13234.76575),
    fract(sin(dot(uv, vec2(19.45531, 58.46547))) * 43678.23431),
    fract(sin(dot(uv, vec2(23.67817, 78.23121))) * 93567.23423)
  );
}
vec3 lowPassRandRGB(vec2 uv) {
  vec3 result = vec3(0);
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0, +1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0, +1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0, +1.0));
  result *= 0.111111111;
  return result;
}
vec3 highPassRandRGB(vec2 uv) {
  return RGB_NOISE_FUNCTION(uv) - lowPassRandRGB(uv) + 0.5;
}
vec2 pcssVogelDiskSample(int sampleIndex, int sampleCount, float angle) {
  const float goldenAngle = 2.399963f;
  float r = sqrt(float(sampleIndex) + 0.5f) / sqrt(float(sampleCount));
  float theta = float(sampleIndex) * goldenAngle + angle;
  return vec2(cos(theta), sin(theta)) * r;
}
float penumbraSize( const in float zReceiver, const in float zBlocker ) {
  return (zReceiver - zBlocker) / zBlocker;
}
float findBlocker(sampler2D shadowMap, vec2 uv, float compare, float angle) {
  float texelSize = 1.0 / float(textureSize(shadowMap, 0).x);
  float blockerDepthSum = float(${focus});
  float blockers = 0.0;
  int j = 0;
  vec2 offset = vec2(0.);
  float depth = 0.;
  #pragma unroll_loop_start
  for(int i = 0; i < ${samples}; i ++) {
    offset = (pcssVogelDiskSample(j, ${samples}, angle) * texelSize) * 2.0 * PENUMBRA_FILTER_SIZE;
    depth = ${depthSample};
    if (depth < compare) {
      blockerDepthSum += depth;
      blockers++;
    }
    j++;
  }
  #pragma unroll_loop_end
  if (blockers > 0.0) {
    return blockerDepthSum / blockers;
  }
  return -1.0;
}
float vogelFilter(sampler2D shadowMap, vec2 uv, float zReceiver, float filterRadius, float angle) {
  float texelSize = 1.0 / float(textureSize(shadowMap, 0).x);
  float shadow = 0.0f;
  int j = 0;
  vec2 vogelSample = vec2(0.0);
  vec2 offset = vec2(0.0);
  #pragma unroll_loop_start
  for (int i = 0; i < ${samples}; i++) {
    vogelSample = pcssVogelDiskSample(j, ${samples}, angle) * texelSize;
    offset = vogelSample * (1.0 + filterRadius * float(${size}));
    shadow += step( zReceiver, ${depthSample} );
    j++;
  }
  #pragma unroll_loop_end
  return shadow * 1.0 / ${samples}.0;
}
float PCSS (sampler2D shadowMap, vec4 coords) {
  vec2 uv = coords.xy;
  float zReceiver = coords.z;
  float angle = highPassRandRGB(gl_FragCoord.xy).r * PI2;
  float avgBlockerDepth = findBlocker(shadowMap, uv, zReceiver, angle);
  if (avgBlockerDepth == -1.0) {
    return 1.0;
  }
  float penumbraRatio = penumbraSize(zReceiver, avgBlockerDepth);
  return vogelFilter(shadowMap, uv, zReceiver, 1.25 * penumbraRatio, angle);
}`;
}
