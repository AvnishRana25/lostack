/** Everything that moves by itself moves on the graphics card, so a frame costs the page almost nothing. */

/** Squares hanging in the dark. Lost signals end up looking like these. */
export const FIELD_VERTEX = /* glsl */ `
  uniform float uTime, uDpr;
  attribute vec4 aSeed;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.07 + aSeed.x * 6.28) * 0.6;
    p.y += cos(uTime * 0.05 + aSeed.y * 6.28) * 0.4;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = floor((1.0 + aSeed.z * aSeed.z * aSeed.z * 5.0) * uDpr + 0.5);
    vAlpha = 0.06 + 0.3 * aSeed.w * (0.6 + 0.4 * sin(uTime * 0.7 + aSeed.x * 40.0));
  }`
export const FIELD_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(uColor, vAlpha);
    #include <colorspace_fragment>
  }`

/** A message: a flock of squares that follows a curve from A to C, and comes apart if it is lost. */
export const FLOCK_VERTEX = /* glsl */ `
  uniform vec3 uA, uB, uC, uColor, uDust;
  uniform float uHead, uTail, uBreak, uTime, uDpr, uSize;
  attribute vec4 aSeed;
  varying vec4 vColor;
  vec3 along(float t) { float k = 1.0 - t; return k * k * uA + 2.0 * k * t * uB + t * t * uC; }
  void main() {
    float s = uHead - aSeed.x * aSeed.x * uTail;
    float t = clamp(s, 0.0, 1.0);
    vec3 p = along(t);
    vec3 forward = normalize(along(min(t + 0.01, 1.0)) - along(max(t - 0.01, 0.0)));
    vec3 side = normalize(cross(forward, vec3(0.0, 0.0, 1.0)));
    vec3 up = cross(side, forward);
    float angle = aSeed.y * 6.2831 + uTime * (aSeed.z - 0.5) * 1.6;
    float spread = 0.03 + 0.44 * pow(aSeed.z, 1.7) * (0.25 + 0.75 * sin(3.1416 * t)) * smoothstep(0.0, 0.3, aSeed.x + 0.06);
    p += (side * cos(angle) + up * sin(angle)) * spread;

    vec3 away = vec3(cos(aSeed.y * 6.2831), sin(aSeed.x * 17.0 + aSeed.y * 9.0), sin(aSeed.z * 25.0) * 0.8);
    p += away * uBreak * (0.35 + 2.7 * aSeed.w * aSeed.w);
    p += uBreak * 0.18 * vec3(sin(uTime * 0.5 + aSeed.x * 20.0), cos(uTime * 0.4 + aSeed.y * 20.0), 0.0);

    float shown = step(0.0, s) * step(s, 1.0);
    vColor = vec4(mix(uColor, uDust, 0.45 * smoothstep(0.15, 0.95, uBreak + aSeed.w * 0.25)), shown * mix(0.95, 0.22 + 0.5 * aSeed.z, smoothstep(0.0, 1.0, uBreak)));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = floor((1.4 + aSeed.w * 3.4) * uSize * uDpr + 0.5);
  }`
export const FLOCK_FRAGMENT = /* glsl */ `
  varying vec4 vColor;
  void main() {
    if (vColor.a < 0.01) discard;
    gl_FragColor = vColor;
    #include <colorspace_fragment>
  }`

/** Ashima's 3D simplex noise, by Ian McEwan and Stefan Gustavson. MIT licence. */
const NOISE = /* glsl */ `
  vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
  float noise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    vec3 i = floor(v + dot(v, C.yyy)); vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz); vec3 l = 1.0 - g; vec3 i1 = min(g, l.zxy); vec3 i2 = max(g, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx; vec3 x2 = x0 - i2 + 2.0 * C.xxx; vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;
    i = mod(i, 289.0);
    vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    vec3 ns = vec3(2.0 / 7.0, 0.5 / 7.0 - 1.0, 1.0 / 7.0);
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z); vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy; vec4 y = y_ * ns.x + ns.yyyy; vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy); vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0; vec4 s1 = floor(b1) * 2.0 + 1.0; vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy; vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x); vec3 p1 = vec3(a0.zw, h.y); vec3 p2 = vec3(a1.xy, h.z); vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = 1.79284291400159 - 0.85373472095314 * vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0); m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }`

/** The agent: a turned, translucent body with contour lines. Its surface is calm while it knows, and restless while it doesn't. */
export const CORE_VERTEX = /* glsl */ `
  uniform float uTime, uDoubt, uPhase;
  varying vec3 vNormal, vView, vLocal;
  ${NOISE}
  float swell(vec3 d) {
    float calm = noise(d * 1.15 + vec3(0.0, uTime * 0.10 + uPhase, 0.0)) * 0.13;
    float restless = noise(d * 2.1 + vec3(uTime * 0.6, uPhase, uTime * 0.35)) * 0.16 * uDoubt;
    return 1.0 + calm + restless;
  }
  void main() {
    vec3 d = normalize(position);
    vec3 a = normalize(abs(d.y) > 0.95 ? cross(d, vec3(1.0, 0.0, 0.0)) : cross(d, vec3(0.0, 1.0, 0.0)));
    vec3 b = cross(d, a);
    vec3 p = d * swell(d);
    vec3 pa = normalize(d + a * 0.04); vec3 pb = normalize(d + b * 0.04);
    vec3 n = normalize(cross(pa * swell(pa) - p, pb * swell(pb) - p));
    if (dot(n, d) < 0.0) n = -n;
    vec4 world = modelViewMatrix * vec4(p, 1.0);
    vNormal = normalize(normalMatrix * n);
    vView = normalize(-world.xyz);
    vLocal = p;
    gl_Position = projectionMatrix * world;
  }`
export const CORE_FRAGMENT = /* glsl */ `
  uniform vec3 uBody, uRim, uLight, uAlarm;
  uniform float uDoubt, uOpacity;
  varying vec3 vNormal, vView, vLocal;
  void main() {
    vec3 n = normalize(vNormal);
    float edge = pow(1.0 - max(dot(n, normalize(vView)), 0.0), 2.1);
    float key = max(dot(n, normalize(vec3(-0.45, 0.75, 0.6))), 0.0);
    float level = vLocal.y * 8.5;
    float width = fwidth(level);
    float line = 1.0 - smoothstep(width * 0.6, width * 1.7, abs(fract(level) - 0.5));
    vec3 color = mix(uBody, uRim, edge * 0.85);
    color += uLight * pow(key, 5.0) * 0.38;
    color = mix(color, uLight, line * (0.22 + 0.5 * key));
    color = mix(color, uAlarm, uDoubt * edge * 0.45);
    gl_FragColor = vec4(color, (0.28 + 0.58 * edge + 0.22 * key + 0.35 * line) * uOpacity);
    #include <colorspace_fragment>
  }`
