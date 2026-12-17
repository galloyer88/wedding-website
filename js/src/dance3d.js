/*  Laurel & Gaël — scroll-driven 3D first dance
    ------------------------------------------------
    Source for js/dance3d.js. To rebuild after editing:
      npx esbuild js/src/dance3d.js --bundle --minify --format=iife --outfile=js/dance3d.js
    Timeline (s = scroll progress through #scene, 0 → 1)
      0.00–0.22  walk in from each side
      0.22–0.27  turn to each other, bow & curtsy
      0.27–0.33  step together and take hold
      0.33–0.76  waltz: two full turns with rise and fall
      0.76–0.87  she twirls under his arm, dress flares
      0.87–1.00  he dips her; petals fall
*/
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (s, a, b) => clamp((s - a) / (b - a), 0, 1);
const sm = t => t * t * (3 - 2 * t);
const smr = (a, b, x) => sm(seg(x, a, b));
const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const bell = t => Math.sin(Math.PI * clamp(t, 0, 1));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

/* ---------- geometry helpers ---------- */
// Grid surface: fn(u, v, out) fills a Vector3. Closed = wraps in u.
class Surface {
  constructor(nu, nv, fn, closed = true) {
    this.nu = nu; this.nv = nv; this.fn = fn; this.closed = closed;
    const cols = closed ? nu : nu + 1;
    this.cols = cols;
    const n = cols * (nv + 1);
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i; uv[k * 2] = i / nu; uv[k * 2 + 1] = 1 - j / nv;
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * cols + i, b = j * cols + ((i + 1) % cols), c = (j + 1) * cols + i, d = (j + 1) * cols + ((i + 1) % cols);
      idx.push(a, c, b, b, c, d);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.geo = g; this._v = V();
    this.update();
  }
  update(fn = this.fn) {
    const p = this.geo.attributes.position.array, v = this._v;
    for (let j = 0; j <= this.nv; j++) for (let i = 0; i < this.cols; i++) {
      fn(i / this.nu, j / this.nv, v);
      const k = (j * this.cols + i) * 3; p[k] = v.x; p[k + 1] = v.y; p[k + 2] = v.z;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
}

// Smooth curve through [y, r] points (Catmull-Rom in y)
function profile(pts) {
  return y => {
    if (y <= pts[0][0]) return pts[0][1];
    if (y >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let i = 0; while (pts[i + 1][0] < y) i++;
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const t = (y - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / 2, m2 = (p3[1] - p1[1]) / 2;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

function lathe(pts, zs, nu = 64, nv = 48) {
  const R = profile(pts), y0 = pts[0][0], y1 = pts[pts.length - 1][0];
  return new Surface(nu, nv, (u, v, o) => {
    const a = u * Math.PI * 2, y = lerp(y1, y0, v), r = R(y);
    o.set(Math.sin(a) * r, y, Math.cos(a) * r * (typeof zs === 'function' ? zs(y) : zs));
  }).geo;
}

function body(pts, nu = 72, nv = 56, ex = 2.4) {
  // pts: [y, rx, rz]; superellipse cross-sections for a tailored look
  const RX = profile(pts.map(p => [p[0], p[1]])), RZ = profile(pts.map(p => [p[0], p[2]]));
  const y0 = pts[0][0], y1 = pts[pts.length - 1][0];
  return new Surface(nu, nv, (u, v, o) => {
    const a = u * Math.PI * 2, y = lerp(y1, y0, v), s = Math.sin(a), c = Math.cos(a);
    o.set(Math.sign(s) * Math.pow(Math.abs(s), 2 / ex) * RX(y), y, Math.sign(c) * Math.pow(Math.abs(c), 2 / ex) * RZ(y));
  }).geo;
}

function headGeo(rx, ry, rz, jaw) {
  const g = new THREE.SphereGeometry(1, 56, 40), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const low = Math.max(0, -y);
    x *= rx * (1 - jaw * Math.pow(low, 1.4));
    z = z * rz * (1 - .12 * low) + .014 * low * Math.max(0, z);
    z -= .018 * Math.max(0, z) * Math.max(0, y); // soften forehead
    y *= ry;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function hairTexture(base, streak) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = base; x.fillRect(0, 0, 512, 64);
  for (let i = 0; i < 900; i++) {
    const px = Math.random() * 512, w = .6 + Math.random() * 1.8, l = Math.random();
    x.fillStyle = l > .5 ? `rgba(${streak},${.08 + Math.random() * .22})` : `rgba(0,0,0,${.06 + Math.random() * .18})`;
    x.fillRect(px, 0, w, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  stops.forEach(([o, col]) => g.addColorStop(o, col));
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------- limbs: two-bone IK, built in world space ---------- */
const _d = V(), _p = V(), _t = V();
function solveIK(S, T, l1, l2, pole, outE, outT) {
  _d.subVectors(T, S); let dist = _d.length();
  const max = (l1 + l2) * .995, min = Math.abs(l1 - l2) + .02;
  _d.normalize();
  dist = clamp(dist, min, max);
  outT.copy(S).addScaledVector(_d, dist);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, -1, 0).addScaledVector(_d, -_d.y);
  _p.normalize();
  outE.copy(S).addScaledVector(_d, a).addScaledVector(_p, h);
}
function ball(r, mat) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), mat); m.castShadow = true; return m; }
// Smooth swept tube along shoulder→elbow→wrist→fingertip (or hip→knee→ankle).
// rings: array of {t, ra, rb, mat}; consecutive rings with different mat split groups.
class Sweep {
  constructor(parent, rings, nRad, mats) {
    this.rings = rings; this.nRad = nRad;
    const nr = rings.length, g = new THREE.BufferGeometry();
    this.pos = new Float32Array((nr * nRad + 2) * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const idx = [], c0 = nr * nRad, c1 = c0 + 1;
    let split = nr - 1; for (let j = 1; j < nr; j++) if (rings[j].mat !== rings[0].mat) { split = j; break; }
    for (let i = 0; i < nRad; i++) idx.push(c0, (i + 1) % nRad, i);
    const quad = j => { for (let i = 0; i < nRad; i++) { const a = j * nRad + i, b = j * nRad + (i + 1) % nRad, c = a + nRad, d = b + nRad; idx.push(a, b, c, b, d, c); } };
    for (let j = 0; j < split; j++) quad(j);
    const g0 = idx.length;
    for (let j = split; j < nr - 1; j++) quad(j);
    for (let i = 0; i < nRad; i++) idx.push(c1, (nr - 1) * nRad + i, (nr - 1) * nRad + (i + 1) % nRad);
    g.setIndex(idx);
    g.addGroup(0, g0, 0); g.addGroup(g0, idx.length - g0, mats.length > 1 ? 1 : 0);
    this.mesh = new THREE.Mesh(g, mats); this.mesh.castShadow = true; this.mesh.frustumCulled = false;
    parent.add(this.mesh);
    this.curve = new THREE.CatmullRomCurve3([V(), V(), V(), V()], false, 'centripetal', .5);
    this.curve.arcLengthDivisions = 80;
    this.P = rings.map(() => V()); this.T = rings.map(() => V());
    this.N = V(); this.B = V();
  }
  update(points, ref) {
    const c = this.curve; for (let i = 0; i < 4; i++) c.points[i].copy(points[i]);
    c.updateArcLengths();
    const R = this.rings, P = this.P, T = this.T, n = this.nRad, p = this.pos;
    for (let j = 0; j < R.length; j++) c.getPointAt(clamp(R[j].t, 0, 1), P[j]);
    for (let j = 0; j < R.length; j++) {
      const a = P[Math.max(0, j - 1)], b = P[Math.min(R.length - 1, j + 1)];
      T[j].subVectors(b, a); if (T[j].lengthSq() < 1e-10) T[j].copy(T[Math.max(0, j - 1)]); T[j].normalize();
    }
    const N = this.N.copy(ref).addScaledVector(T[0], -ref.dot(T[0])).normalize(), B = this.B;
    for (let j = 0; j < R.length; j++) {
      N.addScaledVector(T[j], -N.dot(T[j])).normalize(); B.crossVectors(T[j], N);
      for (let i = 0; i < n; i++) {
        const ph = i / n * Math.PI * 2, cs = Math.cos(ph) * R[j].ra, sn = Math.sin(ph) * R[j].rb, k = (j * n + i) * 3;
        p[k] = P[j].x + N.x * cs + B.x * sn; p[k + 1] = P[j].y + N.y * cs + B.y * sn; p[k + 2] = P[j].z + N.z * cs + B.z * sn;
      }
    }
    const e = R.length * n * 3, l = P.length - 1;
    p[e] = P[0].x; p[e + 1] = P[0].y; p[e + 2] = P[0].z;
    p[e + 3] = P[l].x + T[l].x * .004; p[e + 4] = P[l].y + T[l].y * .004; p[e + 5] = P[l].z + T[l].z * .004;
    const g = this.mesh.geometry; g.attributes.position.needsUpdate = true; g.computeVertexNormals();
  }
}
function armRings(l1, l2, hand, sleeve, skin, r, h) {
  const L = l1 + l2 + hand, te = l1 / L, tw = (l1 + l2) / L, rings = [];
  for (let j = 0; j <= 22; j++) {
    const t = tw * j / 22, k = t / te;
    const rr = t < te ? lerp(r[0], r[1], sm(k)) * (1 + .1 * Math.sin(Math.PI * clamp(k * 1.2, 0, 1))) : lerp(r[1], r[2], (t - te) / (tw - te)) * (1 + .07 * Math.sin(Math.PI * clamp((t - te) / (tw - te) * 1.6, 0, 1)));
    rings.push({ t, ra: rr, rb: rr, mat: sleeve });
  }
  for (let j = 0; j <= 12; j++) {
    const u = j / 12, t = lerp(tw, 1, u);
    const w = h[1] * (1 + .25 * Math.sin(Math.PI * Math.min(u * 1.4, 1))) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (u - .45) / .55), 2)));
    const th = h[0] * (1 + .15 * Math.sin(Math.PI * u)) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (u - .5) / .5), 2)));
    rings.push({ t: j === 0 ? t + 1e-4 : t, ra: Math.max(th, .002), rb: Math.max(w, .002), mat: skin });
  }
  return rings;
}

/* ---------- materials ---------- */
const M = {
  skinB: new THREE.MeshPhysicalMaterial({ color: '#efc4a6', roughness: .48, sheen: .5, sheenColor: '#ffd8c4', sheenRoughness: .6 }),
  skinG: new THREE.MeshPhysicalMaterial({ color: '#e0ad8e', roughness: .52, sheen: .35, sheenColor: '#ffd0b8', sheenRoughness: .6 }),
  dress: new THREE.MeshPhysicalMaterial({ color: '#f7efe3', roughness: .3, sheen: 1, sheenColor: '#fff6ea', sheenRoughness: .35, clearcoat: .2, clearcoatRoughness: .4, side: THREE.DoubleSide }),
  suit: new THREE.MeshPhysicalMaterial({ color: '#1b1819', roughness: .62, sheen: .7, sheenColor: '#5c5050', sheenRoughness: .5 }),
  satin: new THREE.MeshPhysicalMaterial({ color: '#141213', roughness: .22, clearcoat: .5, clearcoatRoughness: .25 }),
  shirt: new THREE.MeshStandardMaterial({ color: '#0e0d0d', roughness: .55 }),
  shoe: new THREE.MeshPhysicalMaterial({ color: '#0b0a0a', roughness: .18, clearcoat: 1, clearcoatRoughness: .1 }),
  gold: new THREE.MeshStandardMaterial({ color: '#d4ad62', metalness: 1, roughness: .25 }),
};
const tB = hairTexture('#b8b8b8', '255,235,210'); tB.repeat.set(5, 1);
M.hairB = new THREE.MeshPhysicalMaterial({ color: '#8a4526', map: tB, bumpMap: tB, bumpScale: 1.2, roughness: .42, sheen: .8, sheenColor: '#e0905a', sheenRoughness: .35, side: THREE.DoubleSide });
const tG = hairTexture('#b0b0b0', '255,230,200'); tG.repeat.set(7, 1);
M.hairG = new THREE.MeshPhysicalMaterial({ color: '#3a281c', map: tG, bumpMap: tG, bumpScale: 1.5, roughness: .5, sheen: .5, sheenColor: '#8a6040', sheenRoughness: .4 });

/* ---------- figures ---------- */
class Figure {
  constructor(scene, bride) {
    this.bride = bride; this.scene = scene;
    const d = bride
      ? { waist: 1.0, sh: [.152, 1.335], neck: [1.36, 1.49], head: .1, l1: .265, l2: .235, hand: .085, ar: [.036, .03, .023], hr: [.011, .019] }
      : { waist: 1.02, sh: [.185, 1.415], neck: [1.43, 1.60], head: .118, l1: .3, l2: .275, hand: .1, ar: [.064, .054, .047], hr: [.014, .024] };
    this.d = d;
    Object.assign(this, { bob: 0, pitch: 0, roll: 0, twist: 0, hYaw: 0, hPitch: 0, hRoll: 0, flare: 0, hairFlare: 0, swayX: 0, swayZ: 0, hairSwayX: 0, hairSwayZ: 0, spin: 0 });
    this.root = new THREE.Group(); scene.add(this.root);
    this.upper = new THREE.Group(); this.upper.position.y = d.waist; this.root.add(this.upper);
    this.ui = new THREE.Group(); this.ui.position.y = -d.waist; this.upper.add(this.ui); // absolute-height coords
    const skin = bride ? M.skinB : M.skinG;
    const add = (m, p = this.ui) => { m.castShadow = true; p.add(m); return m; };

    // neck + head
    const neckR = bride ? .039 : .055;
    add(new THREE.Mesh(new THREE.CylinderGeometry(neckR * .92, neckR, d.neck[1] - d.neck[0] + .06, 28), skin)).position.y = (d.neck[0] + d.neck[1]) / 2;
    this.head = new THREE.Group(); this.head.position.y = d.neck[1]; this.ui.add(this.head);
    const hc = V(0, d.head, 0);
    const hg = bride ? headGeo(.08, .106, .094, .27) : headGeo(.089, .117, .103, .17);
    if (!bride) { // subtle stubble shading on jaw
      const c = [], n = hg.attributes.normal, a = new THREE.Color('#ffffff'), b = new THREE.Color('#c6a596');
      for (let i = 0; i < n.count; i++) { const k = smr(-.02, -.4, n.getY(i)) * smr(-.3, .25, n.getZ(i)) * .8; const col = a.clone().lerp(b, k); c.push(col.r, col.g, col.b); }
      hg.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      this.headMesh = add(new THREE.Mesh(hg, Object.assign(M.skinG.clone(), { vertexColors: true })), this.head);
    } else this.headMesh = add(new THREE.Mesh(hg, skin), this.head);
    this.headMesh.position.copy(hc);
    const nose = add(new THREE.Mesh(new THREE.CapsuleGeometry(bride ? .011 : .014, bride ? .026 : .034, 6, 12), skin), this.head);
    nose.position.set(0, hc.y - .008, bride ? .089 : .098); nose.rotation.x = -.38; nose.scale.set(1, 1, .75);
    if (!bride) for (const sx of [-1, 1]) {
      const e = add(new THREE.Mesh(new THREE.SphereGeometry(bride ? .019 : .024, 16, 12), skin), this.head);
      e.position.set(sx * (bride ? .078 : .088), hc.y - .006, -.006); e.scale.set(.45, 1, .75);
    }

    if (bride) this.buildBride(add, hc, skin); else this.buildGroom(add, hc);

    // arms (index 0 = own left = local +x)
    const sleeve = bride ? skin : M.suit;
    this.arms = [0, 1].map(() => new Sweep(scene, armRings(d.l1, d.l2, d.hand, 0, 1, d.ar, d.hr), 22, bride ? [skin] : [sleeve, skin]));
    this.shoulderLocal = [V(d.sh[0], d.sh[1], -.01), V(-d.sh[0], d.sh[1], -.01)];
    this.handT = [V(), V()]; this.pole = [V(), V()];
    this.S = V(); this.E = V(); this.W = V(); this.Tip = V();
  }

  // simple porcelain-figurine face: smiling closed eyes, soft brows, a smile
  face(hc) {
    const b = this.bride, hm = this.headMesh, rc = new THREE.Raycaster();
    hm.updateMatrix();
    const ink = new THREE.MeshStandardMaterial({ color: b ? '#4a2a1e' : '#2e1f17', roughness: .6 });
    const lip = new THREE.MeshStandardMaterial({ color: b ? '#b5605a' : '#7a4a3e', roughness: .45 });
    const blush = new THREE.MeshBasicMaterial({ color: '#ff9c8a', transparent: true, opacity: .16, depthWrite: false });
    const put = (x, y, geo, mat, rot = 0, lift = .0015) => {
      rc.set(V(x, y, .5), V(0, 0, -1));
      const h = rc.intersectObject(hm, false)[0]; if (!h) return;
      const p = this.head.worldToLocal(h.point.clone()), n = h.face.normal.clone().normalize();
      const m = new THREE.Mesh(geo, mat); m.position.copy(p).addScaledVector(n, lift);
      m.quaternion.setFromUnitVectors(V(0, 0, 1), n); m.rotateZ(rot); this.head.add(m); return m;
    };
    this.head.updateMatrixWorld(true);
    const ey = hc.y + (b ? .006 : .01), ex = b ? .029 : .032;
    for (const sx of [-1, 1]) {
      put(sx * ex, ey, new THREE.TorusGeometry(b ? .0105 : .011, b ? .0021 : .0024, 6, 18, Math.PI), ink);
      if (b) { const l = put(sx * (ex + .009), ey + .002, new THREE.CapsuleGeometry(.0011, .006, 3, 6), ink, sx * -1.1); } // lash flick
      put(sx * (ex + .002), ey + (b ? .026 : .03), new THREE.TorusGeometry(.02, b ? .0016 : .0028, 6, 18, .95), ink, Math.PI / 2 - .475 + sx * .08);
      put(sx * (ex + .006), ey - .032, new THREE.CircleGeometry(.017, 20), blush, 0, .001);
    }
    put(0, hc.y - (b ? .045 : .052), new THREE.TorusGeometry(b ? .014 : .017, b ? .0032 : .0026, 6, 20, Math.PI), lip, Math.PI);
  }

  buildGroom(add, hc) {
    // tailored jacket: broad shoulders, suppressed waist
    const jacket = add(new THREE.Mesh(body([[.8, .172, .122], [.9, .17, .118], [1.02, .158, .112], [1.18, .185, .122], [1.32, .208, .126], [1.4, .218, .118], [1.45, .2, .1], [1.49, .13, .08], [1.52, .07, .058], [1.54, .056, .05]]), M.suit));
    jacket.receiveShadow = true;
    // lapels follow the chest
    const FZ = profile([[1.0, .112], [1.18, .122], [1.32, .126], [1.42, .116]]);
    for (const sx of [-1, 1]) {
      const pts = [V(sx * .012, 1.06, FZ(1.06) + .003), V(sx * .06, 1.24, FZ(1.24) + .004), V(sx * .1, 1.38, FZ(1.38) + .002), V(sx * .085, 1.47, .085)];
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 30, .011, 8), M.satin)).scale.z = 1;
    }
    const v = add(new THREE.Mesh(new THREE.ConeGeometry(.034, .1, 3, 1), M.skinG)); // open-collar skin V
    v.position.set(0, 1.455, .088); v.rotation.set(-.35, Math.PI, Math.PI); v.scale.set(1, 1, .3);
    for (const sx of [-1, 1]) { const col = add(new THREE.Mesh(new THREE.BoxGeometry(.034, .06, .01), M.shirt)); col.position.set(sx * .036, 1.5, .066); col.rotation.set(-.45, 0, sx * .55); }
    add(new THREE.Mesh(new THREE.CylinderGeometry(.062, .062, .05, 28, 1, true, .65, Math.PI * 2 - 1.3), Object.assign(M.shirt.clone(), { side: THREE.DoubleSide }))).position.y = 1.55; // open shirt collar
    const btn = add(ball(.008, M.satin)); btn.position.set(0, 1.02, .114);
    // hair: close-cropped tousled cap that sits flush with the head
    const hg = new THREE.SphereGeometry(1, 72, 54), p = hg.attributes.position, n = V();
    for (let i = 0; i < p.count; i++) {
      n.set(p.getX(i), p.getY(i), p.getZ(i));
      const face = smr(-.22, .05, n.z) * smr(.42, .22, n.y);
      const nape = smr(-.25, -.5, n.y);
      const side = smr(.05, -.2, n.y) * smr(.6, .85, Math.abs(n.x));
      const tou = Math.sin(n.x * 13 + 1.3) * Math.sin(n.y * 9 + .7) * Math.sin(n.z * 15 + 2.1) + .5 * Math.sin(n.x * 27 + n.z * 5) * Math.sin(n.z * 21 + n.y * 7);
      const vol = smr(-.1, .7, n.y);
      let r = 1.012 + vol * (.055 + .04 * tou) + .035 * smr(.2, .7, n.z) * smr(.25, .7, n.y);
      const hide = Math.max(face, nape, side);
      r = lerp(r, .8, hide);
      p.setXYZ(i, n.x * .089 * r, n.y * .117 * r, n.z * .103 * r);
    }
    hg.computeVertexNormals();
    add(new THREE.Mesh(hg, M.hairG), this.head).position.copy(hc);

    // legs: smooth trouser tubes + polished shoes
    const legR = []; for (let j = 0; j <= 24; j++) { const t = j / 24, r = t < .5 ? lerp(.074, .06, t * 2) : lerp(.06, .052, (t - .5) * 2); legR.push({ t, ra: r, rb: r * 1.04, mat: 0 }); }
    this.legs = [0, 1].map(() => new Sweep(this.scene, legR, 20, [M.suit]));
    this.shoes = [0, 1].map(() => { const sh = new THREE.Mesh(new THREE.CapsuleGeometry(.04, .16, 8, 18), M.shoe); sh.castShadow = true; sh.scale.set(1.1, 1, .6); this.scene.add(sh); return sh; });
    this.hipLocal = [V(.092, .93, 0), V(-.092, .93, 0)];
    this.footT = [V(), V()];
  }

  buildBride(add, hc, skin) {
    // skin torso with sloped shoulders (under the dress)
    add(new THREE.Mesh(body([[.95, .112, .082], [1.1, .124, .09], [1.22, .138, .1], [1.29, .15, .098], [1.33, .165, .082], [1.355, .14, .07], [1.38, .07, .05], [1.4, .042, .038]], 64, 48, 2.2), skin));
    // dress (deformed each frame)
    const R = profile([[.02, .31], [.25, .262], [.55, .208], [.8, .168], [.92, .153], [1.0, .128], [1.1, .139], [1.18, .153], [1.26, .148], [1.32, .14]]);
    const zs = y => (y > .9 ? .74 : lerp(.97, .74, y / .9));
    const topY = a => 1.29 - .065 * Math.pow(Math.max(0, Math.cos(a)), 2.5) - .1 * Math.pow(Math.max(0, -Math.cos(a)), 2);
    this.dressFns = { R, zs, topY };
    this.upperM = new THREE.Matrix4(); this._q = V();
    this.dress = new Surface(112, 84, (u, v, o) => this.dressPoint(u, v, o));
    this.dressMesh = new THREE.Mesh(this.dress.geo, M.dress); this.dressMesh.castShadow = true; this.dressMesh.receiveShadow = true;
    this.root.add(this.dressMesh);
    // spaghetti straps
    for (const sx of [-1, 1]) {
      const fy = topY(sx * .5), by = topY(Math.PI - sx * .5);
      const pts = [V(sx * .07, fy - .004, R(fy) * .74 * .9), V(sx * .1, 1.345, .045), V(sx * .105, 1.36, -.02), V(sx * .08, by, -R(by) * .74 * .9)];
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, .0032, 6), M.dress));
    }
    // a fine gold necklace
    const neck = add(new THREE.Mesh(new THREE.TorusGeometry(.05, .0018, 6, 48), M.gold)); neck.position.set(0, 1.385, .012); neck.rotation.x = Math.PI / 2 + .55; neck.scale.set(1, 1.15, 1);
    // hair cap with centre parting
    const hg = new THREE.SphereGeometry(1, 72, 54), p = hg.attributes.position, n = V();
    for (let i = 0; i < p.count; i++) {
      n.set(p.getX(i), p.getY(i), p.getZ(i));
      const face = smr(.1, .36, n.z) * smr(.52, .3, n.y) * smr(.88, .6, Math.abs(n.x));
      const part = Math.exp(-Math.pow(n.x / .045, 2)) * smr(.35, .8, n.y) * smr(-.3, .4, n.z);
      let r = (1.07 + .03 * smr(.2, .9, n.y) - .045 * part + .01 * Math.sin(n.y * 22 + n.x * 6)) * lerp(1, .86, face);
      p.setXYZ(i, n.x * .08 * r, n.y * .106 * r + .008, n.z * .094 * r - .006);
    }
    hg.computeVertexNormals();
    add(new THREE.Mesh(hg, M.hairB), this.head).position.copy(hc);
    // long wavy hair: two layers for volume
    this.hairTop = hc.y + this.d.neck[1] - .01;
    this.hair = [0, 1].map(layer => {
      const s = new Surface(80, 48, (u, v, o) => this.hairPoint(u, v, o, layer), false);
      const m = new THREE.Mesh(s.geo, M.hairB); m.castShadow = true; this.ui.add(m); return s;
    });
  }

  dressPoint(u, v, o) {
    const { R, zs, topY } = this.dressFns;
    const a = u * Math.PI * 2, ty = topY(a), vv = Math.pow(v, 1.15);
    const y = lerp(ty, .025, vv);
    let r = R(y);
    const h = clamp((.9 - y) / .88, 0, 1), f = this.flare;
    r *= 1 + .022 * Math.sin(a * 9 + Math.sin(a * 2) * 2) * h + .012 * Math.sin(a * 17 + 1.3) * h; // satin folds
    r *= 1 + f * 1.05 * h * h + f * .08 * h * Math.sin(a * 6 - this.spin * 1.3 + 1.0);
    const yy = y + f * .2 * h * h * h + f * .03 * h * Math.sin(a * 6 - this.spin * 1.3);
    const zf = lerp(zs(y), 1, f * h);
    // cowl drape at the front neckline
    const cowl = smr(1.12, 1.24, y) * Math.pow(Math.max(0, Math.cos(a)), 4) * .012 * (1 + Math.sin(y * 90));
    o.set(Math.sin(a) * r + this.swayX * h * h, yy, Math.cos(a) * (r * zf + cowl) + this.swayZ * h * h);
    const w = smr(.97, 1.1, y);
    if (w > 0) { this._q.copy(o).applyMatrix4(this.upperM); o.lerp(this._q, w); }
  }

  hairPoint(u, v, o, layer) {
    const gap = layer ? .75 : .6;
    const a = lerp(gap, Math.PI * 2 - gap, u), top = this.hairTop - layer * .03, f = this.hairFlare;
    const bottom = (layer ? 1.2 : 1.15) + .03 * Math.sin(a * 7 + layer) + .018 * Math.sin(a * 13 + 1);
    const y0 = lerp(top, bottom, v);
    const k = smr(top, top - .2, y0);
    const front = Math.max(0, Math.cos(a)), off = layer ? -.008 : 0;
    const wave = .013 * Math.sin(y0 * 44 + a * 3 + layer * 2) * smr(0, .3, v);
    let rx = lerp(.085, .19, k) + wave + off;
    let rz = lerp(.096, .118 + .045 * front, k) + wave + off;
    const fl = 1 + f * .8 * v * v; rx *= fl; rz *= fl;
    const y = y0 + f * .1 * v * v - .03 * front * k;
    o.set(Math.sin(a) * rx + this.hairSwayX * v * v, y, Math.cos(a) * rz - .014 + this.hairSwayZ * v * v);
  }

  apply(t) {
    const r = this.root;
    this.upper.rotation.set(this.pitch, this.twist, this.roll, 'YXZ');
    const br = 1 + .006 * Math.sin(t * 1.7 + (this.bride ? 1 : 0));
    this.upper.scale.set(br, 1, br);
    this.head.rotation.set(this.hPitch, this.hYaw, this.hRoll, 'YXZ');
    r.updateMatrixWorld(true);
    if (this.bride) {
      this.upperM.copy(this.root.matrixWorld).invert().multiply(this.ui.matrixWorld);
      this.dress.update();
      this.hair.forEach(h => h.update());
    }
  }

  limbs() {
    const d = this.d;
    for (let i = 0; i < 2; i++) {
      this.S.copy(this.shoulderLocal[i]); this.ui.localToWorld(this.S);
      solveIK(this.S, this.handT[i], d.l1, d.l2, this.pole[i], this.E, this.W);
      _t.subVectors(this.W, this.E).normalize();
      this.Tip.copy(this.W).addScaledVector(_t, d.hand);
      // palm faces inward: reference = pole
      this.arms[i].update([this.S, this.E, this.W, this.Tip], this.pole[i]);
    }
    if (this.legs) for (let i = 0; i < 2; i++) {
      this.S.copy(this.hipLocal[i]); this.root.localToWorld(this.S);
      _p.set(0, .15, 1).applyQuaternion(this.root.quaternion);
      solveIK(this.S, this.footT[i], .435, .425, _p, this.E, this.W);
      _t.subVectors(this.W, this.E).normalize();
      this.Tip.copy(this.W).addScaledVector(_t, .02);
      this.legs[i].update([this.S, this.E, this.W, this.Tip], _p);
      const f = V(0, 0, 1).applyQuaternion(this.root.quaternion);
      const sh = this.shoes[i];
      sh.position.copy(this.W).addScaledVector(f, .06); sh.position.y = Math.max(.04, this.W.y - .03);
      sh.quaternion.setFromUnitVectors(UP, f);
    }
  }
}

/* ---------- main ---------- */
function start() {
  const canvas = document.getElementById('dance-canvas');
  const sceneEl = document.getElementById('dance-scene');
  if (!canvas || !sceneEl) return;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); }
  catch (e) { document.querySelector('.dance-stage').classList.add('no-webgl'); return; }
  const narrow = () => innerWidth < 700;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, narrow() ? 1.75 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .45;
  const camera = new THREE.PerspectiveCamera(30, 1, .1, 60);

  scene.add(new THREE.HemisphereLight('#fff0dc', '#8a6a55', .55));
  const sun = new THREE.DirectionalLight('#ffcf9a', 2.7); sun.position.set(-4, 4.2, 3.2); sun.castShadow = true;
  const sc = sun.shadow.camera; sc.left = -5; sc.right = 5; sc.top = 4; sc.bottom = -2; sc.near = .5; sc.far = 16;
  sun.shadow.mapSize.set(narrow() ? 1024 : 2048, narrow() ? 1024 : 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .02; sun.shadow.radius = 5;
  scene.add(sun);
  const rim = new THREE.DirectionalLight('#ffb27a', 2.2); rim.position.set(3.5, 3, -4.5); scene.add(rim);
  const fill = new THREE.DirectionalLight('#d8defa', .45); fill.position.set(4, 2, 5); scene.add(fill);

  // floor: soft shadow catcher, warm pool of light, inlaid gold rings
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: '#3a2418', opacity: .26 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({
    map: glowTexture([[0, 'rgba(255,226,180,.55)'], [.45, 'rgba(240,196,150,.22)'], [1, 'rgba(240,196,150,0)']]), transparent: true, depthWrite: false }));
  pool.rotation.x = -Math.PI / 2; pool.position.y = .002; scene.add(pool);
  for (const [r, tube] of [[1.55, .007], [1.68, .0035]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 160), M.gold);
    ring.rotation.x = -Math.PI / 2; ring.position.y = .004; ring.scale.z = .4; scene.add(ring);
  }

  const bride = new Figure(scene, true), groom = new Figure(scene, false);

  // gold dust
  const N = 520, dp = new Float32Array(N * 3), ph = new Float32Array(N), sp = new Float32Array(N);
  for (let i = 0; i < N; i++) { dp[i * 3] = (Math.random() - .5) * 10; dp[i * 3 + 1] = Math.random() * 4.5; dp[i * 3 + 2] = -4 + Math.random() * 7; ph[i] = Math.random() * 6.28; sp[i] = .04 + Math.random() * .1; }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1)); dg.setAttribute('aSpeed', new THREE.BufferAttribute(sp, 1));
  const dustU = { uTime: { value: 0 }, uPix: { value: 1 }, uOpacity: { value: .8 } };
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({
    uniforms: dustU, transparent: true, depthWrite: false,
    vertexShader: `uniform float uTime,uPix;attribute float aPhase,aSpeed;varying float vA;
      void main(){vec3 p=position;p.y=mod(p.y+uTime*aSpeed,4.5);p.x+=sin(uTime*.25+aPhase)*.18;p.z+=cos(uTime*.2+aPhase*1.3)*.12;
      vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;gl_PointSize=(6.+4.*fract(aPhase*7.13))*uPix*(3.5/-mv.z);
      vA=(.35+.65*pow(.5+.5*sin(uTime*1.6+aPhase*3.),2.))*smoothstep(0.,.5,p.y)*smoothstep(4.5,3.4,p.y);}`,
    fragmentShader: `uniform float uOpacity;varying float vA;void main(){float d=length(gl_PointCoord-.5);float a=smoothstep(.5,.0,d);a=a*a;
      gl_FragColor=vec4(mix(vec3(.85,.63,.3),vec3(1.,.93,.75),a),a*vA*uOpacity);}`,
  }));
  scene.add(dust);

  // petals for the finale
  const PN = 110, shp = new THREE.Shape();
  shp.moveTo(0, -.017); shp.bezierCurveTo(.02, -.01, .016, .014, 0, .019); shp.bezierCurveTo(-.016, .014, -.02, -.01, 0, -.017);
  const pg = new THREE.ShapeGeometry(shp, 10), pa = pg.attributes.position;
  for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i); pa.setZ(i, -.012 * Math.pow(x / .018, 2) + .005 * (y / .019)); }
  pg.computeVertexNormals();
  const petals = new THREE.InstancedMesh(pg, new THREE.MeshPhysicalMaterial({ roughness: .55, sheen: .6, sheenColor: '#ffffff', side: THREE.DoubleSide, transparent: true, opacity: .95 }), PN);
  const pd = [], pcol = ['#f2cfc4', '#f8ede3', '#e9b3a3', '#f5ddd0'].map(c => new THREE.Color(c));
  for (let i = 0; i < PN; i++) { pd.push({ x: (Math.random() - .5) * 4.5, z: (Math.random() - .5) * 3.5, o: Math.random(), sp: .7 + Math.random() * .6, rx: Math.random() * 6, ry: Math.random() * 6, w: .4 + Math.random() * .8, sc: .8 + Math.random() * .6 }); petals.setColorAt(i, pcol[i % 4]); }
  petals.frustumCulled = false; scene.add(petals);
  const dm = new THREE.Object3D();

  /* ---------- choreography ---------- */
  const D = .21, theta0 = -Math.PI / 2, TURNS = 2;
  const cpl = { C: V(), th: 0 };
  const toWorld = (x, y, z, out = V()) => {
    const c = Math.cos(cpl.th), s = Math.sin(cpl.th);
    return out.set(cpl.C.x + x * c + z * s, y, cpl.C.z - x * s + z * c);
  };
  const dirWorld = (fig, x, y, z) => V(x, y, z).applyQuaternion(fig.root.quaternion).normalize();
  const upperPt = (fig, x, y, z) => fig.ui.localToWorld(V(x, y, z));
  const rootPt = (fig, x, y, z) => fig.root.localToWorld(V(x, y, z));
  const mixV = (a, b, t) => a.clone().lerp(b, t);

  let lastBrideYaw = 0, spinVel = 0, flareSpring = 0, flareVel = 0;

  function pose(s, t, dt) {
    const walk = seg(s, 0, .22), meet1 = seg(s, .22, .27), meet2 = seg(s, .27, .33),
      waltz = seg(s, .33, .76), twirl = seg(s, .76, .87), fin = seg(s, .87, 1);

    // couple frame
    const we = ease(waltz);
    cpl.th = theta0 - TURNS * Math.PI * 2 * we - .5 * ease(twirl) - .15 * easeOut(fin);
    cpl.C.set(.38 * Math.sin(Math.PI * 2 * we), 0, .22 * (1 - Math.cos(Math.PI * 2 * we)));

    // --- walk in ---
    const we1 = easeOut(walk), walkAmp = clamp((1 - walk) * 3.5, 0, 1) * (walk > 0 ? 1 : 0) + (walk === 0 ? 0 : 0);
    const dist = 3.7 * we1, phase = dist / .62 * Math.PI;
    const bx = lerp(-4.3, -.62, we1), gx = -bx;
    const turnIn = sm(meet1);
    // positions during walk/meet
    const bWalk = V(bx, 0, 0), gWalk = V(gx, 0, 0);
    const bHold = toWorld(0, 0, D), gHold = toWorld(0, 0, -D);
    const stepIn = ease(meet2);
    bride.root.position.copy(mixV(bWalk, bHold, stepIn));
    groom.root.position.copy(mixV(gWalk, gHold, stepIn));
    const bYawWalk = lerp(Math.PI / 2 - .3, Math.PI / 2, turnIn), gYawWalk = lerp(-Math.PI / 2 + .3, -Math.PI / 2, turnIn);
    const holdish = s >= .27;
    let bYaw = holdish ? lerp(bYawWalk, cpl.th + Math.PI, stepIn) : bYawWalk;
    let gYaw = holdish ? lerp(gYawWalk, cpl.th, stepIn) : gYawWalk;

    // waltz rise & fall
    const bars = we * TURNS * 2, rise = waltz > 0 && waltz < 1 ? -.02 * Math.cos(Math.PI * 2 * bars) - .006 : 0;
    const stepPh = bars * Math.PI * 3;

    // twirl
    const tb = sm(seg(twirl, 0, .2)) * (1 - sm(seg(twirl, .8, 1)));
    const spin = Math.PI * 4 * ease(seg(twirl, .1, .9));
    bYaw += spin;
    if (twirl > 0) bride.root.position.copy(toWorld(0, 0, lerp(D, .36, tb)));
    if (twirl > 0) groom.root.position.copy(toWorld(0, 0, -D));

    // dip
    const dip = sm(seg(fin, 0, .5));
    if (fin > 0) { bride.root.position.copy(toWorld(.02 * dip, 0, D + .02 * dip)); groom.root.position.copy(toWorld(0, 0, -D + .04 * dip)); }

    bride.root.rotation.y = bYaw; groom.root.rotation.y = gYaw;
    bride.spin = bYaw;

    // bob / walking motion
    const gait = walkAmp * (1 - turnIn);
    const walkBob = -.016 * gait * Math.cos(2 * phase);
    const bow = bell(meet1);
    bride.root.position.y = walkBob + rise - .07 * bow - .1 * dip;
    groom.root.position.y = walkBob + rise - .02 * dip;

    // upper body
    const inHold = sm(meet2) * (1 - tb);
    groom.pitch = .42 * bow - .06 * inHold + .3 * dip + .02 * gait;
    groom.roll = .03 * Math.sin(phase) * gait; groom.twist = -.08 * Math.sin(phase) * gait;
    bride.pitch = .14 * bow - .12 * inHold * (1 - dip) - .58 * dip;
    bride.roll = .025 * Math.sin(phase) * gait - .05 * inHold; bride.twist = .07 * Math.sin(phase) * gait;
    groom.hPitch = .25 * bow + .28 * dip + .05 * gait; groom.hYaw = lerp(.25 * (1 - turnIn) * (walk < 1 ? 1 : 0), .32, inHold) - .3 * dip;
    bride.hPitch = .3 * bow - .08 * inHold + .22 * dip; bride.hYaw = lerp(-.25 * (1 - turnIn), .5, inHold) * (1 - dip) + .5 * dip + .25 * tb;
    bride.hRoll = -.12 * inHold + .12 * dip; groom.hRoll = .04 * inHold;

    // idle life
    bride.hYaw += .04 * Math.sin(t * .7); groom.hYaw += .03 * Math.sin(t * .6 + 1);

    // dress & hair dynamics
    const dy = bYaw - lastBrideYaw; spinVel = Math.abs(dy) > .7 ? 0 : lerp(spinVel, dy / Math.max(dt, 1e-3), 1 - Math.exp(-dt * 10));
    lastBrideYaw = bYaw;
    const target = clamp(Math.abs(spinVel) * .09, 0, 1);
    flareVel += ((target - flareSpring) * 40 - flareVel * 7) * dt; flareSpring = clamp(flareSpring + flareVel * dt, 0, 1.1);
    const posedFlare = .55 * Math.pow(bell(seg(twirl, .08, .92)), .8) + .1 * Math.abs(Math.sin(stepPh / 3)) * (waltz > 0 && waltz < 1 ? 1 : 0);
    bride.flare = Math.max(posedFlare, flareSpring);
    bride.hairFlare = .3 * bride.flare;
    bride.swayX = .02 * Math.sin(phase) * gait;
    bride.swayZ = -.03 * gait + .03 * Math.sin(phase * 2) * gait + .04 * dip;
    bride.hairSwayX = .02 * Math.sin(t * .8) ; bride.hairSwayZ = -.02 * gait - .07 * dip;

    // apply transforms
    bride.apply(t); groom.apply(t);

    // ---- hands ----
    const swing = Math.sin(phase) * .16 * gait;
    // walking / standing
    const gRest = [rootPt(groom, .23, .8, -swing), rootPt(groom, -.23, .8, swing)];
    const bRest = [rootPt(bride, .19, .79, swing), rootPt(bride, -.19, .79, -swing)];
    // bow / curtsy: his right hand to chest, her hands lift the skirt
    const gBow = [rootPt(groom, .23, .8, 0), upperPt(groom, -.03, 1.24, .17)];
    const bBow = [rootPt(bride, .26, .62, .08), rootPt(bride, -.26, .62, .08)];
    // closed hold
    const joined = toWorld(.45, 1.42, 0);
    const gHoldH = [joined, upperPt(bride, .1, 1.19, -.11)];
    const bHoldH = [upperPt(groom, -.215, 1.445, .075), joined.clone()];
    // bride: index 0 = her left (+x local), 1 = her right
    // twirl: joined hands above her head
    const over = toWorld(.04, 1.86, lerp(D, .36, tb) - .02);
    const gTw = [over, upperPt(groom, -.4, 1.06, .1)];
    const bTw = [upperPt(bride, .46, 1.26, .04), over.clone()];
    // dip
    const jDip = toWorld(.52, 1.25, .12);
    const gDip = [jDip, upperPt(bride, .1, 1.17, -.11)];
    const bDip = [upperPt(bride, .44, 1.42, -.12), jDip.clone()];

    for (let i = 0; i < 2; i++) {
      let g = mixV(gRest[i], gBow[i], bow * (meet2 > 0 ? 1 - sm(meet2) : 1));
      let b = mixV(bRest[i], bBow[i], bow);
      if (meet2 > 0) {
        const k = sm(seg(meet2, .15, 1));
        g = mixV(g, gHoldH[i], k); b = mixV(b, bHoldH[i], k);
        const lift = bell(k) * .12; g.y += lift; b.y += lift;
      }
      if (twirl > 0) { g = mixV(g, gTw[i], tb); b = mixV(b, bTw[i], tb); }
      if (fin > 0) { g = mixV(g, gDip[i], dip); b = mixV(b, bDip[i], dip); }
      groom.handT[i].copy(g); bride.handT[i].copy(b);
    }
    const hp = inHold + tb + dip > .01 ? 1 : 0;
    groom.pole[0].copy(dirWorld(groom, lerp(.5, .6, hp), -1, lerp(-.8, -.2, hp)));
    groom.pole[1].copy(dirWorld(groom, lerp(-.5, -1, hp), lerp(-1, -.3, hp), lerp(-.8, 0, hp)));
    bride.pole[0].copy(dirWorld(bride, lerp(.5, .7, hp), -1, lerp(-.8, -.3, hp)));
    bride.pole[1].copy(dirWorld(bride, -.6, -1, lerp(-.8, -.2, hp)));

    // ---- groom feet ----
    const st = (sx, i) => {
      const hipX = sx * .1;
      if (s < .27 || (s < .33 && stepIn < .02)) { // walking
        const ph = phase + (i ? Math.PI : 0);
        return rootPt(groom, hipX, .075 + Math.max(0, Math.cos(ph)) * .07 * gait, .2 * Math.sin(ph) * gait);
      }
      const p = stepPh + (i ? Math.PI : 0), amp = (waltz > 0 && waltz < 1 ? 1 : 0) + bell(meet2) * .6;
      const fz = .04 * sx + .14 * Math.sin(p) * amp * .7 + .06 * dip * (i ? -1 : 1), fx = hipX * 1.25 + .04 * Math.cos(p) * amp;
      return rootPt(groom, fx, .075 + Math.max(0, Math.sin(p)) * .045 * amp, fz);
    };
    groom.footT[0].copy(st(1, 0)); groom.footT[1].copy(st(-1, 1));
    bride.limbs(); groom.limbs();

    return { walk, twirl, fin, waltz, meet1 };
  }

  /* ---------- camera ----------
     Orbits with the couple: az = couple angle + alpha. alpha = +90deg is the joined-hands side,
     270deg the side where his arm wraps her back (both faces visible). */
  const camDist = profile([[0, 8.8], [.18, 6.3], [.28, 5.3], [.34, 5.0], [.55, 4.9], [.76, 4.6], [.84, 4.3], [.92, 3.95], [1, 3.75]]);
  const camH = profile([[0, 1.5], [.2, 1.45], [.3, 1.55], [.45, 2.2], [.55, 2.45], [.66, 2.1], [.76, 1.85], [.86, 1.6], [1, 1.55]]);
  const camLook = profile([[0, .9], [.2, .9], [.3, .95], [.55, .9], [.76, .98], [.86, 1.0], [1, .9]]);
  const _l = V();
  function camAt(s, t) {
    const we = ease(seg(s, .33, .76));
    const alpha = Math.PI / 2 + Math.PI * (we - .6 * Math.sin(2 * Math.PI * we) / (2 * Math.PI)) - .6 * smr(.86, 1, s) + .03 * Math.sin(t * .35);
    const az = cpl.th + alpha;
    const asp = camera.aspect, m = asp < 1.25 ? Math.pow(1.25 / asp, .6) : 1;
    const dist = camDist(s) * m;
    _l.set(cpl.C.x, camLook(s), cpl.C.z);
    camera.position.set(_l.x + Math.sin(az) * dist, camH(s) + .02 * Math.sin(t * .5), _l.z + Math.cos(az) * dist);
    camera.lookAt(_l);
  }

  /* ---------- captions ---------- */
  const cap = document.getElementById('dance-cap'), bgw = document.getElementById('dance-bgw');
  const captions = ['Save us a dance…', 'Shall we?', 'Our first dance', 'Together, always.', 'See you on the dance floor ♥'];
  let lastCap = -1;
  function setCaption(i) { if (!cap || i === lastCap) return; lastCap = i; cap.style.opacity = 0; setTimeout(() => { cap.textContent = captions[i]; cap.style.opacity = 1; }, 300); }

  /* ---------- loop ---------- */
  let sTarget = 0, sCur = 0, visible = true, last = performance.now(), t0 = last, forced = null;
  const readScroll = () => {
    const rect = sceneEl.getBoundingClientRect(), total = sceneEl.offsetHeight - innerHeight;
    sTarget = clamp(-rect.top / total, 0, 1);
  };
  addEventListener('scroll', readScroll, { passive: true });
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    dustU.uPix.value = renderer.getPixelRatio() * h / 900;
  }
  addEventListener('resize', resize);
  let running = false;
  const kick = () => { if (!running && visible) { running = true; last = performance.now(); requestAnimationFrame(loop); } };
  new IntersectionObserver(e => { visible = e[0].isIntersecting; kick(); }, { rootMargin: '100px' }).observe(sceneEl);
  // test hook: window.__dance(s) renders a fixed scroll position
  window.__dance = s => { forced = s; sCur = sTarget = s; };
  window.__dbg = () => { const f = o => { const v = V(0, 0, 1).applyQuaternion(o.root.quaternion); return { p: o.root.position.toArray().map(x => +x.toFixed(2)), fwd: v.toArray().map(x => +x.toFixed(2)) }; }; return { th: cpl.th, cam: camera.position.toArray().map(x => +x.toFixed(2)), bride: f(bride), groom: f(groom) }; };

  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000;
    if (forced !== null) sCur = forced; else sCur += (sTarget - sCur) * (1 - Math.exp(-dt * 5.5));
    const st = pose(sCur, t, dt);
    camAt(sCur, t);
    dustU.uTime.value = t;
    const pi = smr(.86, .95, sCur);
    petals.visible = pi > .001;
    if (petals.visible) {
      for (let i = 0; i < PN; i++) {
        const q = pd[i], y = 3.2 - ((q.o + t * q.sp * .09) % 1) * 3.3;
        dm.position.set(q.x + Math.sin(t * q.w + q.o * 9) * .25, y, q.z + Math.cos(t * q.w * .8 + q.o * 5) * .2);
        dm.rotation.set(q.rx + t * q.w, q.ry + t * .7 * q.w, t * .5);
        dm.scale.setScalar(pi * q.sc * (y > .02 ? 1 : 0)); dm.updateMatrix(); petals.setMatrixAt(i, dm.matrix);
      }
      petals.instanceMatrix.needsUpdate = true;
    }
    if (bgw) bgw.style.opacity = (.14 * (1 - smr(.7, .9, sCur))).toFixed(3);
    setCaption(sCur < .2 ? 0 : sCur < .31 ? 1 : sCur < .75 ? 2 : sCur < .88 ? 3 : 4);
    renderer.render(scene, camera);
  }
  function loop(now) { if (!visible) { running = false; return; } frame(now); requestAnimationFrame(loop); }
  resize(); readScroll(); sCur = sTarget;
  // settle the spring + matrices once
  for (let i = 0; i < 3; i++) frame(performance.now());
  kick();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
