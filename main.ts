// Rubik's Cube solver — entry for make.fun's rubiks-cube-solver-01-run-20261206.
//
// One program answers a set of 10 scrambled cubes, writing a move string for
// each to /output/<id>/solution.txt. The solver is Herbert Kociemba's
// two-phase algorithm, implemented here from the algorithm's published
// description: a cubie model, orientation/permutation coordinates, move and
// pruning tables built at start-up, and a depth-first iterative-deepening
// search with a fixed node budget. The search runs on three orientations of
// the cube (U/D, R/L, F/B on top) and, when the forward search stalls above
// the early-exit length, on the inverse cube too, keeping the shorter of the
// two. Move count is the half-turn metric (U, U2 and U' each count one).
//
// No dependencies, no network, no wall clock: the search stops on node counts
// only, so two runs on the same set write identical bytes.
//
// Usage: node main.ts   (reads /input/<id>/cube.txt, writes /output/<id>/solution.txt)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories, as in the kit's starter.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces in Kociemba order. A move id is 3 * face + twist, twist 0 a clockwise
// quarter turn as seen looking at the face, 1 a half turn, 2 counter-clockwise.
const FACES = 'URFDLB';
const FACE_OF = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const MOVE_NAMES = [];
for (const f of FACES) for (const s of ['', '2', "'"]) MOVE_NAMES.push(f + s);

// Corner slots: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edge slots: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Where each cubie shows on the net: "U9 R1 F3" means the URF corner's three
// stickers sit at facelet 9 of U, facelet 1 of R and facelet 3 of F. Facelet
// numbers are 1..9, read row by row as the face is seen from outside, U on
// top for the side faces, F at the bottom of U and at the top of D.
const CORNER_SPOTS = ['U9 R1 F3', 'U7 F1 L3', 'U1 L1 B3', 'U3 B1 R3',
                      'D3 F9 R7', 'D1 L9 F7', 'D7 B9 L7', 'D9 R9 B7'];
const EDGE_SPOTS = ['U6 R2', 'U8 F2', 'U4 L2', 'U2 B2',
                    'D6 R8', 'D2 F8', 'D4 L8', 'D8 B8',
                    'F6 R4', 'F4 L6', 'B6 L4', 'B4 R6'];
const spotIndex = (spot) => 9 * FACE_OF[spot[0]] + (Number(spot[1]) - 1);
const CORNER_FACELETS = CORNER_SPOTS.map((s) => s.split(' ').map(spotIndex));
const EDGE_FACELETS = EDGE_SPOTS.map((s) => s.split(' ').map(spotIndex));

// The six clockwise quarter turns, as cubie maps. For a turn, cp[to] is the
// corner that moves into slot `to`, co[to] the twist it gains there; ep/eo
// the same for edges. A quarter turn cycles four corners and four edges,
// twisting two corners by +1 and two by +2, and for F/B turns flipping four edges.
const TURNS = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube state: which cubie sits in each slot, and its orientation there.
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  // Compose this cube with a quarter turn (or any cubie map) on the right.
  multiply(t) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = t.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + t.co[to]) % 3;
    }
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = t.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + t.eo[to]) % 2;
    }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  // Apply one move (id = 3 * face + twist).
  turn(m) {
    const t = TURNS[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.multiply(t);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  solved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  // The inverse state: a move list solves this cube exactly when its inverse
  // solves the inverse cube.
  inverse() {
    const c = new Cube();
    for (let i = 0; i < 8; i++) {
      c.cp[this.cp[i]] = i;
      c.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      c.ep[this.ep[i]] = i;
      c.eo[this.ep[i]] = this.eo[i];
    }
    return c;
  }
  static invertMoves(moves) {
    // Reverse the order, and swap each quarter turn with its opposite.
    return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
  }
  // The 54-letter facelet string, faces U R F D L B, row by row.
  facelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++)
        out[CORNER_FACELETS[i][(n + this.co[i]) % 3]] = CORNER_NAMES[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++)
        out[EDGE_FACELETS[i][(n + this.eo[i]) % 2]] = EDGE_NAMES[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    s = String(s).trim();
    if (!/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const cube = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      // A corner's orientation is fixed by its U/D sticker.
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELETS[i][ori]] !== 'U' && s[CORNER_FACELETS[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const c1 = s[CORNER_FACELETS[i][(ori + 1) % 3]];
      const c2 = s[CORNER_FACELETS[i][(ori + 2) % 3]];
      const j = CORNER_NAMES.findIndex((cc) => cc[0] === s[CORNER_FACELETS[i][ori]] && cc[1] === c1 && cc[2] === c2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      cube.cp[i] = j;
      cube.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELETS[i][0]];
      const b = s[EDGE_FACELETS[i][1]];
      let j = EDGE_NAMES.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_NAMES.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      cube.ep[i] = j;
      cube.eo[i] = o;
    }
    if (cube.facelets() !== s) return null;
    return cube;
  }
}

// ------------------------------------------------------- whole-cube rotations
// A facelet is a sticker at a 3D point, facing along its face's normal.
// Rotating the whole cube moves the point and the normal together; the two
// rotations below put R/L and F/B on top, giving the search three views of
// the same cube (a short solution in any view is a short solution).
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
// Sticker position for face f, row r, column c (0-based, as seen from outside).
function stickerPoint(f, r, c) {
  switch (f) {
    case 0: return [c - 1, 1, r - 1];   // U
    case 1: return [1, 1 - r, 1 - c];   // R
    case 2: return [c - 1, 1 - r, 1];  // F
    case 3: return [c - 1, -1, 1 - r]; // D
    case 4: return [-1, 1 - r, c - 1]; // L
    case 5: return [1 - c, 1 - r, -1]; // B
  }
}
function pointRowCol(f, x, y, z) {
  switch (f) {
    case 0: return [z + 1, x + 1];
    case 1: return [1 - y, 1 - z];
    case 2: return [1 - y, x + 1];
    case 3: return [1 - z, x + 1];
    case 4: return [1 - y, z + 1];
    case 5: return [1 - y, 1 - x];
  }
}
function normalFace(nx, ny, nz) {
  for (let f = 0; f < 6; f++)
    if (FACE_NORMAL[f][0] === nx && FACE_NORMAL[f][1] === ny && FACE_NORMAL[f][2] === nz) return f;
  throw new Error('bad normal');
}
// rot[i] = index of the facelet the sticker at index i moves to.
function rotationPerm(fn) {
  const rot = new Array(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const [x, y, z] = stickerPoint(f, r, c);
    const [nx, ny, nz] = fn([x, y, z]);
    const nf = normalFace(...fn(FACE_NORMAL[f]));
    const [nr, nc] = pointRowCol(nf, nx, ny, nz);
    rot[9 * f + 3 * r + c] = 9 * nf + 3 * nr + nc;
  }
  return rot;
}
// z: quarter turn clockwise seen from F — U goes to R, R to D, D to L, L to U.
// x: quarter turn clockwise seen from R — U goes to B, B to D, D to F, F to U.
const ROT_Z = rotationPerm(([x, y, z]) => [y, -x, z]);
const ROT_X = rotationPerm(([x, y, z]) => [x, z, -y]);

// One search orientation: how facelets move, how face letters are renamed
// (relab), and how a move in this frame maps back to the original cube.
// The face a face rotates to is where its centre sticker (index 9*f+4) lands.
function makeAxis(rot) {
  if (!rot) return { rot: null, relab: [0, 1, 2, 3, 4, 5], back: [0, 1, 2, 3, 4, 5] };
  const to = [0, 1, 2, 3, 4, 5].map((f) => (rot[9 * f + 4] / 9) | 0);
  const back = [0, 0, 0, 0, 0, 0];
  for (let f = 0; f < 6; f++) back[to[f]] = f;
  return { rot, relab: to, back };
}
const AXES = [makeAxis(null), makeAxis(ROT_Z), makeAxis(ROT_X)];

function toAxis(facelets, axis) {
  if (!axis.rot) return facelets;
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[axis.rot[i]] = FACES[axis.relab[FACE_OF[facelets[i]]]];
  return out.join('');
}
function fromAxisMoves(moves, axis) {
  return moves.map((m) => axis.back[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------- coordinates
// A coordinate names a piece of the cube's state as one integer, so the
// search can look it up in tables instead of moving cubies around.
//
// Orientation coordinates: twist is the base-3 number of the first seven
// corner twists (the eighth follows from the twist sum), flip the base-2
// number of the first eleven edge flips.
//
// Permutation coordinates: for a subset of cubies (say the six U/D edges),
// the coordinate is rank * (subset size)! + lehmer, where rank is the
// combinatorial rank of the set of slots they occupy and lehmer is the
// factorial (Lehmer) code of their order in those slots. The rank uses the
// combinadic: scanning slots in order, the k-th subset cubie found (k
// starting at 0) at slot j adds C(j, k+1). Scanning from the top or the
// bottom gives two variants; FRtoBR uses the bottom-up one, so that when
// the middle-slice edges sit in their own slice its rank is 0 and the
// coordinate is just their order (0..23) — what phase 2 needs.
function choose(n, k) {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
const fact = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };

// Lehmer code of a permutation of 0..n-1: sum over positions of (smaller
// elements still unused to the right) * factorials. Inverse: rebuild from
// factoradic digits.
function lehmerCode(seq) {
  const n = seq.length;
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (seq[j] < seq[i]) smaller++;
    code = code * (n - i) + smaller;
  }
  return code;
}
function lehmerDecode(code, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const seq = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const d = (code / f) | 0;
    code -= d * f;
    seq[i] = avail.splice(d, 1)[0];
  }
  return seq;
}

// A subset-permutation coordinate over cp (corners) or ep (edges).
// lo..hi are the cubie numbers in the subset; fromEnd scans slots top-down
// when false, bottom-up when true. size = C(slots, subset) * subset!.
function subsetCoord(corners, lo, hi, fromEnd) {
  const n = hi - lo + 1; // subset size
  const top = corners ? 7 : 11; // highest slot index
  const size = choose(top + 1, n) * fact(n);
  const permOf = (cube) => (corners ? cube.cp : cube.ep);
  return {
    size,
    // Write the coordinate's state into a cube (other slots get -1, a marker
    // the get below ignores; orientations are left alone).
    set(cube, index) {
      const perm = permOf(cube);
      const b = index % fact(n);
      let a = (index / fact(n)) | 0;
      const order = lehmerDecode(b, n);
      for (let i = 0; i <= top; i++) perm[i] = -1;
      // Decode the combinadic rank: values v_1 < ... < v_n with
      // rank = C(v_1, 1) + ... + C(v_n, n); take the largest first.
      const v = [];
      let rem = a;
      for (let i = n; i >= 1; i--) {
        let s = i - 1;
        while (s < top && choose(s + 1, i) <= rem) s++;
        v.unshift(s);
        rem -= choose(s, i);
      }
      // v[k] is the k-th value in the decoded space; in slot order the
      // k-th cubie is order[k]. Bottom-up scans measure from the top, so
      // the k-th cubie in slot order sits at top - v[n-1-k].
      for (let k = 0; k < n; k++) {
        const slot = fromEnd ? top - v[n - 1 - k] : v[k];
        perm[slot] = lo + order[k];
      }
      return cube;
    },
    get(cube) {
      const perm = permOf(cube);
      const seq = [];
      let a = 0, x = 0;
      if (fromEnd) {
        for (let j = top; j >= 0; j--) {
          if (perm[j] >= lo && perm[j] <= hi) {
            a += choose(top - j, x + 1);
            seq.unshift(perm[j]);
            x++;
          }
        }
      } else {
        for (let j = 0; j <= top; j++) {
          if (perm[j] >= lo && perm[j] <= hi) {
            a += choose(j, x + 1);
            seq.push(perm[j]);
            x++;
          }
        }
      }
      return a * fact(n) + lehmerCode(seq.map((v) => v - lo));
    },
  };
}

const COORD = {
  // Corner twist: base-3 digits of co[0..6]; co[7] is forced by the sum.
  twist: {
    size: 2187,
    set(cube, v) {
      let sum = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; sum += o; }
      cube.co[7] = (3 - (sum % 3)) % 3;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  // Edge flip: base-2 digits of eo[0..10]; eo[11] is forced by the parity.
  flip: {
    size: 2048,
    set(cube, v) {
      let sum = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; sum += o; }
      cube.eo[11] = (2 - (sum % 2)) % 2;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: subsetCoord(true, 0, 5),
  URtoUL: subsetCoord(false, 0, 2),
  UBtoDF: subsetCoord(false, 3, 5),
  URtoDF: subsetCoord(false, 0, 5),
  FRtoBR: subsetCoord(false, 8, 11, true),
};
const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880;
const N_SLICE1 = 495, N_SLICE2 = 24; // slice = FRtoBR / 24; in phase 2 FRtoBR < 24
const N_URFtoDLF = 20160, N_URtoDF = 20160;
// Phase-2 moves only: quarter turns of U and D, half turns of the rest.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Corner parity of a cube: inversions of cp, mod 2. A quarter turn flips it,
// a half turn leaves it.
function cornerParity(cube) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
// Move table for one coordinate: table[i * 18 + m] is the coordinate after
// move m from a cube whose coordinate is i. Built by setting each value,
// turning the cube, and reading the coordinate back.
function moveTable(coordName, size) {
  const coord = COORD[coordName];
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        cube.multiply(TURNS[f]);
        table[i * 18 + f * 3 + k] = coord.get(cube);
      }
      cube.multiply(TURNS[f]);
    }
  }
  return table;
}

// Pruning table by breadth-first search from the solved coordinate: table[i]
// is the least moves to reach 0 from i (255 = unreached, never happens here).
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = [0];
  let depth = 0;
  while (frontier.length) {
    const following = [];
    for (const i of frontier) {
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; following.push(j); }
      }
    }
    frontier = following;
    depth++;
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, m) => m);

function buildTables() {
  const T = {};
  T.twist = moveTable('twist', N_TWIST);
  T.flip = moveTable('flip', N_FLIP);
  T.FRtoBR = moveTable('FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable('URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable('URtoDF', N_URtoDF);
  T.URtoUL = moveTable('URtoUL', 1320);
  T.UBtoDF = moveTable('UBtoDF', 1320);
  // Merge the two 3-edge coordinates into the 6-edge one: in phase 2 the
  // U/D edges UR,UF,UL sit in slots 0..7 (so URtoUL < 336) and so do
  // UB,DR,DF, and the two triples never overlap; -1 marks an overlap.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  // Phase-1 pruning: how far (twist, slice) and (flip, slice) are from the
  // phase-1 goal, where slice is which slots the middle-slice edges occupy.
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, ALL18, (i, m) => {
    const slice = i % N_SLICE1, twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, ALL18, (i, m) => {
    const slice = i % N_SLICE1, flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  // Phase-2 pruning: (corner permutation, middle-slice order, parity) and
  // (U/D edge permutation, middle-slice order, parity). In phase 2 the
  // middle-slice edges stay in their slice, so FRtoBR is just their order
  // (0..23), and a quarter turn flips the corner parity.
  const parityAfter = (p, m) => (m % 3 === 1 ? p : 1 - p);
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2, s = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[s * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2, s = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[s * 18 + m]) * 2 + parityAfter(parity, m);
  });
  return T;
}

// ---------------------------------------------------------------- the search
// Moves allowed after a move of face `last` (6 = any): never the same face
// twice in a row, and opposite faces only in the order U D, R L, F B —
// U then D is the same pair as D then U, so one order suffices.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && !(last >= 3 && face === last - 3)))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  }
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && !((last >= 3) && ((m / 3) | 0) === last - 3)))));
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/**
 * Two-phase search of one cube. Phase 1 drives the cube into the subgroup H
 * (all edges and corners oriented, middle-slice edges in their slice);
 * phase 2 solves inside H, where only U/D quarter turns and half turns are
 * needed. Iterative deepening on the phase-1 depth; within a phase-1 depth
 * the shortest phase-2 finish is tried first. `nodes` is a hard budget on
 * search nodes — the only stopping rule, so the result is deterministic.
 * Returns the best move list found (at most maxLength), or null.
 */
function twoPhase(T, cube, { nodes: budget, maxLength = 22 } = {}) {
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > budget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m],
        T.FRtoBR[frtobr * 18 + m], m % 3 === 1 ? parity : 1 - parity, (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = m % 3 === 1 ? parity : 1 - parity;
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > budget) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 prefix ending in a phase-2 move is redundant: the same
      // solution is found with that move counted in phase 2 instead.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    // The parent already checked this node can still reach the goal in time.
    // A child that cannot is counted as a node here, exactly as the call
    // below would have counted it, but without the call itself.
    const next = NEXT1[last];
    const baseF = flip * 18, baseT = twist * 18, baseS = slice * 24 * 18;
    const limit = togo - 1;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nf = T.flip[baseF + m];
      const nt = T.twist[baseT + m];
      const ns = (T.FRtoBR[baseS + m] / 24) | 0;
      const a = T.sliceFlip[N_SLICE1 * nf + ns];
      const b = T.sliceTwist[N_SLICE1 * nt + ns];
      if ((a > b ? a : b) > limit) {
        if (++spent > budget) { stop = true; return; }
        continue;
      }
      path[depth] = m;
      phase1(depth + 1, togo - 1, nf, nt, ns, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) if (dist1(flip0, twist0, slice0) <= d1) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, budget) };
}

// Search one facelet string on all three axes, splitting the node budget
// evenly. Stops as soon as a solution of earlyExitLen or fewer is found.
function solveMultiAxis(facelets, T, { nodesPerCube, earlyExitLen, maxLength = 22 }) {
  let best = null;
  let bestLen = maxLength + 1;
  let totalNodes = 0;
  const perAxis = Math.ceil(nodesPerCube / AXES.length);
  for (const axis of AXES) {
    if (bestLen <= earlyExitLen) break;
    const cube = Cube.fromFacelets(toAxis(facelets, axis));
    if (!cube) return { moves: null, nodes: totalNodes };
    const r = twoPhase(T, cube, { nodes: perAxis, maxLength: bestLen - 1 });
    totalNodes += r.nodes;
    if (r.moves && r.moves.length < bestLen) {
      best = fromAxisMoves(r.moves, axis);
      bestLen = r.moves.length;
    }
  }
  return { moves: best, nodes: totalNodes };
}

// Forward solve of one cube on three axes. (The driver runs the inverse
// search separately, so it can account its nodes against the set-wide pool.)
function solveCube(facelets, T, fwdBudget) {
  return solveMultiAxis(facelets, T, { nodesPerCube: fwdBudget, earlyExitLen: EARLY_EXIT });
}

// ---------------------------------------------------------------- the driver
// Budgets, in search nodes (never wall-clock time): forward and inverse
// budgets per cube, and a whole-set pool that bounds the total work. Each
// cube's budgets are capped so every cube still to come keeps a forward
// reserve — enough to find a solution — whatever the earlier cubes burned.
// The pool never binds on an ordinary set, it only guards the 60-second wall
// on a harder one.
const FWD_NODES = 30_000_000;
const INV_NODES = 30_000_000;
const POOL_NODES = 480_000_000;
const RESERVE_NODES = 12_000_000;
const EARLY_EXIT = 18;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const T = buildTables();
const ids = readdirSync(INPUT_DIR).sort();
let pool = POOL_NODES;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  const inFile = join(INPUT_DIR, id, 'cube.txt');
  if (!existsSync(inFile)) continue;
  const facelets = readFileSync(inFile, 'utf8').trim();
  const remaining = ids.length - i; // cubes still to solve, this one included
  const reserve = RESERVE_NODES * (remaining - 1);
  const fwdBudget = Math.min(FWD_NODES, Math.max(RESERVE_NODES, pool - reserve));
  const { moves, nodes: fwdNodes } = solveCube(facelets, T, fwdBudget);
  pool -= fwdNodes;
  let invNodes = 0;
  let best = moves;
  if ((!best || best.length > EARLY_EXIT) && pool - reserve > 0) {
    const cube = Cube.fromFacelets(facelets);
    if (cube) {
      const invBudget = Math.min(INV_NODES, Math.max(RESERVE_NODES, pool - reserve));
      const inv = solveMultiAxis(cube.inverse().facelets(), T, {
        nodesPerCube: invBudget, earlyExitLen: EARLY_EXIT,
        maxLength: best ? best.length - 1 : 22,
      });
      invNodes = inv.nodes;
      pool -= invNodes;
      if (inv.moves) {
        const cand = Cube.invertMoves(inv.moves);
        if (!best || cand.length < best.length) best = cand;
      }
    }
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'),
    (best ? best.map((m) => MOVE_NAMES[m]).join(' ') : '') + '\n', 'utf8');
  console.log(id, best ? `${best.length} moves` : 'NO SOLUTION', `${fwdNodes + invNodes} nodes`);
}
