"""
主角的模型（src/models/explorer.glb）：Blender 做外形、骨架、蒙皮權重；動作在遊戲裡用程式算（src/common/js/character/avatar.js）

用法（在專案根目錄；底模下載、說明見 README.md 的「人物模型」）：
  blender --background --disable-autoexec human_base_meshes_bundle.blend --python tools/blender/explorer.py -- src/models/explorer.glb [預覽圖的資料夾]

- 頭、手：Blender 官方的人體底模（Human Base Meshes，CC0），比例調成遊戲的骨架
- 衣服：長袍的上半身、褲子、靴子 = 一圈圈的管子（loft）用體素合成一整件；長袍下襬、披肩 = 布料模擬
- 座標：跟遊戲一樣寫（x = 人物的左手、y 上、z 前），最後才換成 Blender 的（x, -z, y）
- 骨架的位置要跟 explorer.js 一樣（BODY、joints）；綁定姿勢是手臂張開 A 字（BIND），每個關節的矩陣存在 glb 的 extras，遊戲照著綁
"""
import json
import math
import os
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ARGS = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(ARGS[0])
SHOTS = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None
ARM_OUT = 0.75  # 綁定姿勢：手臂往外張開幾弧度
UPPER, FORE, THIGH, SHIN = 0.28, 0.25, 0.44, 0.42  # explorer.js 的 BODY
HAND_SCALE = 1.1
HEAD_SCALE = 1.08
SKIN_GAIN = 1.35  # 皮膚的頂點顏色除以多少（指甲比皮膚亮，超過 1 存不進去）；explorer.js 乘回來
EYE = np.array([0, 1.55 + 0.128, 0.07])  # 兩眼的正中間（avatar.js 的 EYE）
COLORS = {  # 預覽用（遊戲的顏色在 explorer.js）
    'robe': 0x4A3828, 'cloak': 0x302720, 'trim': 0x302720, 'inner': 0x14110E, 'rope': 0x7A6646, 'leather': 0x4A3322, 'strap': 0x3A281A, 'sole': 0x1A130E,
    'trousers': 0x2F2A24, 'boots': 0x2A1E15, 'skin': 0x9A6648, 'beard': 0x3A2A1E, 'eye': 0x1A120C, 'eyeWhite': 0x8C7C6C, 'metal': 0x8A7A5A,
}
rng = np.random.default_rng(7)


# ── 小工具 ────────────────────────────────────────────────
def rot(axis, a):
    c, s = math.cos(a), math.sin(a)
    return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis], float)


def unit(v):
    return v / np.linalg.norm(v)


def smooth(x, a, b):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def to_blender(p):
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def to_game(p):
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def noise(p, scale, seed=0):
    """平滑的雜訊（-1 ~ 1）：幾個方向的波疊起來"""
    r = np.random.default_rng(seed)
    total = np.zeros(len(p))
    for _ in range(7):
        total += np.sin(p @ (unit(r.normal(size=3)) * scale * r.uniform(0.6, 1.6)) + r.uniform(0, 6.28))
    return total / 3.2


class Part:
    """一塊網格：點（遊戲座標）、面；weights = { 關節: 每個點的權重 }；uv = 每個面每個角"""

    def __init__(self, key, points, faces):
        self.key = key
        self.points = np.asarray(points, float)
        self.faces = [tuple(int(i) for i in f) for f in faces]
        self.weights = {}
        self.uv = None
        self.tint = None  # 每個點另外乘的顏色（n × 3）
        self.ao = 1.0  # 陰影多明顯

    def mesh(self, name='tmp'):
        me = bpy.data.meshes.new(name)
        me.from_pydata(to_blender(self.points).tolist(), [], self.faces)
        me.update()
        return me

    def normals(self):
        me = self.mesh()
        n = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get('normal', n)
        bpy.data.meshes.remove(me)
        return to_game(n.reshape(-1, 3))

    def rigid(self, joint):
        self.weights = {joint: np.ones(len(self.points))}
        return self

    def relax(self, count, amount=0.5, mask=None):
        """每個點往鄰居的平均靠（去掉接縫、體素的階梯）"""
        n = len(self.points)
        edges = np.array(list({tuple(sorted((f[i], f[(i + 1) % len(f)]))) for f in self.faces for i in range(len(f))}))
        degree = np.maximum(1, np.bincount(edges.ravel(), minlength=n))[:, None]
        for _ in range(count):
            total = np.zeros((n, 3))
            np.add.at(total, edges[:, 0], self.points[edges[:, 1]])
            np.add.at(total, edges[:, 1], self.points[edges[:, 0]])
            step = (total / degree - self.points) * amount
            self.points += step if mask is None else step * mask[:, None]
        return self


def from_object(key, obj, modifiers=True):
    source = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()) if modifiers else obj
    me = source.to_mesh()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    part = Part(key, to_game(co.reshape(-1, 3)), [tuple(p.vertices) for p in me.polygons])
    source.to_mesh_clear()
    return part


def add_object(mesh, name='tmp'):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def modified(part, *modifiers):
    """套用修改器，回傳新的一塊"""
    obj = add_object(part.mesh())
    for kind, options in modifiers:
        m = obj.modifiers.new(kind, kind)
        for k, v in options.items():
            setattr(m, k, v)
    out = from_object(part.key, obj)
    bpy.data.objects.remove(obj)
    return out


def reduced(part, ratio, uv=None):
    """減面：權重、顏色從原本最近的點抄過來；uv(點) 重新算"""
    out = modified(part, ('DECIMATE', {'ratio': ratio}))
    tree = KDTree(len(part.points))
    for i, p in enumerate(part.points):
        tree.insert(p, i)
    tree.balance()
    near = [tree.find(p)[1] for p in out.points]
    out.weights = {k: w[near] for k, w in part.weights.items()}
    out.tint = None if part.tint is None else part.tint[near]
    if uv:
        out.uv = [[uv(out.points[v]) for v in f] for f in out.faces]
    return out


def cut_plane(part, at, way):
    """沿著平面切開，way 那一側不要"""
    me = part.mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], dist=1e-5, plane_co=Vector(to_blender(np.asarray(at, float))), plane_no=Vector(to_blender(np.asarray(way, float))), clear_outer=True)
    bm.verts.index_update()
    out = Part(part.key, to_game(np.array([list(v.co) for v in bm.verts])), [tuple(v.index for v in f.verts) for f in bm.faces])
    bm.free()
    return out


def join(key, parts):
    points, faces, at = [], [], 0
    for p in parts:
        points.append(p.points)
        faces += [tuple(i + at for i in f) for f in p.faces]
        at += len(p.points)
    return Part(key, np.concatenate(points), faces)


def loft(key, rings, segments=32, frame=None, closed=True, warp=None, arc=None):
    """一圈一圈接起來的管子：rings = { y, rx, rz, x, z, dy(θ) }，θ = 0 在 +z、往 +x 轉；closed = 兩頭封起來；arc = 每圈只做一段角度"""
    points, faces = [], []
    full = arc is None
    cols = segments if full else segments + 1
    for i, r in enumerate(rings):
        a0, a1 = (0, 2 * math.pi) if full else r.get('arc', arc)
        for j in range(cols):
            th = a0 + (a1 - a0) * j / segments
            p = np.array([r.get('x', 0) + r['rx'] * math.sin(th), r['y'] + (r['dy'](th) if 'dy' in r else 0), r.get('z', 0) + r['rz'] * math.cos(th)])
            points.append(warp(p, th, i / (len(rings) - 1)) if warp else p)
    up = rings[-1]['y'] > rings[0]['y']
    for i in range(len(rings) - 1):
        for j in range(segments):
            a, b = i * cols + j, i * cols + (j + 1) % cols
            quad = (a, b, b + cols, a + cols)
            faces.append(quad if up else quad[::-1])
    if closed:
        for i, flip in ((0, up), (len(rings) - 1, not up)):
            ring = [i * cols + j for j in range(cols)]
            faces.append(tuple(ring[::-1] if flip else ring))
    points = np.array(points)
    if frame is not None:
        points = points @ frame[:3, :3].T + frame[:3, 3]
    return Part(key, points, faces)


def sweep(key, path, radius, sides=8, closed=False, flat=1.0, out=None, taper=None):
    """沿著一串點的繩子；flat < 1 = 壓扁（往 out 的方向），out = 每個點朝外的方向"""
    path = np.asarray(path, float)
    n = len(path)
    points, faces = [], []
    side = None
    for i in range(n):
        t = unit(path[(i + 1) % n] - path[i - 1]) if closed else unit(path[min(n - 1, i + 1)] - path[max(0, i - 1)])
        if out is not None:
            o = unit(out[i] - t * (out[i] @ t))
        else:
            o = unit(np.cross(t, [0.3, 0.9, 0.2])) if side is None else unit(side - t * (side @ t))
        side = o
        b = np.cross(t, o)
        r = radius * (taper(i / (n - 1)) if taper else 1)
        for j in range(sides):
            a = 2 * math.pi * j / sides
            points.append(path[i] + o * math.cos(a) * r * flat + b * math.sin(a) * r)
    for i in range(n if closed else n - 1):
        for j in range(sides):
            k, j2 = (i + 1) % n, (j + 1) % sides
            faces.append((i * sides + j, i * sides + j2, k * sides + j2, k * sides + j))
    if not closed:
        faces += [tuple(range(sides))[::-1], tuple((n - 1) * sides + j for j in range(sides))]
    part = Part(key, points, faces)
    part.uv = []
    step = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    size = 2 * math.pi * radius
    for f in part.faces:
        if len(f) != 4:
            part.uv.append([(0, 0)] * len(f))
            continue
        (i, j), (k, j2) = divmod(f[0], sides), divmod(f[2], sides)
        u0, u1 = j / sides, (j + 1) / sides
        v0, v1 = step[i] / size, (step[k] if k > i else step[-1] + 0.01) / size
        part.uv.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
    return part


def curve(points, count, closed=False):
    """Catmull-Rom：平滑地通過每個點"""
    p = np.asarray(points, float)
    n = len(p)
    out = []
    spans = n if closed else n - 1
    for k in range(count):
        t = k / count * spans if closed else k / (count - 1) * spans
        i = min(int(t), spans - 1)
        f = t - i
        at = (lambda m: p[m % n]) if closed else (lambda m: p[min(max(m, 0), n - 1)])
        a, b, c, d = at(i - 1), at(i), at(i + 1), at(i + 2)
        out.append(0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3))
    return np.array(out)


# ── 骨架：名字、位置跟 explorer.js 的 joints 一樣 ─────────────
JOINTS = {}


def joint(name, at, r=np.eye(3)):
    m = np.eye(4)
    m[:3, :3], m[:3, 3] = r, at
    JOINTS[name] = m


for name, y in (('hips', 0.95), ('spine', 1.03), ('chest', 1.27), ('neck', 1.48), ('head', 1.55)):
    joint(name, [0, y, 0])
joint('robeFront', [0, 0.91, 0.12])  # 下襬的轉軸在布的表面：腿抬起來時，腰繩不會被蓋住
joint('robeBack', [0, 0.91, -0.1])
for side, s in (('left', 1), ('right', -1)):
    r = rot('z', s * ARM_OUT)
    shoulder = np.array([s * 0.2, 1.42, -0.01])
    joint(f'{side}Arm', shoulder, r)
    joint(f'{side}Fore', shoulder + r @ [0, -UPPER, 0], r)
    joint(f'{side}Sleeve', shoulder + r @ [0, -UPPER, 0], r)
    joint(f'{side}Hand', shoulder + r @ [0, -UPPER - FORE, 0], r @ rot('y', s * math.pi / 2))
    joint(f'{side}Leg', [s * 0.1, 0.91, 0])
    joint(f'{side}Shin', [s * 0.1, 0.91 - THIGH, 0])
    joint(f'{side}Foot', [s * 0.1, 0.91 - THIGH - SHIN, 0])


def local(name, points):
    """世界 → 關節的座標"""
    m = JOINTS[name]
    return (points - m[:3, 3]) @ m[:3, :3]


# ── 底模：頭、手 ───────────────────────────────────────────
source = bpy.data.objects['GEO-body_male_realistic']
eyes = [o for o in source.children_recursive if o.type == 'MESH']
eye_points = [np.array([list(source.matrix_world.inverted() @ o.matrix_world @ v.co) for v in o.data.vertices]) for o in eyes]
eye_faces = [[tuple(p.vertices) for p in o.data.polygons] for o in eyes]
for o in list(bpy.data.objects):
    if o is not source:
        bpy.data.objects.remove(o)
if source.name not in bpy.context.scene.collection.all_objects:
    bpy.context.scene.collection.objects.link(source)
source.matrix_world.identity()
for m in source.modifiers:
    m.levels = 1
body = from_object('skin', source)
evaluated = source.evaluated_get(bpy.context.evaluated_depsgraph_get())
me = evaluated.to_mesh()
body_sets = np.empty(len(me.polygons), int)
me.attributes['.sculpt_face_set'].data.foreach_get('value', body_sets)
base_uv = np.empty(len(me.loops) * 2)
me.uv_layers[0].data.foreach_get('uv', base_uv)
base_uv = base_uv.reshape(-1, 2)
loop_start = np.array([p.loop_start for p in me.polygons])
evaluated.to_mesh_clear()
bpy.data.objects.remove(source)
print('BODY', len(body.points), 'sets', None if body_sets is None else len(set(body_sets)))

set_points = {}
for f, k in zip(body.faces, body_sets):
    set_points.setdefault(int(k), set()).update(f)


def border(a, b):
    """兩個區域交界那一圈的中心（= 關節）"""
    return body.points[list(set_points[a] & set_points[b])].mean(0)


def center(k):
    return body.points[list(set_points[k])].mean(0)


def extract(faces_of, key='skin'):
    """拿出一部分的面"""
    keep = [i for i in range(len(body.faces)) if faces_of(i)]
    used = sorted({v for i in keep for v in body.faces[i]})
    index = {v: k for k, v in enumerate(used)}
    part = Part(key, body.points[used], [tuple(index[v] for v in body.faces[i]) for i in keep])
    part.uv = [[tuple(base_uv[loop_start[i] + c] * 6) for c in range(len(body.faces[i]))] for i in keep]
    return part, keep, used


def spread(part, labels, names, count):
    """每個面屬於哪一節 → 每個點的權重，再往鄰居散開 count 次（彎的地方平順）"""
    n = len(part.points)
    w = np.zeros((n, len(names)))
    for f, k in zip(part.faces, labels):
        for v in f:
            w[v, k] += 1
    w /= np.maximum(1e-9, w.sum(1, keepdims=True))
    edges = np.array(list({tuple(sorted((f[i], f[(i + 1) % len(f)]))) for f in part.faces for i in range(len(f))}))
    degree = np.maximum(1, np.bincount(edges.ravel(), minlength=n))[:, None]
    for _ in range(count):
        total = np.zeros_like(w)
        np.add.at(total, edges[:, 0], w[edges[:, 1]])
        np.add.at(total, edges[:, 1], w[edges[:, 0]])
        w = w * 0.5 + total / degree * 0.5
    part.weights = {name: w[:, k] for k, name in enumerate(names)}


PARTS = []
META = {'hands': {}}
FINGERS = [(76, 77, 78, 79), (72, 73, 74, 75), (68, 69, 70, 71), (64, 65, 66, 67)]  # 食指 → 小指：三節、指甲（底模的 face set）
THUMB = (80, 81, 82, 83)
PALM, FOREARM = 9, 12


def build_hand():
    """左手（右手是鏡射的）：底模的手等比放大，手腕放在 leftHand；每根手指的關節、長度、粗細量出來給遊戲用"""
    wrist = border(PALM, FOREARM)
    roots = [border(PALM, f[0]) for f in FINGERS]
    down = unit((roots[1] + roots[2]) / 2 - wrist)
    across = unit(roots[0] - roots[3])  # 往食指（拇指那一側）= -x
    back = unit(np.cross(down, across))
    if back @ (center(FINGERS[1][3]) - center(FINGERS[1][2])) < 0:
        back = -back
    y = -down
    z = unit(back - y * (back @ y))
    x = np.cross(y, z)
    src = np.stack([x, y, z], 1)
    hand = JOINTS['leftHand']

    def place(p):
        return ((np.asarray(p) - wrist) @ src * HAND_SCALE) @ hand[:3, :3].T + hand[:3, 3]

    faces = set(FINGERS[0] + FINGERS[1] + FINGERS[2] + FINGERS[3] + THUMB + (PALM, FOREARM))
    left = body.points[:, 0] > 0
    part, keep, used = extract(lambda i: body_sets[i] in faces and left[body.faces[i][0]] and (body_sets[i] != FOREARM or np.linalg.norm(body.points[list(body.faces[i])].mean(0) - wrist) < 0.15))
    original = part.points.copy()
    part.points = place(original)
    # 前臂：底模的手腕有一點彎，轉直（沿著遊戲的前臂）
    elbow = border(FOREARM, 21)
    fore = JOINTS['leftFore']
    a = unit(place(elbow) - hand[:3, 3])
    b = unit(fore[:3, 3] - hand[:3, 3])
    v, c = np.cross(a, b), a @ b
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    straight = np.eye(3) + k + k @ k / (1 + c)
    up = (part.points - hand[:3, 3]) @ b
    w = smooth(up, -0.02, 0.05)[:, None]
    part.points = part.points * (1 - w) + ((part.points - hand[:3, 3]) @ straight.T + hand[:3, 3]) * w

    names = ['leftFore', 'leftHand']
    label = {FOREARM: 0, PALM: 1}
    meta = {'fingers': [], 'thumb': None}
    for n, (one, two, three, nail) in enumerate(FINGERS):
        ring = place(roots[n])
        mid, last = place(border(one, two)), place(border(two, three))
        knuckle = ring + (hand[:3, 3] - ring) * 0.2  # 指根的關節在指縫後面一點
        knuckle += hand[:3, 2] * 0.002
        tips = place(body.points[list(set_points[three])])
        end = tips[np.argmax((tips - last) @ unit(last - mid))]
        chain = [knuckle, mid, last, end]
        nail_at = place(center(nail))
        out = []
        for m in range(3):
            fy = -unit(chain[m + 1] - chain[m])
            fz = nail_at - chain[2]
            fz = unit(fz - fy * (fz @ fy)) if m == 2 else hand[:3, 2] - fy * (hand[:3, 2] @ fy)
            fz = unit(fz)
            joint(f'leftFinger{n}{m}', chain[m], np.stack([np.cross(fy, fz), fy, fz], 1))
            names.append(f'leftFinger{n}{m}')
            label[(one, two, three)[m]] = len(names) - 1
            out.append(np.linalg.norm(chain[m + 1] - chain[m]))
        label[nail] = len(names) - 1
        at = local('leftHand', knuckle[None])[0]
        way = local('leftHand', (chain[1] - knuckle + hand[:3, 3])[None])[0]
        pts = place(body.points[list(set_points[two])])
        axis = unit(last - mid)
        radius = np.mean(np.linalg.norm((pts - mid) - ((pts - mid) @ axis)[:, None] * axis, axis=1))
        out[2] -= radius  # 長度算到指尖的圓心
        meta['fingers'].append({'at': at.tolist(), 'splay': math.atan2(way[0], -way[1]), 'lengths': out, 'radius': float(radius)})
    ring, last = place(border(PALM, THUMB[0])), place(border(THUMB[1], THUMB[2]))
    tips = place(body.points[list(set_points[THUMB[2]])])
    end = tips[np.argmax((tips - last) @ unit(last - ring))]
    nail_at = place(center(THUMB[3]))
    for m, (p, q) in enumerate(((ring, last), (last, end))):
        fy = -unit(q - p)
        fz = nail_at - last
        fz = unit(fz - fy * (fz @ fy))
        name = ('leftThumb', 'leftThumbTip')[m]
        joint(name, p, np.stack([np.cross(fy, fz), fy, fz], 1))
        names.append(name)
    for k, m in ((THUMB[0], 2), (THUMB[1], 2), (THUMB[2], 1), (THUMB[3], 1)):
        label[k] = len(names) - m
    radius = 0.0115
    meta['thumb'] = {'at': local('leftHand', ring[None])[0].tolist(), 'lengths': [float(np.linalg.norm(last - ring)), float(np.linalg.norm(end - last) - radius)], 'radius': radius}
    spread(part, [label[int(body_sets[i])] for i in keep], names, 5)
    # 指甲亮一點、指節紅一點
    tint = np.ones((len(part.points), 3))
    for f in (*FINGERS, THUMB):
        nail_at = place(center(f[3]))
        near = np.linalg.norm(part.points - nail_at, axis=1)
        tint *= 1 + (np.array([1.18, 1.3, 1.34]) - 1) * (1 - smooth(near, 0.0055, 0.0085))[:, None]
    part.tint = tint
    part = reduced(part, 0.55, lambda q: (q[2] * 7, q[1] * 7))
    META['hands'] = meta
    PARTS.append(part)
    PARTS.append(mirrored(part))


def swap(name):
    return 'right' + name[4:] if name.startswith('left') else 'left' + name[5:] if name.startswith('right') else name


def mirrored(part):
    flip = Part(part.key, part.points * [-1, 1, 1], [f[::-1] for f in part.faces])
    flip.weights = {swap(k): w.copy() for k, w in part.weights.items()}
    flip.uv = part.uv and [u[::-1] for u in part.uv]
    flip.tint = part.tint
    flip.ao = part.ao
    return flip


def mirror_joints():
    for name in [n for n in JOINTS if n.startswith('left') and swap(n) not in JOINTS]:
        m = JOINTS[name].copy()
        f = np.diag([-1.0, 1, 1])
        joint(swap(name), f @ m[:3, 3], f @ m[:3, :3] @ f)


def build_head():
    """頭、脖子：底模等比放大，眼睛放在遊戲的眼睛高度；眼珠分成眼白與虹膜；鬍子、眉毛 = 臉的表面往外推一層"""
    middle = np.mean([to_game(p).mean(0) for p in eye_points], axis=0)

    def place(p):
        return (p - middle) * HEAD_SCALE + EYE

    points = place(body.points)
    head_sets = {17, 2, 3, 4, 5, 7, 8, 22}
    part, keep, used = extract(lambda i: body_sets[i] in head_sets and points[list(body.faces[i])][:, 1].min() > 1.44 and points[list(body.faces[i])][:, 2].max() > -0.035)
    part.points = points[used]
    p = part.points
    neck = smooth(p[:, 1] - p[:, 2] * 0.55, 1.47, 1.565)
    chest = 1 - smooth(p[:, 1], 1.45, 1.5)
    part.weights = {'head': neck * (1 - chest), 'neck': (1 - neck) * (1 - chest), 'chest': chest}
    n = part.normals()
    # 臉的各個位置（跟眼睛的距離，公尺）
    d = p - EYE
    face = d[:, 2] > -0.045
    tint = np.ones((len(p), 3))

    def paint(amount, color):
        nonlocal tint
        tint *= 1 + (np.array(color) - 1) * np.clip(amount, 0, 1)[:, None]

    cheek = np.exp(-(((np.abs(d[:, 0]) - 0.04) / 0.02) ** 2 + ((d[:, 1] + 0.035) / 0.018) ** 2)) * face
    nose = np.exp(-((d[:, 0] / 0.016) ** 2 + ((d[:, 1] + 0.036) / 0.012) ** 2)) * (d[:, 2] > 0.02)
    socket = np.exp(-(((np.abs(d[:, 0]) - 0.034) / 0.02) ** 2 + ((d[:, 1] + 0.006) / 0.013) ** 2)) * face
    paint(cheek * 0.8, [1.12, 0.86, 0.8])
    paint(nose * 0.8, [1.12, 0.84, 0.78])
    paint(socket, [0.74, 0.66, 0.66])
    lip_d = np.sqrt((d[:, 0] / 0.027) ** 2 + ((d[:, 1] + 0.0735) / 0.0095) ** 2)
    paint((1 - smooth(lip_d, 0.75, 1.1)) * (d[:, 2] > 0.01), [0.86, 0.6, 0.58])
    # 鬍子：兩頰（鬢角）→ 下巴 → 嘴巴上面；越靠近邊緣越薄
    def shell(key, amount, height, seed):
        """amount = 每個點有多少毛（0 ~ 1）：往外推的一層"""
        faces = [f for f in part.faces if max(amount[v] for v in f) > 0.02]
        used2 = sorted({v for f in faces for v in f})
        idx = {v: k for k, v in enumerate(used2)}
        fuzz = np.maximum(0.6, 0.9 + 0.2 * noise(p[used2] * [1, 0.3, 1], 700, seed) + 0.15 * noise(p[used2], 210, seed + 1))
        out = Part(key, p[used2] + n[used2] * (np.sqrt(amount[used2]) * height * fuzz - 0.0009)[:, None], [tuple(idx[v] for v in f) for f in faces])
        out.weights = {k: w[used2] for k, w in part.weights.items()}
        return reduced(out, 0.4, lambda q: (math.atan2(q[0], q[2] + 0.02) * 1.6, q[1] * 9))

    side = np.abs(d[:, 0])
    top = -0.052 + 0.075 * smooth(side, 0.032, 0.068)  # 鬍子的上緣：嘴邊低、鬢角高
    jaw = (1 - smooth(d[:, 1], top - 0.012, top + 0.004)) * smooth(d[:, 1], -0.15, -0.128) * smooth(d[:, 2], -0.06, -0.03)
    lower = smooth(lip_d, 0.95, 1.45)  # 嘴唇空出來
    stache = np.exp(-((side / 0.03) ** 4 + ((d[:, 1] + 0.0585 + side * 0.16) / 0.0085) ** 4)) * (d[:, 2] > 0.012)
    beard = np.maximum(jaw * lower, stache * smooth(lip_d, 0.8, 1.1))
    chin = np.exp(-((d[:, 0] / 0.035) ** 2 + ((d[:, 1] + 0.112) / 0.03) ** 2))
    PARTS.append(shell('beard', beard * (0.5 + 0.9 * chin), 0.0088, 3))
    brow = np.exp(-(((side - 0.035) / 0.021) ** 4 + ((d[:, 1] - 0.0165 + (side - 0.03) ** 2 * 6) / 0.0042) ** 4)) * (d[:, 2] > -0.01)
    PARTS.append(shell('beard', brow, 0.0036, 9))
    # 鬍子、眉毛邊緣的皮膚深一點（不會像貼上去的）；減面
    under = np.clip(smooth(d[:, 1], -0.16, -0.12) * (1 - smooth(d[:, 1], top + 0.002, top + 0.02)) * smooth(d[:, 2], -0.06, -0.03) * lower + stache, 0, 1)
    paint(np.maximum(under * 0.8, brow), [0.55, 0.47, 0.44])
    part.tint = tint
    PARTS.append(reduced(part, 0.24, lambda q: (math.atan2(q[0], q[2] + 0.02) * 0.9, q[1] * 7)))

    for q, faces in zip(eye_points, eye_faces):
        q = place(to_game(q))
        c = (q.max(0) + q.min(0)) / 2
        way = (q - c) / np.linalg.norm(q - c, axis=1)[:, None]
        for key, test in (('eye', lambda z: z > 0.84), ('eyeWhite', lambda z: 0.1 < z <= 0.84)):
            kept = [f for f in faces if test(np.mean([way[v][2] for v in f]))]
            used2 = sorted({v for f in kept for v in f})
            idx = {v: k for k, v in enumerate(used2)}
            if used2:
                PARTS.append(Part(key, q[used2], [tuple(idx[v] for v in f) for f in kept]).rigid('head'))


build_hand()
mirror_joints()
build_head()


# ── 衣服 ──────────────────────────────────────────────────
def remeshed(key, parts, size, relax=6):
    whole = modified(join(key, parts), ('REMESH', {'mode': 'VOXEL', 'voxel_size': size, 'use_smooth_shade': True}))
    return whole.relax(relax)


def chain_weights(part, names, axis_of, cuts):
    """沿著一條鏈的權重：axis_of(點) = 沿路的位置；cuts = 每個關節附近從哪裡換到哪裡"""
    t = axis_of(part.points)
    left = np.ones(len(t))
    for name, (a, b) in zip(names, cuts):
        next_w = smooth(t, a, b)
        part.weights[name] = left * (1 - next_w)
        left = left * next_w
    part.weights[names[-1]] = left


def build_tunic():
    """長袍的上半身與袖子：一整件；腰帶上面、手肘有皺褶；袖口打開、裡面是暗的內襯"""
    torso = loft('robe', [
        {'y': 0.84, 'rx': 0.168, 'rz': 0.13}, {'y': 0.95, 'rx': 0.168, 'rz': 0.128}, {'y': 1.0, 'rx': 0.166, 'rz': 0.126}, {'y': 1.09, 'rx': 0.176, 'rz': 0.132},
        {'y': 1.19, 'rx': 0.186, 'rz': 0.14, 'z': 0.006}, {'y': 1.29, 'rx': 0.195, 'rz': 0.144, 'z': 0.008}, {'y': 1.37, 'rx': 0.196, 'rz': 0.134, 'z': 0.002},
        {'y': 1.43, 'rx': 0.182, 'rz': 0.112, 'z': -0.006}, {'y': 1.475, 'rx': 0.13, 'rz': 0.088, 'z': -0.01}, {'y': 1.5, 'rx': 0.082, 'rz': 0.074, 'z': -0.008}, {'y': 1.535, 'rx': 0.068, 'rz': 0.068, 'z': 0.0},
    ])
    limbs = [torso]
    for side, s in (('left', 1), ('right', -1)):
        limbs.append(loft('robe', [
            {'y': 0.05, 'rx': 0.05, 'rz': 0.055}, {'y': 0.02, 'rx': 0.07, 'rz': 0.072}, {'y': -0.06, 'rx': 0.074, 'rz': 0.074}, {'y': -0.16, 'rx': 0.066, 'rz': 0.068},
            {'y': -UPPER + 0.02, 'rx': 0.06, 'rz': 0.063}, {'y': -UPPER - 0.03, 'rx': 0.06, 'rz': 0.064, 'z': -0.002}, {'y': -UPPER - 0.1, 'rx': 0.061, 'rz': 0.068, 'z': -0.004},
            {'y': -UPPER - 0.17, 'rx': 0.064, 'rz': 0.076, 'z': -0.008}, {'y': -UPPER - FORE + 0.0, 'rx': 0.07, 'rz': 0.088, 'z': -0.014},
        ], 24, JOINTS[f'{side}Arm']))
    part = remeshed('robe', limbs, 0.0085, 10)
    p, n = part.points, part.normals()
    # 皺褶
    push = np.zeros(len(p))
    th = np.arctan2(p[:, 0], p[:, 2])
    on_torso = 1 - smooth(np.abs(p[:, 0]), 0.17, 0.23)
    gather = np.exp(-(((p[:, 1] - 1.02) / 0.075) ** 2)) * on_torso
    push += gather * 0.0065 * (np.sin(th * 17 + 2 * np.sin(p[:, 1] * 30)) + 0.5 * np.sin(th * 29 + 1))
    push += on_torso * smooth(p[:, 1], 1.02, 1.12) * 0.005 * noise(p * [1, 0.55, 1], 42, 4)
    for side, s in (('left', 1), ('right', -1)):
        q = local(f'{side}Arm', p)
        a = np.arctan2(q[:, 0], q[:, 2])
        mask = smooth(s * p[:, 0], 0.19, 0.26)
        ripple = np.sin(q[:, 1] * 150 + 1.5 * np.sin(a + s) + 1.2 * noise(p, 30, 5))
        elbow = np.exp(-(((q[:, 1] + UPPER) / 0.06) ** 2))
        push += mask * (0.0045 * elbow + 0.0014) * ripple + mask * 0.0035 * noise(p, 48, 6)
        push += mask * smooth(-q[:, 1], UPPER + 0.06, UPPER + 0.2) * 0.005 * np.sin(a * 5 + s)
    part.points = p + n * push[:, None]
    part.relax(1, 0.4)
    # 袖口、下緣、領口切開
    part = cut_plane(part, [0, 0.88, 0], [0, -1, 0])
    part = cut_plane(part, [0, 1.515, 0], [0, 1, 0])
    for side in ('left', 'right'):
        m = JOINTS[f'{side}Arm']
        part = cut_plane(part, m[:3, 3] + m[:3, :3] @ [0, -UPPER - FORE + 0.045, 0], m[:3, :3] @ unit(np.array([0, -1, 0.12])))
    part = modified(part, ('DECIMATE', {'ratio': 0.145}))
    # 袖口的邊：順一下，再往裡面折進去一圈（內襯）
    edge = boundary(part)
    for side in ('left', 'right'):
        q = local(f'{side}Arm', part.points)
        for ring in edge:
            if abs(part.points[ring][:, 0]).mean() > 0.3 and (part.points[ring][0][0] > 0) == (side == 'left'):
                lining(part, ring, f'{side}Arm')
    weigh_tunic(part)
    part.uv = tunic_uv(part)
    PARTS.append(part)
    return part


def drop(part, cut):
    keep = [f for f in part.faces if not any(cut[v] for v in f)]
    used = sorted({v for f in keep for v in f})
    idx = {v: k for k, v in enumerate(used)}
    return Part(part.key, part.points[used], [tuple(idx[v] for v in f) for f in keep])


def boundary(part):
    """開口的邊：一圈一圈的點（照順序）"""
    count = {}
    for f in part.faces:
        for i in range(len(f)):
            e = (f[i], f[(i + 1) % len(f)])
            count[tuple(sorted(e))] = count.get(tuple(sorted(e)), 0) + 1
    after = {}
    for f in part.faces:
        for i in range(len(f)):
            e = (f[i], f[(i + 1) % len(f)])
            if count[tuple(sorted(e))] == 1:
                after[e[0]] = e[1]
    rings = []
    while after:
        start = next(iter(after))
        ring, at = [], start
        while at in after:
            ring.append(at)
            at = after.pop(at)
        if len(ring) > 8:
            rings.append(ring)
    return rings


def lining(part, ring, frame):
    """袖子裡面：從袖口的邊往裡面、往上折"""
    q = local(frame, part.points[ring])
    c = q.mean(0)
    rows = []
    for narrow, up in ((0.95, -0.002), (0.88, 0.015), (0.7, 0.06), (0.5, 0.1)):
        k = c + (q - c) * [narrow, 1, narrow] + [0, up, 0]
        rows.append(k @ JOINTS[frame][:3, :3].T + JOINTS[frame][:3, 3])
    n = len(ring)
    points = np.concatenate([part.points[ring], *rows])
    faces = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(rows)) for j in range(n)]
    inner = Part('inner', points, [f[::-1] for f in faces])
    weigh_tunic(inner)
    PARTS.append(inner)


def weigh_tunic(part):
    p = part.points
    arms = np.zeros(len(p))
    part.weights = {}
    for side, s in (('left', 1), ('right', -1)):
        q = local(f'{side}Arm', p)
        # 離開身體多少：沿著手臂走過肩膀；腋下留在身體上
        out = smooth(s * p[:, 0] + (p[:, 1] - 1.42) * 0.25, 0.135, 0.245)
        bend = smooth(-q[:, 1], UPPER - 0.055, UPPER + 0.055)
        part.weights[f'{side}Arm'] = out * (1 - bend)
        part.weights[f'{side}Sleeve'] = out * bend
        arms = arms + out
    rest = 1 - np.clip(arms, 0, 1)
    low = smooth(p[:, 1], 1.0, 1.13)  # 腰繩（0.98）那一段跟著髖，彎腰時才不會蓋過繩子
    high = smooth(p[:, 1], 1.14, 1.34)
    part.weights['hips'] = rest * (1 - low)
    part.weights['spine'] = rest * low * (1 - high)
    part.weights['chest'] = rest * low * high


def cylinder_uv(part, labels, frames, size):
    """每個面照它屬於哪一段（labels），用那一段的圓筒攤平；size = 一張貼圖幾公尺"""
    uv = []
    for f, k in zip(part.faces, labels):
        q = frames[k](part.points[list(f)])
        a = np.arctan2(q[:, 0], q[:, 2])
        a = np.where(a - a[0] > math.pi, a - 2 * math.pi, np.where(a - a[0] < -math.pi, a + 2 * math.pi, a))
        r = 0.16 if k == 0 else 0.065
        uv.append([(x * r / size, y / size) for x, y in zip(a, q[:, 1])])
    return uv


def tunic_uv(part):
    frames = [lambda p: p, lambda p: local('leftArm', p), lambda p: local('rightArm', p)]
    arm = part.weights['leftArm'] + part.weights['leftSleeve'], part.weights['rightArm'] + part.weights['rightSleeve']
    labels = [1 if np.mean(arm[0][list(f)]) > 0.5 else 2 if np.mean(arm[1][list(f)]) > 0.5 else 0 for f in part.faces]
    return cylinder_uv(part, labels, frames, 0.3)


def simulate(part, pin, colliders, frames, gap=0.006, **cloth):
    """布料模擬：pin = 每個點釘住多少"""
    scene = bpy.context.scene
    solid = add_object(join('solid', colliders).mesh(), 'solid')
    solid.modifiers.new('c', 'COLLISION')
    solid.collision.thickness_outer = gap
    solid.collision.cloth_friction = 8
    obj = add_object(part.mesh(), 'cloth')
    group = obj.vertex_groups.new(name='pin')
    for i, w in enumerate(pin):
        if w > 0:
            group.add([i], float(w), 'REPLACE')
    m = obj.modifiers.new('cloth', 'CLOTH')
    s = m.settings
    s.quality = 8
    s.mass = 0.25
    s.tension_stiffness = s.compression_stiffness = 18
    s.shear_stiffness = 6
    s.bending_stiffness = 0.6
    s.air_damping = 2
    s.vertex_group_mass = 'pin'
    for k, v in cloth.items():
        setattr(s, k, v)
    m.collision_settings.distance_min = 0.006
    m.collision_settings.collision_quality = 3
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    scene.frame_start, scene.frame_end = 1, frames
    for f in range(1, frames + 1):
        scene.frame_set(f)
    out = from_object(part.key, obj)
    for o in (obj, solid):
        bpy.data.objects.remove(o)
    return out


def keep_uv(part, ratio):
    """減面，貼圖座標跟著減（Blender 自己算）"""
    me = part.mesh()
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.array([c for f in part.uv for c in f], float).ravel())
    obj = add_object(me)
    obj.modifiers.new('d', 'DECIMATE').ratio = ratio
    source = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    out = source.to_mesh()
    co = np.empty(len(out.vertices) * 3)
    out.vertices.foreach_get('co', co)
    uv = np.empty(len(out.loops) * 2)
    out.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    small = Part(part.key, to_game(co.reshape(-1, 3)), [tuple(p.vertices) for p in out.polygons])
    small.uv = [[tuple(uv[k]) for k in p.loop_indices] for p in out.polygons]
    source.to_mesh_clear()
    bpy.data.objects.remove(obj)
    return small


def build_skirt():
    """長袍下襬：腰上收成褶子，布料自己垂下來；裡面撐著一個錐形（走路時腿才有空間）"""
    SEG, ROWS = 132, 34
    points, faces = [], []
    for i in range(ROWS + 1):
        t = i / ROWS
        for j in range(SEG):
            th = 2 * math.pi * j / SEG
            pleat = math.sin(th * 16 + 0.8 * math.sin(th * 3)) * 0.65 + math.sin(th * 27 + 1) * 0.35
            k = 0.006 + 0.03 * t
            rx, rz = 0.184 + 0.13 * t + pleat * k, 0.139 + 0.1 * t + pleat * k
            hem = -0.045 * max(0, math.cos(th)) ** 2 * t  # 前面短一點
            points.append([rx * math.sin(th), 0.975 - (0.64 + hem) * t, rz * math.cos(th)])
    for i in range(ROWS):
        for j in range(SEG):
            a, b = i * SEG + j, i * SEG + (j + 1) % SEG
            faces.append((a, a + SEG, b + SEG, b))
    part = Part('robe', points, faces)
    form = loft('solid', [{'y': 0.28, 'rx': 0.262, 'rz': 0.198}, {'y': 0.5, 'rx': 0.235, 'rz': 0.178}, {'y': 0.75, 'rx': 0.195, 'rz': 0.15}, {'y': 0.95, 'rx': 0.17, 'rz': 0.13}, {'y': 1.0, 'rx': 0.16, 'rz': 0.12}], 48)
    rows = np.repeat(np.arange(ROWS + 1), SEG)
    out = simulate(part, (rows <= 1).astype(float), [form], 45)
    th = np.arctan2(out.points[:, 0], out.points[:, 2])
    hem = smooth(rows / ROWS, 0.8, 1)
    out.points[:, 1] += hem * (0.008 * np.sin(th * 5 + 1) + 0.004 * np.sin(th * 13))
    size = 0.3
    out.uv = []
    for f in faces:
        js = [v % SEG for v in f]
        js = [j + SEG if max(js) - j > SEG / 2 else j for j in js]
        out.uv.append([(j / SEG * 1.5 / size, -(v // SEG) / ROWS * 0.64 / size) for j, v in zip(js, f)])
    out = keep_uv(out, 0.55)
    p = out.points
    top = 1 - smooth(-p[:, 1], -0.95, -0.86)
    front = smooth(np.cos(np.arctan2(p[:, 0] / 1.3, p[:, 2])), -0.5, 0.5)
    out.weights = {'hips': top, 'robeFront': (1 - top) * front, 'robeBack': (1 - top) * (1 - front)}
    PARTS.append(out)


def build_cape(tunic):
    """披肩：一圈布披在肩上，前面垂成尖角；手臂抬起來時肩膀的部分跟著動"""
    SEG, ROWS = 120, 26
    points, faces = [], []
    for i in range(ROWS + 1):
        t = i / ROWS
        for j in range(SEG):
            th = 2 * math.pi * j / SEG
            c = math.cos(th)
            length = 0.29 + 0.1 * max(0, c) ** 6 + 0.05 * max(0, -c) ** 4 + 0.004 * math.sin(th * 7)
            r = t * length
            points.append([(0.1 + r * 0.98) * math.sin(th), 1.552 - r * 0.16 - 0.022 * max(0, c) ** 2 * (1 - t), (0.094 + r * 0.9) * c + 0.004])
    for i in range(ROWS):
        for j in range(SEG):
            a, b = i * SEG + j, i * SEG + (j + 1) % SEG
            faces.append((a, a + SEG, b + SEG, b))
    part = Part('cloak', points, faces)
    rows = np.repeat(np.arange(ROWS + 1), SEG)
    solid = modified(tunic, ('DECIMATE', {'ratio': 0.5}))
    out = simulate(part, (rows <= 1).astype(float), [solid], 60, gap=0.014, bending_stiffness=1.2)
    out.relax(1, 0.3, (rows > 1).astype(float))
    size = 0.28
    out.uv = []
    for f in faces:
        js = [v % SEG for v in f]
        js = [j + SEG if max(js) - j > SEG / 2 else j for j in js]
        out.uv.append([(j / SEG * 1.6 / size, -(v // SEG) / ROWS * 0.34 / size) for j, v in zip(js, f)])
    ring = out.points[ROWS * SEG:]
    for _ in range(3):
        ring = (np.roll(ring, 1, 0) + ring * 2 + np.roll(ring, -1, 0)) / 4
    ring = ring[::2]
    out = keep_uv(out, 0.6)
    weigh_cape(out)
    PARTS.append(out)
    # 下緣的布邊（多人時是每個玩家的顏色）
    hem = sweep('trim', ring, 0.0105, 6, True)
    weigh_cape(hem)
    PARTS.append(hem)
    return out


def weigh_cape(part):
    p = part.points
    part.weights = {}
    rest = np.ones(len(p))
    for side, s in (('left', 1), ('right', -1)):
        w = smooth(s * p[:, 0], 0.13, 0.31) * 0.62
        part.weights[f'{side}Arm'] = w
        rest = rest - w
    part.weights['chest'] = rest


def build_hood():
    """兜帽：下面攤在肩上，往上收成拱形，帽尖往後垂；裡面一層暗的內襯，開口一圈布邊"""
    def gap(half):
        return (half, 2 * math.pi - half)
    pi = math.pi
    rings = [
        {'y': -0.15, 'rx': 0.172, 'rz': 0.15, 'z': -0.03, 'arc': gap(pi * 0.3)}, {'y': -0.11, 'rx': 0.163, 'rz': 0.15, 'z': -0.032, 'arc': gap(pi * 0.31)}, {'y': -0.06, 'rx': 0.142, 'rz': 0.145, 'z': -0.03, 'arc': gap(pi * 0.33)},
        {'y': 0.0, 'rx': 0.126, 'rz': 0.14, 'z': -0.024, 'arc': gap(pi * 0.33)}, {'y': 0.06, 'rx': 0.119, 'rz': 0.136, 'z': -0.02, 'arc': gap(pi * 0.32)}, {'y': 0.12, 'rx': 0.117, 'rz': 0.134, 'z': -0.02, 'arc': gap(pi * 0.28)},
        {'y': 0.175, 'rx': 0.113, 'rz': 0.13, 'z': -0.024, 'arc': gap(pi * 0.2)}, {'y': 0.217, 'rx': 0.1, 'rz': 0.12, 'z': -0.03, 'arc': gap(pi * 0.11)}, {'y': 0.25, 'rx': 0.078, 'rz': 0.1, 'z': -0.042, 'arc': gap(pi * 0.04)},
        {'y': 0.272, 'rx': 0.045, 'rz': 0.066, 'z': -0.064, 'arc': gap(0.02)}, {'y': 0.277, 'rx': 0.0005, 'rz': 0.0005, 'z': -0.098, 'arc': gap(0.02)},
    ]

    def warp(p, th, t):
        front = float(smooth(math.cos(th), -0.2, 0.5))
        back = max(0, -math.cos(th))
        p[2] += front * 0.02 * (1 - t * 0.4) - back ** 2 * 0.03 * math.exp(-((t - 0.72) / 0.22) ** 2)  # 帽尖往後
        p[1] -= back * (1 - t) ** 3 * 0.05
        # 皺褶：脖子後面橫的幾道、兩側從帽尖往下的斜褶
        fold = 0.006 * math.sin(p[1] * 95 + 2.2 * abs(math.sin(th))) * back * math.exp(-((p[1] + 0.02) / 0.075) ** 2)
        fold += 0.0045 * math.sin(th * 9 + p[1] * 22) * (1 - t) ** 0.7 * (1 - front * 0.6)
        out = np.array([math.sin(th), 0, math.cos(th)])
        return p + out * fold

    at = np.eye(4)
    at[1, 3] = 1.55
    dense = []
    ys = np.array([r['y'] for r in rings])
    for k in range(41):
        f = k / 40 * (len(rings) - 1)
        row = {}
        for key in ('y', 'rx', 'rz', 'z'):
            row[key] = float(curve([[r[key], 0, 0] for r in rings], 41)[k][0])
        arcs = curve([[r['arc'][0], 0, 0] for r in rings], 41)[k][0]
        row['arc'] = gap(max(0.004, arcs))
        dense.append(row)
    shell = loft('cloak', dense, 52, at, closed=False, warp=warp, arc=(0, 2 * pi))
    cols = 53
    thick = Part('inner', shell.points - shell.normals() * 0.007, [f[::-1] for f in shell.faces])
    uv = [[(v % cols / 52 * 0.75 / 0.28, v // cols / 40 * 0.5 / 0.28) for v in f] for f in shell.faces]
    shell.uv = uv
    thick.uv = [u[::-1] for u in uv]
    for p in (keep_uv(shell, 0.7), keep_uv(thick, 0.25)):
        weigh_hood(p)
        PARTS.append(p)
    rows = len(dense)
    mid = (shell.points + thick.points) / 2
    left = [mid[i * cols] for i in range(rows)]
    right = [mid[i * cols + 52] for i in range(rows)]
    path = np.array(left[:-4] + right[:-4][::-1])
    rim = sweep('trim', curve(path, 70), 0.0098, 7)
    weigh_hood(rim)
    PARTS.append(rim)
    # 下緣的厚度
    hem = sweep('cloak', [mid[j] for j in range(cols)], 0.0055, 5)
    weigh_hood(hem)
    PARTS.append(hem)


def weigh_hood(part):
    y = part.points[:, 1]
    head = smooth(y, 1.43, 1.56)
    low = 1 - smooth(y, 1.38, 1.47)
    part.weights = {'head': head, 'neck': (1 - head) * (1 - low), 'chest': (1 - head) * low}


def build_belt(tunic):
    """腰繩（兩股絞在一起、打結、垂下兩條）、斜背帶、皮包"""
    at = np.array([0, 0.98, 0])
    for strand in range(2):
        path = []
        for k in range(110):
            a = 2 * math.pi * k / 110
            tw = a * 17 + strand * math.pi
            path.append(at + [math.sin(a) * (0.193 + math.cos(tw) * 0.0075), math.sin(tw) * 0.0075, math.cos(a) * (0.149 + math.cos(tw) * 0.0075)])
        PARTS.append(sweep('rope', path, 0.0078, 5, True).rigid('hips'))
    knot = at + [math.sin(0.45) * 0.2, 0, math.cos(0.45) * 0.157]
    loop = [knot + [0.018 * math.sin(a) * (1 + 0.3 * math.cos(2 * a)), 0.017 * math.sin(2 * a), 0.006 + 0.008 * math.cos(3 * a)] for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]
    PARTS.append(sweep('rope', loop, 0.0082, 6, True).rigid('hips'))
    for dx, length, sway in ((0.011, 0.3, 0.018), (-0.013, 0.24, -0.014)):
        start = knot + [dx, -0.008, 0.008]
        path = curve([start, start + [sway * 0.3, -length * 0.35, 0.028], start + [sway, -length * 0.7, 0.048], start + [sway * 1.2, -length, 0.056]], 16)
        tail = sweep('rope', path, 0.0078, 6)
        down = smooth(-tail.points[:, 1], -0.93, -0.8)
        tail.weights = {'hips': 1 - down, 'robeFront': down}
        PARTS.append(tail)
        end = path[-1]
        ball = [end + [0.0075 * math.sin(a), 0.007 * math.sin(2 * a), 0.0075 * math.cos(a)] for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
        PARTS.append(sweep('rope', ball, 0.0072, 5, True).rigid('robeFront'))

    # 斜背帶：右肩 → 左腰，貼著長袍的表面
    me = tunic.mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    tree = BVHTree.FromBMesh(bm)
    path, out = [], []
    for k in range(72):
        a = 2 * math.pi * k / 72
        c = np.array([0, 1.25, 0])
        way = rot('z', -0.66) @ np.array([math.sin(a), 0, math.cos(a)])
        hit = tree.ray_cast(Vector(to_blender(c + way * 0.6)), Vector(to_blender(-way)))
        p = to_game(np.array(hit[0])) if hit[0] else c + way * 0.18
        path.append(p + way * 0.005)
        out.append(way)
    path = np.array(path)
    for _ in range(4):
        path = (np.roll(path, 1, 0) + path * 2 + np.roll(path, -1, 0)) / 4
    path += np.array(out) * 0.004
    strap = sweep('strap', path, 0.019, 8, True, 0.16, np.array(out))
    weigh_tunic(strap)
    for side in ('left', 'right'):  # 背帶跟著身體，不跟手臂
        strap.weights['chest'] = strap.weights['chest'] + strap.weights.pop(f'{side}Arm') + strap.weights.pop(f'{side}Sleeve')
    PARTS.append(strap)
    bm.free()

    # 皮包：圓角的盒子，底部鼓一點；蓋子蓋過來、扣帶、扣環
    frame = np.eye(4)
    frame[:3, :3] = rot('y', 0.5) @ rot('z', 0.1)
    frame[:3, 3] = [0.222, 0.84, -0.105]  # 左後方：手垂下來才不會穿進去

    def box(key, size, center, level=2, bulge=0.0):
        sx, sy, sz = np.array(size) / 2
        pts = [[x, y, z] for x in (-sx, sx) for y in (-sy, sy) for z in (-sz, sz)]
        part = Part(key, pts, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
        part = modified(part, ('BEVEL', {'width': min(sx, sy, sz) * 0.55, 'segments': 3, 'limit_method': 'NONE'}), ('SUBSURF', {'levels': level, 'subdivision_type': 'SIMPLE'}))
        if bulge:
            k = part.points
            part.points = k * (1 + bulge * np.stack([1 - smooth(k[:, 1], -sy, sy * 0.6), np.zeros(len(k)), np.zeros(len(k))], 1))
        part.points = (part.points + center) @ frame[:3, :3].T + frame[:3, 3]
        size = 0.2
        q = (part.points - frame[:3, 3]) @ frame[:3, :3]
        part.uv = [[(q[v][2] / size + q[v][0] / size, q[v][1] / size) for v in f] for f in part.faces]
        return part.rigid('hips')

    bag = box('leather', (0.07, 0.19, 0.225), (0, -0.01, 0), 1, 0.3)
    bag.points += bag.normals() * (0.003 * noise(bag.points, 60, 8))[:, None]
    PARTS.append(bag)
    rows = curve([[-0.036, 0.055, 0], [-0.028, 0.092, 0], [0.004, 0.098, 0], [0.037, 0.082, 0], [0.047, 0.03, 0], [0.049, -0.018, 0], [0.047, -0.045, 0]], 16)
    pts, fs = [], []
    for i, r in enumerate(rows):
        t = i / 15
        for j in range(13):
            u = j / 12 * 2 - 1
            half = 0.118 - 0.02 * smooth(t, 0.75, 1)
            drop_y = -0.018 * (1 - u * u) * smooth(t, 0.7, 1)
            pts.append([r[0] - 0.004 * abs(u) ** 6, r[1] + drop_y - 0.004 * abs(u) ** 6, u * half])
    for i in range(15):
        for j in range(12):
            a = i * 13 + j
            fs.append((a, a + 1, a + 14, a + 13))
    flap = modified(Part('leather', np.array(pts), fs), ('SOLIDIFY', {'thickness': 0.005, 'offset': 1}))
    q = flap.points.copy()
    flap.uv = [[(q[v][2] / 0.2, (q[v][1] - q[v][0]) / 0.2) for v in f] for f in flap.faces]
    flap.points = flap.points @ frame[:3, :3].T + frame[:3, 3]
    PARTS.append(flap.rigid('hips'))
    PARTS.append(box('strap', (0.005, 0.085, 0.02), (0.055, -0.04, 0), 0))
    ring = [np.array([0.058, -0.052 + 0.014 * math.sin(a), 0.0155 * math.cos(a)]) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)]
    PARTS.append(sweep('metal', np.array(ring) @ frame[:3, :3].T + frame[:3, 3], 0.0027, 6, True).rigid('hips'))


def build_legs():
    """褲子、靴子（左腳做好鏡射）：靴筒在腳踝有橫的皺褶，靴口反折，鞋底一片"""
    for_leg = []
    leg, foot = JOINTS['leftLeg'], JOINTS['leftFoot']
    trousers = loft('trousers', [
        {'y': 0.03, 'rx': 0.086, 'rz': 0.092}, {'y': -0.12, 'rx': 0.08, 'rz': 0.087, 'z': 0.004}, {'y': -0.28, 'rx': 0.069, 'rz': 0.073, 'z': 0.005}, {'y': -0.4, 'rx': 0.06, 'rz': 0.064, 'z': 0.005},
        {'y': -0.46, 'rx': 0.059, 'rz': 0.065, 'z': 0.006}, {'y': -0.53, 'rx': 0.058, 'rz': 0.062, 'z': -0.002}, {'y': -0.62, 'rx': 0.055, 'rz': 0.06, 'z': -0.01}, {'y': -0.66, 'rx': 0.05, 'rz': 0.054, 'z': -0.008},
    ], 20, leg, closed=False)
    trousers = modified(trousers, ('SUBSURF', {'levels': 1}))
    p, n = trousers.points, trousers.normals()
    knee = np.exp(-(((p[:, 1] - 0.45) / 0.07) ** 2))
    trousers.points = p + n * ((0.0022 + 0.003 * knee) * np.sin(p[:, 1] * 120 + 2 * noise(p, 22, 2)) + 0.003 * noise(p, 36, 3))[:, None]
    chain_weights(trousers, ['leftLeg', 'leftShin'], lambda q: -q[:, 1], [(-0.53, -0.41)])
    trousers.uv = cylinder_uv(trousers, [1] * len(trousers.faces), [None, lambda q: q - leg[:3, 3]], 0.3)
    for_leg.append(trousers)

    shaft = loft('boots', [
        {'y': 0.27, 'rx': 0.062, 'rz': 0.067, 'z': -0.006}, {'y': 0.2, 'rx': 0.059, 'rz': 0.065, 'z': -0.01}, {'y': 0.12, 'rx': 0.05, 'rz': 0.056, 'z': -0.012}, {'y': 0.05, 'rx': 0.044, 'rz': 0.052, 'z': -0.008},
        {'y': 0.0, 'rx': 0.044, 'rz': 0.056, 'z': -0.004}, {'y': -0.03, 'rx': 0.043, 'rz': 0.06, 'z': -0.002},
    ], 24, foot)
    along = np.eye(4)
    along[:3, :3] = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)  # 沿著 y 做，轉成往前（+z）
    along[:3, 3] = foot[:3, 3]
    shoe = loft('boots', [
        {'y': -0.072, 'rx': 0.02, 'rz': 0.02, 'z': 0.022}, {'y': -0.066, 'rx': 0.034, 'rz': 0.034, 'z': 0.016}, {'y': -0.045, 'rx': 0.041, 'rz': 0.044, 'z': 0.008}, {'y': 0.0, 'rx': 0.043, 'rz': 0.05, 'z': 0.004},
        {'y': 0.05, 'rx': 0.044, 'rz': 0.042, 'z': 0.012}, {'y': 0.1, 'rx': 0.05, 'rz': 0.032, 'z': 0.02, 'x': 0.002}, {'y': 0.145, 'rx': 0.052, 'rz': 0.027, 'z': 0.024, 'x': 0.002},
        {'y': 0.185, 'rx': 0.045, 'rz': 0.025, 'z': 0.026, 'x': -0.002}, {'y': 0.213, 'rx': 0.03, 'rz': 0.02, 'z': 0.028, 'x': -0.005}, {'y': 0.224, 'rx': 0.014, 'rz': 0.01, 'z': 0.03, 'x': -0.007},
    ], 24, along)
    boot = remeshed('boots', [shaft, shoe], 0.006, 8)
    p, n = boot.points, boot.normals()
    ankle = np.exp(-(((p[:, 1] - 0.095) / 0.035) ** 2))
    boot.points = p + n * (ankle * 0.0038 * np.sin(p[:, 1] * 230 + 1.6 * np.sin(np.arctan2(p[:, 0] - 0.1, p[:, 2]) * 2)) + 0.0016 * noise(p, 70, 5))[:, None]
    boot.points[:, 1] = np.maximum(boot.points[:, 1], 0.008)
    boot = drop(boot, boot.points[:, 1] > 0.3)
    boot = modified(boot, ('DECIMATE', {'ratio': 0.17}))
    chain_weights(boot, ['leftFoot', 'leftShin'], lambda q: q[:, 1], [(0.045, 0.105)])
    boot.uv = [[(boot.points[v][2] / 0.25 + boot.points[v][0] / 0.25, boot.points[v][1] / 0.25) for v in f] for f in boot.faces]
    for_leg.append(boot)
    cuff = loft('leather', [
        {'y': 0.212, 'rx': 0.066, 'rz': 0.072, 'z': -0.008}, {'y': 0.206, 'rx': 0.0705, 'rz': 0.077, 'z': -0.008}, {'y': 0.23, 'rx': 0.0715, 'rz': 0.078, 'z': -0.007}, {'y': 0.262, 'rx': 0.07, 'rz': 0.077, 'z': -0.006}, {'y': 0.272, 'rx': 0.066, 'rz': 0.072, 'z': -0.006}, {'y': 0.262, 'rx': 0.058, 'rz': 0.063, 'z': -0.006},
    ], 28, foot, closed=False, warp=lambda p, th, t: p + np.array([0, 0.007 * math.sin(th * 2 + 1) + 0.002 * math.sin(th * 5), 0]))
    cuff.faces = [f for f in cuff.faces]
    cuff.uv = cylinder_uv(cuff, [1] * len(cuff.faces), [None, lambda q: q - foot[:3, 3]], 0.2)
    for_leg.append(cuff.rigid('leftShin'))
    half = curve([[-0.005, 0, -0.078], [0.03, 0, -0.07], [0.047, 0, -0.03], [0.048, 0, 0.04], [0.058, 0, 0.12], [0.049, 0, 0.19], [0.022, 0, 0.226], [-0.014, 0, 0.23], [-0.038, 0, 0.205], [-0.05, 0, 0.14], [-0.046, 0, 0.05], [-0.046, 0, -0.03], [-0.032, 0, -0.07]], 36, True)
    n_pts = len(half)
    low = half + [0.1, 0.0005, 0]
    high = half + [0.1, 0.015, 0]
    sole = Part('sole', np.concatenate([low, high]), [(j, (j + 1) % n_pts, n_pts + (j + 1) % n_pts, n_pts + j) for j in range(n_pts)] + [tuple(range(n_pts))[::-1], tuple(range(n_pts, 2 * n_pts))])
    for_leg.append(sole.rigid('leftFoot'))
    for part in for_leg:
        PARTS.append(part)
        PARTS.append(mirrored(part))


tunic = build_tunic()
build_skirt()
build_cape(tunic)
build_hood()
build_belt(tunic)
build_legs()


# ── 陰影（AO）、組合、輸出 ───────────────────────────────────
for part in PARTS:
    print('PART', part.key, len(part.points), 'tris', sum(len(f) - 2 for f in part.faces))

everything = join('all', PARTS)
bm = bmesh.new()
bm.from_mesh(everything.mesh())
tree = BVHTree.FromBMesh(bm)
RAYS = 20
golden = math.pi * (3 - math.sqrt(5))
sphere = np.array([[math.cos(golden * k) * math.sqrt(1 - (1 - (k + 0.5) * 2 / (RAYS * 2)) ** 2), 1 - (k + 0.5) * 2 / (RAYS * 2), math.sin(golden * k) * math.sqrt(1 - (1 - (k + 0.5) * 2 / (RAYS * 2)) ** 2)] for k in range(RAYS * 2)])
for part in PARTS:
    n = part.normals()
    shade = np.ones(len(part.points))
    if part.key not in ('inner', 'eye'):
        for i, (p, m) in enumerate(zip(part.points, n)):
            ways = sphere[sphere @ m > 0.08]
            start = p + m * 0.004
            total = hit = 0.0
            for w in ways:
                k = w @ m
                total += k
                d = tree.ray_cast(Vector(to_blender(start)), Vector(to_blender(w)), 0.16)[3]
                if d is not None:
                    hit += k * (1 - d / 0.16) ** 0.6
            shade[i] = 1 - 0.85 * hit / max(total, 1e-6)
    part.shade = np.clip(shade, 0.2, 1)
bm.free()

armature = bpy.data.armatures.new('rig')
rig = add_object(armature, 'rig')
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
for name, m in JOINTS.items():
    b = armature.edit_bones.new(name)
    head = to_blender(m[:3, 3])
    b.head = head
    b.tail = head + to_blender(-m[:3, 1]) * 0.05
bpy.ops.object.mode_set(mode='OBJECT')

objects = []
triangles = 0
for key in COLORS:
    group = [p for p in PARTS if p.key == key]
    if not group:
        continue
    whole = join(key, group)
    me = whole.mesh(key)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    obj = add_object(me, key)
    layer = me.uv_layers.new(name='UVMap')
    color = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    at = face_at = 0
    loops = []
    for part in group:
        total = sum(part.weights.values())
        for name, w in part.weights.items():
            g = obj.vertex_groups.get(name) or obj.vertex_groups.new(name=name)
            w = w / total
            for i in np.nonzero(w > 0.004)[0]:
                g.add([int(i) + at], float(w[i]), 'REPLACE')
        gain = SKIN_GAIN if key == 'skin' else 1
        rgb = np.ones((len(part.points), 3)) * part.shade[:, None] * (1 if part.tint is None else part.tint)
        for i, c in enumerate(rgb):
            color.data[i + at].color = (*np.clip(c / gain, 0, 1), 1)
        for f, face in enumerate(part.faces):
            loops += part.uv[f] if part.uv else [(part.points[v][0] * 4, part.points[v][1] * 4) for v in face]
        at += len(part.points)
    layer.data.foreach_set('uv', np.array(loops, float).ravel())
    me.color_attributes.active_color = color
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    triangles += len(bm.faces)
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new(key)
    c = COLORS[key]
    rgb = [((c >> k & 255) / 255) ** 2.2 for k in (16, 8, 0)]
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    attribute = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    attribute.layer_name = 'Color'
    mix = mat.node_tree.nodes.new('ShaderNodeVectorMath')
    mix.operation = 'MULTIPLY'
    mix.inputs[1].default_value = rgb
    mat.node_tree.links.new(attribute.outputs[0], mix.inputs[0])
    mat.node_tree.links.new(mix.outputs[0], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.8
    me.materials.append(mat)
    obj.modifiers.new('rig', 'ARMATURE').object = rig
    obj.parent = rig
    objects.append(obj)
print('TRIANGLES', triangles)

META['bind'] = {name: [round(float(v), 6) for v in m.T.ravel()] for name, m in JOINTS.items()}  # three.js 的順序（一欄一欄）
rig['explorer'] = json.dumps(META, default=lambda v: round(float(v), 6))

if SHOTS:
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in scene.render.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 620, 900
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.45, 0.42, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 1.1
    scene.world = world
    for at, power in (((1.6, -2.2, 2.4), 130), ((-2, -1, 1.5), 40), ((0.5, 2.4, 2.2), 70)):
        light = bpy.data.lights.new('l', 'POINT')
        light.energy, light.shadow_soft_size = power, 0.3
        lamp = bpy.data.objects.new('l', light)
        lamp.location = at
        scene.collection.objects.link(lamp)
    data = bpy.data.cameras.new('c')
    camera = bpy.data.objects.new('c', data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    data.type = 'ORTHO'
    for name, at, to, size in (('front', (0, -4, 1.0), (0, 0, 0.9), 1.95), ('side', (4, -0.6, 1.1), (0, 0, 0.9), 1.95), ('back', (-1.4, 4, 1.4), (0, 0, 0.9), 1.95), ('face', (0.9, -3, 1.75), (0, 0, 1.62), 0.5), ('hand', (2.6, -1.6, 1.2), (0.58, 0, 0.98), 0.42), ('palm', (-1.2, -2.4, 0.4), (0.58, 0, 0.98), 0.42)):
        camera.location = at
        camera.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
        data.ortho_scale = size
        scene.render.filepath = os.path.join(SHOTS, f'x_{name}.png')
        bpy.ops.render.render(write_still=True)

bpy.ops.object.select_all(action='DESELECT')
for o in [rig, *objects]:
    o.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_animations=False, export_extras=True, export_yup=True, export_vertex_color='ACTIVE', export_all_influences=False, export_influence_nb=4, export_def_bones=False)
print('SAVED', OUT, os.path.getsize(OUT))
