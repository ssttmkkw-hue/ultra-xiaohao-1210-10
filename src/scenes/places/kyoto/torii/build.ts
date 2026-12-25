import * as THREE from 'three';

/**
 * Tiny geometry accumulator: merges primitives into one BufferGeometry with per-vertex
 * colour (`color`, linear rgb) and a material vector (`aMat`), so a whole family of props is a
 * single draw call.
 *
 * aMat = (kind, moss, emissive, gloss)
 *   kind 0 stone · 1 wood · 2 cloth / matte paint · 3 lantern window (emissive) · 4 figure
 */
export class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  mat: number[] = [];
  idx: number[] = [];
  private m = new THREE.Matrix4();
  private nm = new THREE.Matrix3();
  private v = new THREE.Vector3();
  /** current transform applied to everything added (compose with `at`) */
  readonly base = new THREE.Matrix4();

  get vertexCount() {
    return this.pos.length / 3;
  }

  /** add a geometry transformed by `matrix` (the geometry is disposed) */
  add(geo: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, color: THREE.Color | number[], mat: number[] = [0, 0, 0, 0]) {
    const m = this.m.copy(this.base);
    if (matrix) m.multiply(matrix);
    this.nm.getNormalMatrix(m);
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const off = this.vertexCount;
    const c = Array.isArray(color) ? color : [color.r, color.g, color.b];
    for (let i = 0; i < p.count; i++) {
      this.v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(n, i).applyMatrix3(this.nm).normalize();
      this.nor.push(this.v.x, this.v.y, this.v.z);
      this.col.push(c[0], c[1], c[2]);
      this.mat.push(mat[0], mat[1], mat[2], mat[3]);
    }
    const ix = geo.getIndex();
    // mirrored transforms flip the winding
    const flip = m.determinant() < 0;
    if (ix) {
      for (let i = 0; i < ix.count; i += 3) {
        const a = ix.getX(i), b = ix.getX(i + 1), c2 = ix.getX(i + 2);
        if (flip) this.idx.push(off + a, off + c2, off + b);
        else this.idx.push(off + a, off + b, off + c2);
      }
    } else {
      for (let i = 0; i < p.count; i += 3) {
        if (flip) this.idx.push(off + i, off + i + 2, off + i + 1);
        else this.idx.push(off + i, off + i + 1, off + i + 2);
      }
    }
    geo.dispose();
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.Color | number[], mat?: number[], rotY = 0, rotX = 0, rotZ = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ')), new THREE.Vector3(1, 1, 1));
    return this.add(new THREE.BoxGeometry(w, h, d), m, color, mat);
  }

  cyl(rTop: number, rBot: number, h: number, x: number, y: number, z: number, color: THREE.Color | number[], mat?: number[], seg = 10, open = false) {
    const m = new THREE.Matrix4().makeTranslation(x, y + h / 2, z);
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open), m, color, mat);
  }

  /** tapered limb between two points (cylinder + sphere caps) */
  limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, color: THREE.Color | number[], mat?: number[], seg = 8) {
    const d = b.clone().sub(a);
    const len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    const mid = a.clone().add(b).multiplyScalar(0.5);
    this.add(new THREE.CylinderGeometry(rb, ra, len, seg, 1, true), new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)), color, mat);
    this.add(new THREE.SphereGeometry(ra, seg, 6), new THREE.Matrix4().makeTranslation(a.x, a.y, a.z), color, mat);
    this.add(new THREE.SphereGeometry(rb, seg, 6), new THREE.Matrix4().makeTranslation(b.x, b.y, b.z), color, mat);
    return this;
  }

  /** ellipsoid */
  blob(rx: number, ry: number, rz: number, x: number, y: number, z: number, color: THREE.Color | number[], mat?: number[], rot?: THREE.Euler, seg = 12) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(rot ?? new THREE.Euler()), new THREE.Vector3(rx, ry, rz));
    return this.add(new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.7))), m, color, mat);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export const mtx = (x: number, y: number, z: number, ry = 0, s = 1, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
