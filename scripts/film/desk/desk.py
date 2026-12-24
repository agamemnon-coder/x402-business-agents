"""One night, one table: the desk of the film, built and lit from nothing in Blender's Cycles (pip install bpy scipy).
One unit is 10 cm. Every shot is a function: it puts its things on the desk and says where the camera is at time t.
Run: python desk.py <textures dir> <shot> <out.png> [--size 1920x1080] [--samples 128] [--t 0] | --frames 0:105 --fps 30"""
import json, math, os, sys, time
import bpy, numpy as np
from mathutils import Matrix, Vector
from scipy.ndimage import gaussian_filter, map_coordinates

A = sys.argv[1:]; TEX, SHOT, OUT = A[0], A[1], A[2]
opt = lambda n, d: A[A.index("--" + n) + 1] if "--" + n in A else d
W, H = map(int, opt("size", "1920x1080").split("x")); SAMPLES = int(opt("samples", "128")); FPS = float(opt("fps", "30"))
lerp = lambda a, b, k: a + (b - a) * k
seg = lambda t, a, b: min(1, max(0, (t - a) / (b - a)))
io = lambda k: k * k * (3 - 2 * k)
srgb = lambda h: tuple(((c / 12.92) if c <= .04045 else ((c + .055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))) + (1,)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; COL = S.collection; TAU = math.tau

# ---- Materials ----
class Nodes:
    """A small way to write a material down: n.add('ShaderNodeX', input=value or socket, ...) gives the node."""
    def __init__(s, name):
        s.m = bpy.data.materials.new(name); s.m.use_nodes = True; s.t = s.m.node_tree; s.t.nodes.clear(); s.out = s.t.nodes.new("ShaderNodeOutputMaterial")
    def add(s, kind, props=None, **inp):
        n = s.t.nodes.new(kind)
        for k, v in (props or {}).items(): setattr(n, k, v)
        for k, v in inp.items():
            i = n.inputs[int(k[1:])] if k[0] == "i" and k[1:].isdigit() else n.inputs[k.replace("_", " ")]
            if isinstance(v, bpy.types.NodeSocket): s.t.links.new(v, i)
            else: i.default_value = v
        return n
    def math(s, op, a, b=0., clamp=False): return s.add("ShaderNodeMath", {"operation": op, "use_clamp": clamp}, i0=a, i1=b).outputs[0]
    def mix(s, k, a, b): n = s.add("ShaderNodeMix", {"data_type": "RGBA"}, i0=k, i6=a, i7=b); return n.outputs[2]
    def ramp(s, v, *stops):
        n = s.add("ShaderNodeValToRGB", Fac=v); e = n.color_ramp.elements
        while len(e) < len(stops): e.new(.5)
        for x, (p, c) in zip(e, stops): x.position = p; x.color = c if len(c) == 4 else (*c, 1)
        return n.outputs[0]
    def image(s, name, vec=None, raw=False, ext="CLIP"):
        i = bpy.data.images.load(os.path.join(TEX, name + ".png"), check_existing=True)
        if raw: i.colorspace_settings.name = "Non-Color"
        n = s.add("ShaderNodeTexImage", {"image": i, "extension": ext, "interpolation": "Cubic"}, **({"Vector": vec} if vec else {})); return n
    def bump(s, h, dist, strength=1., normal=None): return s.add("ShaderNodeBump", Height=h, Distance=dist, Strength=strength, **({"Normal": normal} if normal else {})).outputs[0]
    def surface(s, shader): s.t.links.new(shader.outputs[0] if hasattr(shader, "outputs") else shader, s.out.inputs[0]); return s.m

def paper(name, tint="#f3f1ea", red=None):
    """Paper: fibre you see when the lamp skims it, toner that lies on top and shines a little, light that comes through."""
    if name == "bill": # the one that comes to the camera: its fibre shows only when it is near
        n = Nodes("paper-bill"); im = n.image(name, n.add("ShaderNodeTexCoord").outputs["UV"], ext="EXTEND"); ob = n.add("ShaderNodeTexCoord").outputs["Object"]; h = n.math("ADD", n.math("MULTIPLY", n.add("ShaderNodeTexNoise", Vector=ob, Scale=9., Detail=3.).outputs[0], 6.), n.add("ShaderNodeTexNoise", Vector=ob, Scale=95., Detail=7., Roughness=.7).outputs[0])
        g = lambda v: (lerp(1, v, NEAR[0]),) * 3; up_ = n.ramp(n.add("ShaderNodeSeparateXYZ", Vector=n.add("ShaderNodeTexCoord").outputs["UV"]).outputs[1], (.36, g(1.)), (.56, g(.50)), (.78, g(.20))) # its far end lies in the shade, as in the next shot
        return n.surface(n.add("ShaderNodeBsdfPrincipled", Base_Color=n.add("ShaderNodeMix", {"data_type": "RGBA", "blend_type": "MULTIPLY"}, i0=1., i6=im.outputs[0], i7=up_).outputs[2], Roughness=.82, Specular_IOR_Level=.25, Normal=n.add("ShaderNodeBump", Strength=.45 * NEAR[0], Distance=.0045, Height=h).outputs[0]))
    if SHOT in FAR: # seen from a metre and more, in motion: the print and the light through it, no fibre
        n = Nodes("paper-" + name); im = n.image(name, n.add("ShaderNodeTexCoord").outputs["UV"], ext="EXTEND"); t_ = srgb(tint); front = n.add("ShaderNodeMix", {"data_type": "RGBA", "blend_type": "MULTIPLY"}, i0=1., i6=im.outputs[0], i7=t_).outputs[2]
        c = n.mix(n.add("ShaderNodeNewGeometry").outputs["Backfacing"], front, t_); return n.surface(n.add("ShaderNodeMixShader", i0=.16, i1=n.add("ShaderNodeBsdfPrincipled", Base_Color=c, Roughness=.7, Specular_IOR_Level=.35).outputs[0], i2=n.add("ShaderNodeBsdfTranslucent", Color=c).outputs[0]))
    n = Nodes("paper-" + name); uv = n.add("ShaderNodeTexCoord"); im = n.image(name, uv.outputs["UV"], ext="EXTEND"); obj = uv.outputs["Object"]
    fib = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=obj, Scale=(1, 3.2, 1)).outputs[0], Scale=95., Detail=9., Roughness=.72, Distortion=1.3).outputs[0]
    tooth = n.add("ShaderNodeTexNoise", Vector=obj, Scale=420., Detail=4., Roughness=.65).outputs[0]; cloud = n.add("ShaderNodeTexNoise", Vector=obj, Scale=2.2, Detail=5.).outputs[0]
    ink = n.math("SUBTRACT", 1., n.add("ShaderNodeRGBToBW", Color=im.outputs[0]).outputs[0], True)
    ragged = n.math("MULTIPLY", ink, n.ramp(tooth, (.25, (.72,) * 3), (.55, (1,) * 3))); base = n.mix(n.ramp(fib, (.3, (0, 0, 0)), (.75, (1, 1, 1))), tuple(c * .86 for c in srgb(tint)[:3]) + (1,), srgb(tint))
    base = n.mix(n.ramp(cloud, (.3, (0, 0, 0)), (.7, (.35, .35, .35))), base, tuple(c * .84 for c in srgb(tint)[:3]) + (1,))
    printed = n.add("ShaderNodeMix", {"data_type": "RGBA", "blend_type": "MULTIPLY"}, i0=1., i6=base, i7=n.mix(ragged, (1, 1, 1, 1), im.outputs[0])).outputs[2]
    back = n.mix(n.math("MULTIPLY", ink, .10), base, (.25, .27, .3, 1)); side = n.add("ShaderNodeNewGeometry").outputs["Backfacing"]; col = n.mix(side, printed, back)
    h = n.math("ADD", n.math("MULTIPLY", fib, 1.), n.math("ADD", n.math("MULTIPLY", tooth, .35), n.math("MULTIPLY", ink, .42)))
    nrm = n.bump(h, .0024, 1.); bs = n.add("ShaderNodeBsdfPrincipled", Base_Color=col, Roughness=n.math("SUBTRACT", .78, n.math("MULTIPLY", ragged, .34)), Normal=nrm, Specular_IOR_Level=n.math("SUBTRACT", .42, n.math("MULTIPLY", ragged, .2)))
    through = n.add("ShaderNodeBsdfTranslucent", Color=n.mix(.55, printed, (1, .96, .9, 1)), Normal=nrm); return n.surface(n.add("ShaderNodeMixShader", i0=.16, i1=bs.outputs[0], i2=through.outputs[0]))

def metal(name, col, rough=.28, brush=None, aniso=0., coat=0.):
    n = Nodes(name); kw = {}
    if brush: # the marks of the brush, very long in one direction
        v = n.add("ShaderNodeMapping", Vector=n.add("ShaderNodeTexCoord").outputs["Object"], Scale=brush).outputs[0]; s_ = n.add("ShaderNodeTexNoise", Vector=v, Scale=6., Detail=7., Roughness=.7).outputs[0]
        kw["Normal"] = n.bump(s_, .002, .35); rough = n.math("ADD", rough - .09, n.math("MULTIPLY", s_, .2))
    return n.surface(n.add("ShaderNodeBsdfPrincipled", Base_Color=srgb(col), Metallic=1., Roughness=rough, Anisotropic=aniso, Coat_Weight=coat, **kw))
def plain(name, col, rough=.4, coat=0., spec=.5): n = Nodes(name); return n.surface(n.add("ShaderNodeBsdfPrincipled", Base_Color=srgb(col), Roughness=rough, Coat_Weight=coat, Coat_Roughness=.03, Specular_IOR_Level=spec))
def light_mat(name, col, power): n = Nodes(name); return n.surface(n.add("ShaderNodeEmission", Color=srgb(col), Strength=power))

def wood(words=0., at=(0, 0), size=(1, 1)):
    """Smoked oak, oiled. words: how far the end's words stand in it, as metal let into the wood."""
    n = Nodes("wood"); g = n.add("ShaderNodeTexCoord").outputs["Object"]
    warp = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=g, Scale=(.10, .55, 1)).outputs[0], Scale=1.6, Detail=3.).outputs[0]
    y = n.add("ShaderNodeSeparateXYZ", Vector=g); yy = n.math("ADD", y.outputs[1], n.math("MULTIPLY", warp, .8)); bent = n.add("ShaderNodeCombineXYZ", X=n.math("MULTIPLY", y.outputs[0], .16), Y=yy, Z=0.).outputs[0]
    rings = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=bent, Scale=(.5, 5.5, 1)).outputs[0], Scale=1.7, Detail=8., Roughness=.62).outputs[0]
    pores = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=bent, Scale=(3.4, 74, 1)).outputs[0], Scale=1.5, Detail=4., Roughness=.6).outputs[0]
    pit = n.ramp(pores, (.36, (0, 0, 0)), (.50, (1, 1, 1))); col = n.ramp(rings, (.25, srgb("#211a17")), (.48, srgb("#2f2621")), (.62, srgb("#2a221e")), (.82, srgb("#382d27")))
    col = n.mix(n.math("SUBTRACT", 1., pit), col, srgb("#0c0a0a")); h = n.math("ADD", n.math("MULTIPLY", pit, 1.), n.math("MULTIPLY", rings, .5))
    smear = n.add("ShaderNodeTexNoise", Vector=g, Scale=.9, Detail=6.).outputs[0]; rough = n.math("ADD", .30, n.math("ADD", n.math("MULTIPLY", smear, .22), n.math("MULTIPLY", n.math("SUBTRACT", 1., pit), .25)))
    table = n.add("ShaderNodeBsdfPrincipled", Base_Color=col, Roughness=rough, Normal=n.bump(h, .0014, .35), Specular_IOR_Level=.45)
    if words <= 0: return n.surface(table)
    uv = n.add("ShaderNodeMapping", Vector=g, Location=(-at[0] / size[0] + .5, -at[1] / size[1] + .5, 0), Scale=(1 / size[0], 1 / size[1], 1)).outputs[0]
    im = n.image("end", uv, raw=True); c = n.add("ShaderNodeSeparateColor", Color=im.outputs[0]); r, gr, bl = c.outputs[:3]; any_ = n.math("ADD", n.math("ADD", r, gr), bl, True)
    fine = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=g, Scale=(2, 160, 1)).outputs[0], Scale=2., Detail=5.).outputs[0]
    mcol = n.mix(gr, n.mix(bl, srgb("#f2f6f7"), srgb("#e8a94a")), srgb("#3fd0bf")); set_ = n.add("ShaderNodeBsdfPrincipled", Base_Color=mcol, Metallic=.86, Roughness=n.math("ADD", .30, n.math("MULTIPLY", fine, .14)), Normal=n.bump(any_, .003, .5), Emission_Color=mcol, Emission_Strength=.10 * words)
    return n.surface(n.add("ShaderNodeMixShader", i0=n.math("MULTIPLY", any_, words), i1=table.outputs[0], i2=set_.outputs[0]))

# ---- Shapes ----
def mesh(name, verts, faces, mat, uvs=None, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float, v)) for v in verts], [], faces); me.update()
    if uvs is not None:
        l = me.uv_layers.new(); idx = np.empty(len(me.loops), int); me.loops.foreach_get("vertex_index", idx); l.data.foreach_set("uv", np.asarray(uvs, dtype=np.float32)[idx].ravel())
    if smooth: me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me); COL.objects.link(o)
    if mat: me.materials.append(mat)
    return o
def grid(nx, ny): return [(j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i) for j in range(ny - 1) for i in range(nx - 1)]
def sheet(name, mat, w, h, z=None, pts=None, n=(43, 61), thick=.0022):
    """A sheet of paper, its middle at 0. z: heights (ny, nx), or pts: every point."""
    nx, ny = n; X, Y = np.meshgrid(np.linspace(-.5, .5, nx), np.linspace(-.5, .5, ny)); uv = np.stack([X + .5, Y + .5], -1).reshape(-1, 2)
    P = pts.reshape(-1, 3) if pts is not None else np.stack([X * w, Y * h, np.zeros_like(X) if z is None else z], -1).reshape(-1, 3); o = mesh(name, P, grid(nx, ny), mat, uv); m = o.modifiers.new("t", "SOLIDIFY"); m.thickness = thick; m.offset = -1; return o
def lathe(name, prof, mat, n=96, axis="Z"):
    """prof: (along, radius)."""
    P = [(r * math.cos(a), r * math.sin(a), z) for z, r in prof for a in np.linspace(0, TAU, n, endpoint=False)]; F = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(prof) - 1) for i in range(n)]
    if axis == "X": P = [(z, x, y) for x, y, z in P]
    return mesh(name, P, F, mat)
def tube(name, pts, r, mat, cyclic=False, res=6, radii=None):
    c = bpy.data.curves.new(name, "CURVE"); c.dimensions = "3D"; c.bevel_depth = r; c.bevel_resolution = res; c.use_fill_caps = True
    for k, line in enumerate(pts if isinstance(pts, list) else [pts]):
        s = c.splines.new("POLY"); s.points.add(len(line) - 1); s.points.foreach_set("co", np.c_[line, np.ones(len(line))].astype(np.float32).ravel()); s.use_cyclic_u = cyclic; s.use_smooth = True
        if radii is not None: s.points.foreach_set("radius", np.asarray(radii[k], dtype=np.float32))
    o = bpy.data.objects.new(name, c); COL.objects.link(o); c.materials.append(mat); return o
def place(o, loc=(0, 0, 0), rot=(0, 0, 0), scale=None):
    o.location = loc; o.rotation_euler = rot
    if scale: o.scale = (scale,) * 3
    return o
def group(objs, loc, rot=(0, 0, 0), mat=None):
    e = bpy.data.objects.new("g", None); COL.objects.link(e)
    for o in objs: o.parent = e
    e.location = loc; e.rotation_euler = rot
    if mat: e.matrix_world = mat
    return e
def rounded(w, h, r, n=14): return [(sx * (w / 2 - r) + r * math.cos(a0 + a), sy * (h / 2 - r) + r * math.sin(a0 + a)) for sx, sy, a0 in ((1, 1, 0), (-1, 1, TAU / 4), (-1, -1, TAU / 2), (1, -1, TAU * 3 / 4)) for a in np.linspace(0, TAU / 4, n)]

# ---- The things ----
FAR = {"take"}; LOOKS = ["b0", "b1", "b2", "b3", "b4", "b5", "b6"]; TILL = ["r0", "r1", "r2"]; MATS = {}; NEAR = [0.]
TINT = {"b2": "#ece9dc", "b5": "#efe9d6", "b3": "#f4f2ee", "b0": "#f1eee4", "r0": "#eef0ee", "r1": "#eef0ee", "r2": "#e9ebea"}
def pm(k): return MATS.setdefault(k, None) or MATS.__setitem__(k, paper(k, TINT.get(k, "#f3f1ea"))) or MATS[k]
SIZE = lambda k: (.80, 1.70) if k[0] == "r" else (2.10, 2.97)

class Pile:
    """Sheets that really lie on one another: each one falls on the heights of those under it, and bends a little over their edges."""
    def __init__(s, c, r=3.4, q=.02): s.c, s.r, s.q = c, r, q; s.n = int(2 * r / q); s.h = np.zeros((s.n, s.n)); s.top = []
    def add(s, k, x, y, rz, curl=(0, 0, 0), wave=0., rng=None, hang=1.):
        w, h = SIZE(k); nx, ny = (43, 61) if w > 1 else (25, 61); X, Y = np.meshgrid(np.linspace(-.5, .5, nx) * w, np.linspace(-.5, .5, ny) * h); ca, sa = math.cos(rz), math.sin(rz); gx, gy = x + X * ca - Y * sa, y + X * sa + Y * ca
        at = lambda u: (u + s.r) / s.q; under = map_coordinates(s.h, [at(gy), at(gx)], order=1, mode="constant"); z = under.copy()
        for _ in range(40): z = np.maximum(under, gaussian_filter(z, 4.6 * hang, mode="nearest"))
        z = gaussian_filter(z, 1.6, mode="nearest") + .0045; cx, cy, a = curl # one corner or edge stands up
        if a: d = np.clip((X / w * cx * 2 + Y / h * cy * 2) / (abs(cx) + abs(cy)), 0, 1); z += a * np.clip((d - .35) / .65, 0, 1) ** 2
        if wave: z += wave * (1 + np.sin(X * 2.1 / w * 2 + 3 * wave * 40) * np.cos(Y * 2.6 / h * 2 + wave * 90)) / 2
        o = sheet(f"s-{k}", pm(k), w, h, z, n=(nx, ny)); place(o, (s.c[0] + x, s.c[1] + y, .002), (0, 0, rz)); s.top.append((k, x, y, rz, float(z.mean()), o))
        U, V = np.meshgrid((np.arange(s.n) * s.q - s.r), (np.arange(s.n) * s.q - s.r)); lx, ly = (U - x) * ca + (V - y) * sa, -(U - x) * sa + (V - y) * ca; ins = (np.abs(lx) < w / 2) & (np.abs(ly) < h / 2); zz = map_coordinates(z, [(ly[ins] / h + .5) * (ny - 1), (lx[ins] / w + .5) * (nx - 1)], order=1); s.h[ins] = np.maximum(s.h[ins], zz); return o
def messy(c, n=46, seed=7, top=None):
    r = np.random.default_rng(seed); p = Pile(c)
    for i in range(n):
        k = LOOKS[r.integers(7)]; m = .10 + .34 * (i / n) ** 1.6; e = r.random() < .5
        p.add(k, r.normal(0, m), r.normal(0, m), r.normal(0, .05 + .30 * (i / n)) + (math.pi if r.random() < .12 else 0), curl=(r.choice([-1, 1]), r.choice([-1, 0, 1]), r.uniform(.02, .16) if e else 0), wave=r.uniform(0, .035))
        if i > n * .45 and r.random() < .22: p.add(TILL[r.integers(3)], r.normal(0, .7), r.normal(0, .9), r.uniform(-1.4, 1.4), curl=(0, r.choice([-1, 1]), r.uniform(.12, .34)), wave=.01)
    for a in top or []: p.add(*a[0], **a[1])
    return p

def desk(words=0., at=(0, 0), size=(1, 1)):
    o = mesh("desk", [(-11, -7, 0), (11, -7, 0), (11, 5.2, 0), (-11, 5.2, 0), (-11, -7, -.45), (11, -7, -.45), (11, 5.2, -.45), (-11, 5.2, -.45)], [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], wood(words, at, size), smooth=False); b = o.modifiers.new("b", "BEVEL"); b.width = .03; b.segments = 3; return o
def lamp(base=(-3.4, 2.2), head=(-1.5, 1.0, 5.0), aim=(0, 0, 0), power=900, on=True, col=(1, .86, .70), blend=.55, angle=78, solid=True):
    """A plain desk lamp of brushed metal. The light is a real disc in the shade, so its shadows are soft where they should be."""
    hd, d = Vector(head), (Vector(aim) - Vector(head)).normalized(); q = d.to_track_quat("-Z", "Y"); M = Matrix.Translation(hd) @ q.to_matrix().to_4x4()
    if solid:
        m = metal("lamp", "#8d979e", .34, brush=(1, 1, 60)); dark = metal("lamp-dark", "#2a3238", .4); inner = plain("lamp-in", "#dfe3e2", .5)
        shade = lathe("shade", [(.62, .05), (.62, .17), (.55, .24), (.40, .34), (-.12, .78), (-.16, .80), (-.16, .775), (-.12, .755), (.38, .31), (.52, .2)], m); shade.data.materials.append(inner)
        for p in shade.data.polygons: p.material_index = 1 if p.index // 96 >= 6 else 0
        cap = lathe("cap", [(.60, .0), (.60, .08), (.78, .08), (.80, .06), (.80, 0)], dark); bulb = lathe("bulb", [(-.02 + .17 * math.cos(a), .001 + .17 * math.sin(a)) for a in np.linspace(math.pi, 0, 20)], light_mat("bulb", "#ffe3bf", 26 if on else 0) if on else plain("bulb0", "#e9ecec", .2)); group([shade, cap, bulb], (0, 0, 0), mat=M)
        b = Vector((*base, 0)); up = b + Vector((0, 0, .25)); kn = Vector((base[0] - 1.1, base[1] + .5, 3.6)); nk = hd - d * .8; place(lathe("foot", [(0, 0), (0, .92), (.10, .92), (.14, .88), (.16, .1), (.3, .1), (.3, 0)], m), b)
        for a, c in ((up, kn), (kn, nk)):
            s_ = (c - a).cross(Vector((0, 1, 0))).normalized() * .055
            for g in (s_, -s_): tube("arm", np.array([a + g, c + g]), .028, m)
        for j in (up, kn, nk): o = lathe("joint", [(-.1, 0), (-.1, .11), (.1, .11), (.1, 0)], dark, 48); place(o, j, (TAU / 4, 0, 0))
    if on:
        L = bpy.data.lights.new("lamp", "SPOT"); L.energy = power; L.color = col; L.shadow_soft_size = .16; L.spot_size = math.radians(angle); L.spot_blend = blend; o = bpy.data.objects.new("lamp", L); COL.objects.link(o); o.matrix_world = Matrix.Translation(hd + d * .2) @ q.to_matrix().to_4x4(); return o
def area(loc, aim, size, power, col, shape="RECTANGLE", sy=None):
    L = bpy.data.lights.new("a", "AREA"); L.shape = shape; L.size = size; L.size_y = sy or size; L.energy = power; L.color = col; o = bpy.data.objects.new("a", L); COL.objects.link(o); o.location = loc; o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); return o
def room(day=0., seed=3, lit=.10, small=1., dim=1.):
    """The window behind the desk: the town asleep, far out of focus; or the first light."""
    r = np.random.default_rng(seed); wall = plain("wall", "#111c26", .9); fr = plain("frame", "#0a1118", .35); y = 9.
    L_, R_ = (-10.4, 14) if day else (-8.4, 8.4) # by day the bars stand so that their shadows pass beside the words
    for x0, x1, z0, z1 in ((-30, L_, -8, 22), (R_, 30, -8, 22), (-8.4, 8.4, -8, .2), (-8.4, 8.4, 11.5, 22)): mesh("wall", [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], [(0, 1, 2, 3)], wall)
    for x in ((-10.4, -4, 2.2, 10.8) if day else (-8.4, -2.8, 2.8, 8.4)): o = mesh("bar", [(x + a * .16, y + b * .25, z) for z in (.2, 11.5) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], fr, smooth=False)
    mesh("sill", [(-8.6, y - .7, .2), (8.6, y - .7, .2), (8.6, y + .3, .2), (-8.6, y + .3, .2), (-8.6, y - .7, 0), (8.6, y - .7, 0)], [(0, 1, 2, 3), (4, 5, 1, 0)], fr, smooth=False)
    n = Nodes("sky"); z = n.add("ShaderNodeSeparateXYZ", Vector=n.add("ShaderNodeTexCoord").outputs["Generated"]).outputs[2]
    c = n.ramp(z, (.10, srgb("#fbe3c4")), (.30, srgb("#bcd3dc")), (.85, srgb("#5d8aa3"))) if day else n.ramp(z, (.15, srgb("#17384a")), (.42, srgb("#0c1f2f")), (.9, srgb("#050d16"))); sk = mesh("sky", [(-90, 95, -30), (90, 95, -30), (90, 95, 60), (-90, 95, 60)], [(0, 1, 2, 3)], n.surface(n.add("ShaderNodeEmission", Color=c, Strength=lerp(.7, 2.4, day)))); sk.visible_shadow = False
    if day < .5:
        ms = [light_mat(f"town{i}", c, p * dim) for i, (c, p) in enumerate((("#cfe6f2", 15), ("#9fd8d6", 11), ("#ffd3a0", 14), ("#eef4f6", 46)))]; dark = light_mat("house", "#081420", .5)
        x = -66. # a skyline: houses of all heights, in each some windows still lit, on the houses' own floors
        while x < 66:
            w, h, yy = r.uniform(3.5, 9), r.uniform(1, 13) * (1.5 if r.random() < .2 else 1), r.uniform(62, 88); mesh("house", [(x, yy + .5, -30), (x + w, yy + .5, -30), (x + w, yy + .5, h), (x, yy + .5, h)], [(0, 1, 2, 3)], dark); tone = r.choice(3, p=[.45, .15, .4])
            for fl in np.arange(-9, h - .5, .85):
                for cx in np.arange(x + .5, x + w - .4, .8):
                    if r.random() < lit: s_ = r.uniform(.05, .13) * small; mesh("t", [(cx - s_, yy, fl - s_), (cx + s_, yy, fl - s_), (cx + s_, yy, fl + s_), (cx - s_, yy, fl + s_)], [(0, 1, 2, 3)], ms[3 if r.random() < .07 else tone if r.random() < .75 else r.integers(3)])
            x += w * r.uniform(.8, 1.15)
def phone(loc, rz=0., screen="phone-sign", power=1.5, rx=0., crop=None):
    w, h, t = .74, 1.54, .082; P = rounded(w, h, .125); n = len(P); rim = metal("phone-rim", "#59646c", .24); parts = []
    def prism(name, pts, z0, z1, mat, bev): m = len(pts); o = mesh(name, [(x, y, z0) for x, y in pts] + [(x, y, z1) for x, y in pts], [tuple(range(m))[::-1], tuple(range(m, 2 * m))] + [(i, (i + 1) % m, m + (i + 1) % m, m + i) for i in range(m)], mat, smooth=False); b = o.modifiers.new("b", "BEVEL"); b.width = bev; b.segments = 5; b.limit_method = "ANGLE"; b.angle_limit = 1; parts.append(o); return o
    prism("body", P, 0, t, rim, .022); prism("face", rounded(w - .018, h - .018, .118), t - .002, t + .004, plain("phone-black", "#030507", .06, 1.), .003)
    sw, sh = w - .062, h - .062; Q = rounded(sw, sh, .098); nn = Nodes("screen"); im = nn.image(screen, nn.add("ShaderNodeTexCoord").outputs["UV"], ext="EXTEND"); c = crop or (0, 0, 1, 1)
    gl = nn.add("ShaderNodeBsdfPrincipled", Base_Color=(0, 0, 0, 1), Roughness=.05, Specular_IOR_Level=.5, Emission_Color=im.outputs[0], Emission_Strength=power); o = mesh("screen", [(x, y, t + .0052) for x, y in Q], [tuple(range(len(Q)))], nn.surface(gl), [(lerp(c[0], c[2], x / sw + .5), lerp(c[1], c[3], y / sh + .5)) for x, y in Q], smooth=False); parts.append(o)
    return group(parts, loc, (rx, 0, rz))
def pen(tip, toward, lean, roll=0.):
    """A fountain pen, its point at `tip`, its body going `toward` (an angle on the desk) and up by `lean`. X runs from the point."""
    lac = plain("lacquer", "#0a1420", .16, 1.); sil = metal("pen-silver", "#d9e0e4", .14); teal = plain("pen-teal", "#0c8f87", .15, 1.); feed = plain("feed", "#0b0d10", .42); parts = []
    n = Nodes("nib"); uv = n.add("ShaderNodeSeparateXYZ", Vector=n.add("ShaderNodeTexCoord").outputs["UV"]); u, v = uv.outputs[0], n.math("ABSOLUTE", n.math("SUBTRACT", uv.outputs[1], .5)) # the slit, the hole, a border engraved along the edge
    slit = n.math("MULTIPLY", n.math("LESS_THAN", v, n.ramp(u, (.02, (.004,) * 3), (.5, (.007,) * 3))), n.math("LESS_THAN", u, .60)); hole = n.math("LESS_THAN", n.math("ADD", n.math("POWER", n.math("MULTIPLY", n.math("SUBTRACT", u, .60), 1.), 2.), n.math("POWER", n.math("MULTIPLY", v, .36), 2.)), .0009); cut = n.math("ADD", slit, hole, True)
    edge = n.math("COMPARE", v, .395); edge.node.inputs[2].default_value = .010; edge = n.math("MULTIPLY", edge, n.math("GREATER_THAN", u, .24)); two = n.math("GREATER_THAN", v, .40); base = n.mix(two, srgb("#c9d3d8"), srgb("#f1f5f6"))
    scr = n.add("ShaderNodeTexNoise", Vector=n.add("ShaderNodeMapping", Vector=n.add("ShaderNodeTexCoord").outputs["UV"], Scale=(4, 150, 1)).outputs[0], Scale=2., Detail=5.).outputs[0]
    bs = n.add("ShaderNodeBsdfPrincipled", Base_Color=n.mix(cut, n.mix(edge, base, srgb("#4a565e")), (0, 0, 0, 1)), Metallic=n.math("SUBTRACT", 1., cut), Roughness=n.math("ADD", .12, n.math("MULTIPLY", scr, .16)), Normal=n.bump(n.math("SUBTRACT", 1., n.math("ADD", edge, cut, True)), .003, .7)); nm = n.surface(bs)
    L, nu, nv = .250, 90, 41; us, vs = np.linspace(0, 1, nu), np.linspace(-1, 1, nv); half = lambda q: .0035 + .0435 * math.sin(min(1, q / .74) * TAU / 4) ** 1.25 if q < .74 else .047 - .010 * ((q - .74) / .26) ** 1.5
    P, UV = [], []
    for q in us:
        hw = half(q); R = lerp(.075, .050, q); a = hw / R
        for s_ in vs: P.append((q * L, R * math.sin(a * s_), R * math.cos(a * s_) - R + .0245 * q ** .8 + .004)); UV.append((q, s_ / 2 + .5))
    o = mesh("nib", P, grid(nv, nu), nm, UV); m = o.modifiers.new("t", "SOLIDIFY"); m.thickness = .0045; m.offset = -1; m.use_rim = True; parts.append(o)
    parts.append(place(lathe("tip", [(-.0055 * math.cos(a), .0055 * math.sin(a)) for a in np.linspace(0, math.pi, 14)], sil, 32, "X"), (.003, 0, .0045)))
    parts.append(place(lathe("feed", [(.035, 0), (.04, .004), (.12, .019), (.30, .029), (.32, 0)], feed, 48, "X"), (0, 0, -.018)))
    prof = [(.215, 0), (.215, .036), (.222, .0425), (.236, .043), (.30, .041), (.40, .0465), (.50, .0535), (.535, .055)]; z0 = -.006
    parts += [place(lathe("grip", prof, lac, 96, "X"), (0, 0, z0)), place(lathe("ring1", [(.533, .05), (.535, .060), (.541, .0625), (.549, .0625), (.555, .060), (.557, .05)], sil, 96, "X"), (0, 0, z0)), place(lathe("ringt", [(.556, .05), (.557, .0605), (.571, .0605), (.572, .05)], teal, 96, "X"), (0, 0, z0)), place(lathe("ring2", [(.571, .05), (.573, .060), (.578, .0625), (.583, .0625), (.588, .060), (.59, .05)], sil, 96, "X"), (0, 0, z0)),
        place(lathe("barrel", [(.588, .05), (.589, .0605), (.72, .0635), (.95, .064), (1.15, .059), (1.27, .049), (1.31, .042)], lac, 96, "X"), (0, 0, z0)), place(lathe("end", [(1.309, .04), (1.311, .0425), (1.322, .0425), (1.335, .036), (1.342, .02), (1.344, 0)], sil, 96, "X"), (0, 0, z0))]
    M = Matrix.Translation(Vector(tip)) @ Matrix.Rotation(toward, 4, "Z") @ Matrix.Rotation(-lean, 4, "Y") @ Matrix.Rotation(roll, 4, "X"); return group(parts, (0, 0, 0), mat=M)

RINGS = json.load(open(os.path.join(TEX, "seal.json")))
def seal(c, R, z, upto=None, seed=2):
    """The payment's seal, by the site's own formula, as wire laid into the paper: each line also goes over and under its neighbours.
    upto: how far round the pen is, in turns, from the top and clockwise; the ends just behind it are still loose."""
    sil, teal = metal("seal-silver", "#eef3f5", .2), metal("seal-teal", "#8fd6cd", .24); r = np.random.default_rng(seed)
    for g in RINGS:
        N = 1440; T = np.linspace(0, TAU, N + 1); f = lambda i, t: g["r"] + g["amp"] * (1 + 2 * g["pa"] * np.sin(g["p"] * t + g["ph"])) * np.sin(g["n"] * t + i / g["lines"] * TAU) * np.cos(g["tw"] * i / g["lines"] * TAU / 2 + (g["p"] >> 1) * t + g["ph"]) + .018 * np.sin(3 * g["n"] * t + 2 * i / g["lines"] * TAU)
        chk = f(1, np.linspace(0, TAU, 721)); want = np.hypot(np.array(g["first"][0::2]), np.array(g["first"][1::2])); assert np.abs(np.abs(chk) - want).max() < 2e-4, "the seal is not the site's"
        lines, rad = [], []
        for i in range(g["lines"]):
            t = T if upto is None else np.linspace(0, TAU * min(1, max(.0005, upto - abs(r.normal(0, .006)))), N); rr = f(i, t); a = TAU / 4 - t; h = .5 + .5 * np.cos(g["n"] * t + i / g["lines"] * TAU); lines.append(np.stack([c[0] + R * rr * np.cos(a), c[1] + R * rr * np.sin(a), z + R * g["amp"] * .13 * h + .0012], -1)); e = np.ones(len(t))
            if upto is not None and upto < 1: k = np.arange(len(t))[::-1]; e = np.clip(k / 26, .12, 1) ** .6
            rad.append(e)
        tube("seal-" + g["ink"], lines, R * .0015, teal if g["ink"] == "b" else sil, res=2, radii=rad)
def blank(c, R, z, mat, n=17):
    for q in np.linspace(.47, .985, n): a = np.linspace(0, TAU, 361)[:-1]; tube("blank", np.stack([c[0] + R * q * np.cos(a), c[1] + R * q * np.sin(a), np.full(360, z)], -1), R * .0011, mat, True, 1)

def camera(eye, look, lens, focus=None, fstop=2.8, roll=0.):
    c = bpy.data.cameras.new("c"); o = bpy.data.objects.new("c", c); COL.objects.link(o); S.camera = o; c.lens = lens; c.sensor_width = 36; c.clip_start = .01; c.clip_end = 400
    d = Vector(look) - Vector(eye); f_ = d.normalized(); r_ = f_.cross(Vector((0, 0, 1))).normalized(); u_ = r_.cross(f_); o.matrix_world = Matrix.Translation(eye) @ Matrix((r_, u_, -f_)).transposed().to_4x4() @ Matrix.Rotation(roll, 4, "Z"); c.dof.use_dof = True; c.dof.focus_distance = (Vector(focus or look) - Vector(eye)).dot(d.normalized()); c.dof.aperture_fstop = fstop / 10; c.dof.aperture_blades = 0; return o
def moving(o, f, t, dt):
    """What moves is blurred as a camera would: its place one frame earlier and later; Cycles takes what lies between."""
    for k, q in ((0, t - dt), (2, t + dt)):
        M = f(q); l, r, _ = M.decompose(); o.rotation_mode = "QUATERNION"; o.location = l
        if k and r.dot(o.rotation_quaternion) < 0: r.negate()
        o.rotation_quaternion = r; o.keyframe_insert("location", frame=k); o.keyframe_insert("rotation_quaternion", frame=k)
    a = o.animation_data.action
    for c in [c for ly in a.layers for st in ly.strips for b in st.channelbags for c in b.fcurves]:
        for p in c.keyframe_points: p.interpolation = "LINEAR"
def sight(eye, look, roll=0.): f_ = (Vector(look) - Vector(eye)).normalized(); r_ = f_.cross(Vector((0, 0, 1))).normalized(); return Matrix.Translation(eye) @ Matrix((r_, r_.cross(f_), -f_)).transposed().to_4x4() @ Matrix.Rotation(roll, 4, "Z")
def world(col="#07121d", k=.5): w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True; b = w.node_tree.nodes["Background"]; b.inputs[0].default_value = srgb(col); b.inputs[1].default_value = k

exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots.py")).read())

def setup():
    r = S.render; r.engine = "CYCLES"; r.resolution_x, r.resolution_y, r.resolution_percentage = W, H, 100; c = S.cycles; c.samples = SAMPLES; c.use_adaptive_sampling = True; c.adaptive_threshold = float(opt("noise", ".02")); c.use_denoising = True; c.denoiser = "OPENIMAGEDENOISE"; q = SHOT in FAR; c.max_bounces = 3 if q else 6; c.diffuse_bounces = 2 if q else 3; c.glossy_bounces = 2 if q else 4; c.transmission_bounces = 4; c.sample_clamp_indirect = 4; c.caustics_reflective = c.caustics_refractive = False
    S.view_settings.view_transform = "AgX"; S.view_settings.look = "AgX - Medium High Contrast"; S.view_settings.exposure = EXPOSURE.get(SHOT, .45); r.image_settings.file_format = "PNG"; r.use_persistent_data = False
def fresh():
    for kind in (bpy.data.objects, bpy.data.meshes, bpy.data.curves, bpy.data.lights, bpy.data.cameras, bpy.data.worlds, bpy.data.materials, bpy.data.actions):
        for x in list(kind): kind.remove(x)
    MATS.clear()
if __name__ == "__main__":
    setup(); f = opt("frames", None); r = S.render
    if opt("threads", None): r.threads_mode = "FIXED"; r.threads = int(opt("threads", "2"))
    todo = [None] if f is None else range(*[int(x) for x in f.split(":")]) # from:to:step
    for i in todo:
        path = OUT if i is None else f"{OUT}/{i:05d}.png"
        if i is not None and os.path.exists(path): continue
        fresh(); S.frame_set(1); r.use_motion_blur = SHOT in FAR; r.motion_blur_shutter = .5; t0 = time.time(); SHOTS[SHOT](float(opt("t", "0")) if i is None else i / FPS); S.frame_set(1); t1 = time.time(); r.filepath = path + ".part.png"; bpy.ops.render.render(write_still=True); os.replace(path + ".part.png", path); print(f"{SHOT} {i if i is not None else ''} built in {t1 - t0:.1f} s, drawn in {time.time() - t1:.1f} s", flush=True)
